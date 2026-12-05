import orchestrator from "tests/orchestrator";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession } from "tests/helpers/storeTestUtils";
import { createAdminUser } from "tests/helpers/testUtils";
import { buildWebPackage, buildZip } from "tests/helpers/zipFixture";
import {
  blockTarget,
  confirmBuild,
  createOwnedGame,
  deleteBuild,
  listBlocks,
  listBuilds,
  postBuild,
  publishReadyBuild,
  putBuild,
  requestPlay,
  requestPlayFile,
  revokeBlock,
} from "tests/helpers/buildTestUtils";

/**
 * Player de build web (`GET /api/v1/builds/[id]/play`).
 *
 * O fluxo testado é o de produção inteiro: o estúdio envia o zip pelo PUT
 * assinado, a confirmação **abre o zip no servidor** e distribui os arquivos no
 * storage local, e o player serve um arquivo por URL. Nada é mockado — o que se
 * quer provar é que um pacote real de empacotador vira um jogo jogável, e que
 * um pacote real errado não vira nada.
 *
 * Os casos negativos são o corpo do arquivo: o `iframe` roda com origem opaca e
 * cada arquivo é autorizado por token, então "endereço forjado", "build
 * bloqueado" e "jogo pago sem licença" precisam responder 404/401/403 — e o
 * bloqueio é reconferido **por arquivo**, não só na abertura do player.
 */

/** Troca o último segmento da URL do player (o caminho do arquivo). */
function playUrlFor(session, path) {
  return session.url.replace(/\/[^/]+$/, `/${path}`);
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("Pacote web publicado", () => {
  let owner;
  let ownerGame;
  let webBuild;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoDoPlayer",
      email: "dono.player@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456901,
    });

    ownerGame = await createOwnedGame(owner.user.id, "Jogo De Player");

    webBuild = await publishReadyBuild(ownerGame.slug, owner.sessionToken, { platform: "web", file_name: "JogoWeb.zip" }, buildWebPackage());
  });

  test("Confirmação abre o zip e marca o arquivo como jogável", async () => {
    expect(webBuild.status).toBe("ready");
    expect(webBuild.playable).toBe(true);

    const listed = await (await listBuilds(ownerGame.slug)).json();
    const publicView = listed.builds.find((build) => build.id === webBuild.id);

    // O visitante vê que dá para jogar, e não vê o manifesto nem a chave do
    // objeto — o caminho da entrada é assunto do servidor.
    expect(publicView.playable).toBe(true);
    expect(publicView).not.toHaveProperty("entry_path");
    expect(publicView).not.toHaveProperty("storage_key");
  });

  test("Player serve a página de entrada com o tipo certo", async () => {
    const response = await requestPlay(webBuild.id);
    const session = await response.json();

    expect(response.status).toBe(200);
    expect(session.entry_path).toBe("index.html");
    expect(session.url).toContain(`/api/v1/builds/${webBuild.id}/play/`);
    expect(session.url).toMatch(/index\.html$/);

    const page = await requestPlayFile(session.url);

    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toMatch(/^text\/html/);
    expect(await page.text()).toContain('src="game.js"');
  });

  test("Arquivo ao lado e arquivo em subpasta herdam o token do caminho", async () => {
    const session = await (await requestPlay(webBuild.id)).json();

    const script = await requestPlayFile(playUrlFor(session, "game.js"));

    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toMatch(/^text\/javascript/);
    expect(await script.text()).toContain("console.log");

    const asset = await requestPlayFile(playUrlFor(session, "assets/logo.svg"));

    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toBe("image/svg+xml");
  });

  test("Arquivo fora do manifesto responde 404", async () => {
    const session = await (await requestPlay(webBuild.id)).json();

    expect((await requestPlayFile(playUrlFor(session, "segredo.txt"))).status).toBe(404);
    // `..` não é um caso especial: o caminho nem chega ao storage.
    expect((await requestPlayFile(playUrlFor(session, "..%2F..%2Fpackage.json"))).status).toBe(404);
  });

  test("Token inválido ou de outra build não abre o pacote", async () => {
    const session = await (await requestPlay(webBuild.id)).json();
    const forged = session.url.replace(/\/play\/[^/]+\//, "/play/abc123/");

    expect((await requestPlayFile(forged)).status).toBe(404);

    const otherBuild = await publishReadyBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Desktop.zip",
    });

    // Token de uma build não serve em outra: a assinatura cobre o `build_id`.
    expect((await requestPlayFile(session.url.replace(webBuild.id, otherBuild.id))).status).toBe(404);

    await deleteBuild(ownerGame.slug, otherBuild.id, owner.sessionToken);
  });

  test("Build de desktop não vira player", async () => {
    const desktop = await publishReadyBuild(ownerGame.slug, owner.sessionToken, {
      platform: "macos",
      file_name: "Mac.zip",
    });

    const response = await requestPlay(desktop.id);

    expect(response.status).toBe(404);
    expect((await response.json()).message).toMatch(/não roda no navegador/);

    await deleteBuild(ownerGame.slug, desktop.id, owner.sessionToken);
  });

  test("Build pendente responde 404 em vez de abrir um jogo pela metade", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "web",
      file_name: "AindaEnviando.zip",
      size_bytes: 10,
    });

    const { build } = await created.json();

    expect((await requestPlay(build.id)).status).toBe(404);

    await deleteBuild(ownerGame.slug, build.id, owner.sessionToken);
  });

  test("Pacote sem index.html na raiz é recusado na confirmação", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "web",
      file_name: "PastaCompactada.zip",
      size_bytes: 100,
    });

    const { build, upload } = await created.json();
    // O erro clássico: compactar a pasta do build em vez do conteúdo dela.
    const zipped = buildZip([{ path: "build/index.html", data: "<html></html>" }]);

    await putBuild(upload.url, zipped);

    const confirmed = await confirmBuild(ownerGame.slug, build.id, owner.sessionToken);

    expect(confirmed.status).toBe(400);
    expect((await confirmed.json()).message).toMatch(/index\.html na raiz/);

    // A linha continua pendente (o estúdio reenvia), e nada foi publicado.
    const listed = await (await listBuilds(ownerGame.slug, owner.sessionToken)).json();
    const stillPending = listed.builds.find((item) => item.id === build.id);

    expect(stillPending.status).toBe("pending");
    expect(stillPending.playable).toBe(false);

    await deleteBuild(ownerGame.slug, build.id, owner.sessionToken);
  });

  test("Zip corrompido é recusado com mensagem acionável", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "web",
      file_name: "Corrompido.zip",
      size_bytes: 100,
    });

    const { build, upload } = await created.json();

    await putBuild(upload.url, Buffer.from("isto-nao-e-um-zip"));

    const confirmed = await confirmBuild(ownerGame.slug, build.id, owner.sessionToken);

    expect(confirmed.status).toBe(400);
    expect((await confirmed.json()).message).toMatch(/ZIP válido/);

    await deleteBuild(ownerGame.slug, build.id, owner.sessionToken);
  });

  test("Remover o build apaga também o pacote extraído", async () => {
    const removable = await publishReadyBuild(
      ownerGame.slug,
      owner.sessionToken,
      { platform: "web", file_name: "Temporario.zip" },
      buildWebPackage(),
    );

    const session = await (await requestPlay(removable.id)).json();

    expect((await requestPlayFile(session.url)).status).toBe(200);

    expect((await deleteBuild(ownerGame.slug, removable.id, owner.sessionToken)).status).toBe(200);

    expect((await requestPlayFile(session.url)).status).toBe(404);
  });
});

describe("Pacote web moderado", () => {
  let owner;
  let admin;
  let moderatedGame;
  let suspectBuild;
  let session;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoPlayerModerado",
      email: "dono.player.moderado@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456902,
    });

    admin = await createAdminUser({
      username: "AdminPlayer",
      email: "admin.player@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456903,
    });

    moderatedGame = await createOwnedGame(owner.user.id, "Jogo Player Moderado");

    suspectBuild = await publishReadyBuild(
      moderatedGame.slug,
      owner.sessionToken,
      { platform: "web", file_name: "SuspeitoWeb.zip" },
      buildWebPackage(),
    );

    session = await (await requestPlay(suspectBuild.id)).json();
  });

  test("Bloqueio derruba o player e os arquivos já autorizados", async () => {
    expect((await requestPlay(suspectBuild.id)).status).toBe(200);

    expect((await blockTarget("game_build", suspectBuild.id, admin.sessionToken)).status).toBe(201);

    expect((await requestPlay(suspectBuild.id)).status).toBe(404);

    // O token vale duas horas: se o bloqueio só valesse na abertura do player,
    // o jogo continuaria carregando para quem já estava com a aba aberta.
    const file = await requestPlayFile(session.url);

    expect(file.status).toBe(404);
    expect((await file.json()).message).toMatch(/não está mais disponível/);
  });

  test("Revogar o bloqueio devolve o jogo ao player", async () => {
    const blocks = await (await listBlocks("game_build", admin.sessionToken)).json();
    const active = blocks.find((item) => item.target_id === suspectBuild.id);

    expect(active).toBeDefined();

    expect((await revokeBlock(active.id, admin.sessionToken)).status).toBe(200);

    const reopened = await requestPlay(suspectBuild.id);

    expect(reopened.status).toBe(200);
    expect((await requestPlayFile((await reopened.json()).url)).status).toBe(200);
  });
});

describe("Pacote web restrito", () => {
  let owner;
  let stranger;
  let restrictedGame;
  let lockedBuild;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoPlayerRestrito",
      email: "dono.player.restrito@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456904,
    });

    stranger = await createActivatedUserWithSession({
      username: "EstranhoPlayer",
      email: "estranho.player@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456905,
    });

    restrictedGame = await createOwnedGame(owner.user.id, "Jogo Player Restrito");

    lockedBuild = await publishReadyBuild(
      restrictedGame.slug,
      owner.sessionToken,
      { platform: "web", file_name: "Pago.zip", access: "entitled" },
      buildWebPackage(),
    );
  });

  test("Jogo pago exige licença, igual ao download", async () => {
    expect((await requestPlay(lockedBuild.id)).status).toBe(401);

    const withoutLicense = await requestPlay(lockedBuild.id, stranger.sessionToken);

    expect(withoutLicense.status).toBe(403);
    expect((await withoutLicense.json()).message).toMatch(/quem comprou/);
  });

  test("Dono do jogo joga o próprio build sem licença", async () => {
    const response = await requestPlay(lockedBuild.id, owner.sessionToken);

    expect(response.status).toBe(200);
    expect((await requestPlayFile((await response.json()).url)).status).toBe(200);
  });
});

test("Id inexistente responde 404", async () => {
  const response = await requestPlay("00000000-0000-0000-0000-000000000000");

  expect(response.status).toBe(404);
});
