import orchestrator from "tests/orchestrator";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession } from "tests/helpers/storeTestUtils";
import { createAdminUser } from "tests/helpers/testUtils";
import {
  BUILD_BYTES,
  blockTarget,
  confirmBuild,
  createOwnedGame,
  deleteBuild,
  listBlocks,
  listBuilds,
  listReports,
  postBuild,
  publishReadyBuild,
  putBuild,
  reportTarget,
  requestDownload,
  revokeBlock,
} from "tests/helpers/buildTestUtils";

/**
 * Publicação de arquivo de jogo (passo 1 e 2) e moderação do binário.
 *
 * O teste roda com o driver **local** de storage (`infra/storage/local.js`), que
 * segue o mesmo contrato do R2: `POST` cria a linha `pending` e devolve a URL
 * pré-assinada, o arquivo vai por `PUT` direto nela, e a confirmação chama
 * `headObject` antes de liberar o download. Sem mock de S3 — o que se quer
 * provar é justamente que `pending` sem objeto **não** vira download.
 *
 * O último bloco cobre o takedown: um `game_build` bloqueado pela moderação
 * some da lista pública e o download vira 404 — inclusive para o estúdio dono,
 * porque o arquivo saiu do ar e isso não é questão de permissão.
 */

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("Publicação de arquivo de jogo", () => {
  let owner;
  let otherDev;
  let ownerGame;
  let otherGame;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoDoBuild",
      email: "dono.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456701,
    });

    otherDev = await createActivatedUserWithSession({
      username: "OutroDevBuild",
      email: "outro.dev.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456702,
    });

    ownerGame = await createOwnedGame(owner.user.id, "Jogo Com Build");
    otherGame = await createOwnedGame(otherDev.user.id, "Jogo Sem Build");
  });

  test("Percorre envio, confirmação e remoção de um arquivo aberto", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "JogoComBuild-v1.0.zip",
      size_bytes: BUILD_BYTES.length,
      access: "open",
    });

    expect(created.status).toBe(201);

    const { build, upload } = await created.json();

    expect(build.status).toBe("pending");
    expect(build.file_name).toBe("JogoComBuild-v1.0.zip");
    expect(build.access).toBe("open");
    expect(upload.method).toBe("PUT");
    expect(upload.url).toContain("/api/v1/storage/games/");
    // A chave do objeto não sai para o cliente: com ela e a credencial do
    // bucket, a licença deixaria de existir.
    expect(build).not.toHaveProperty("storage_key");

    // Antes do envio o visitante não vê nada: a linha ainda é promessa.
    expect((await (await listBuilds(ownerGame.slug)).json()).builds).toHaveLength(0);

    // Confirmar sem ter enviado é 400 — é o estado que impede link morto.
    expect((await confirmBuild(ownerGame.slug, build.id, owner.sessionToken)).status).toBe(400);

    expect((await putBuild(upload.url)).status).toBe(200);

    const confirmed = await confirmBuild(ownerGame.slug, build.id, owner.sessionToken);

    expect(confirmed.status).toBe(200);

    const ready = await confirmed.json();

    expect(ready.status).toBe("ready");
    // O tamanho gravado é o real, medido no storage — não o anunciado no POST.
    expect(ready.size_bytes).toBe(BUILD_BYTES.length);

    const body = await (await listBuilds(ownerGame.slug)).json();

    expect(body.can_manage).toBe(false);
    expect(body.builds).toHaveLength(1);
    expect(body.builds[0]).not.toHaveProperty("storage_key");

    expect((await deleteBuild(ownerGame.slug, build.id, owner.sessionToken)).status).toBe(200);

    expect((await (await listBuilds(ownerGame.slug)).json()).builds).toHaveLength(0);
  });

  test("Recusa publicação de quem não administra o jogo", async () => {
    const response = await postBuild(otherGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Invasao.zip",
      size_bytes: 10,
    });

    expect(response.status).toBe(403);
    expect((await response.json()).name).toBe("ForbiddenError");
  });

  test("Recusa publicação de visitante", async () => {
    const response = await postBuild(ownerGame.slug, null, {
      platform: "windows",
      file_name: "Anonimo.zip",
      size_bytes: 10,
    });

    expect(response.status).toBe(403);
  });

  test("Recusa formato que a plataforma não aceita", async () => {
    const response = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "JogoComBuild.apk",
      size_bytes: 10,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/Windows/);
  });

  test("Reenviar na mesma plataforma substitui o arquivo do slot", async () => {
    const slotGame = await createOwnedGame(owner.user.id, "Jogo Com Slot");

    const first = await publishReadyBuild(slotGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Slot-v1.zip",
    });

    const second = await publishReadyBuild(slotGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Slot-v2.zip",
    });

    const body = await (await listBuilds(slotGame.slug)).json();

    expect(body.builds).toHaveLength(1);
    expect(body.builds[0].id).toBe(second.id);
    expect(body.builds[0].kind).toBe("full");
    // O build antigo não fica baixável: o slot guarda um arquivo só.
    expect(body.builds.find((build) => build.id === first.id)).toBeUndefined();
  });

  test("Demo e versão completa ocupam slots separados", async () => {
    const demoGame = await createOwnedGame(owner.user.id, "Jogo Com Demo");

    const full = await publishReadyBuild(demoGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Completo.zip",
    });

    const demo = await publishReadyBuild(demoGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Demo.zip",
      kind: "demo",
    });

    const firstList = await (await listBuilds(demoGame.slug)).json();

    expect(firstList.builds).toHaveLength(2);
    expect(firstList.builds.map((build) => build.kind).sort()).toEqual(["demo", "full"]);

    // Reenviar a demo troca só ela: o pacote completo continua no ar.
    const demo2 = await publishReadyBuild(demoGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Demo-v2.zip",
      kind: "demo",
    });

    const secondList = await (await listBuilds(demoGame.slug)).json();
    const demoBuild = secondList.builds.find((build) => build.kind === "demo");
    const fullBuild = secondList.builds.find((build) => build.kind === "full");

    expect(secondList.builds).toHaveLength(2);
    expect(demoBuild.id).toBe(demo2.id);
    expect(demoBuild.id).not.toBe(demo.id);
    expect(fullBuild.id).toBe(full.id);
  });

  test("Apagar arquivo de jogo alheio é proibido", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "web",
      file_name: "Web.zip",
      size_bytes: 10,
    });
    const { build } = await created.json();

    const response = await deleteBuild(ownerGame.slug, build.id, otherDev.sessionToken);

    expect(response.status).toBe(403);

    await deleteBuild(ownerGame.slug, build.id, owner.sessionToken);
  });

  test("Confirmação repetida continua devolvendo o tamanho real", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Idempotente.zip",
      size_bytes: BUILD_BYTES.length,
    });

    const { build, upload } = await created.json();

    await putBuild(upload.url);

    const first = await confirmBuild(ownerGame.slug, build.id, owner.sessionToken);
    const second = await confirmBuild(ownerGame.slug, build.id, owner.sessionToken);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // Repetir não pode reescrever o tamanho: a segunda chamada devolve a linha
    // já pronta sem tocar no objeto.
    expect((await second.json()).size_bytes).toBe(BUILD_BYTES.length);

    await deleteBuild(ownerGame.slug, build.id, owner.sessionToken);
  });
});

describe("Arquivo de jogo bloqueado pela moderação", () => {
  let owner;
  let admin;
  let reporter;
  let moderatedGame;
  let suspectBuild;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoDoBuildModerado",
      email: "dono.build.moderado@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456704,
    });

    reporter = await createActivatedUserWithSession({
      username: "DenuncianteDeBuild",
      email: "denunciante.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456705,
    });

    admin = await createAdminUser({
      username: "AdminDeBuild",
      email: "admin.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456706,
    });

    moderatedGame = await createOwnedGame(owner.user.id, "Jogo Moderado");

    suspectBuild = await publishReadyBuild(moderatedGame.slug, owner.sessionToken, { file_name: "Suspeito.zip" });
  });

  test("Bloqueio tira o arquivo da lista pública sem escondê-lo do estúdio", async () => {
    // Antes do bloqueio o arquivo é servido normalmente (302 para o storage).
    expect((await requestDownload(suspectBuild.id)).status).toBe(302);

    const blocked = await blockTarget("game_build", suspectBuild.id, admin.sessionToken);

    expect(blocked.status).toBe(201);

    // Para o visitante o arquivo deixa de existir — não é "indisponível", é fora
    // do ar, e a lista nem o menciona.
    expect((await (await listBuilds(moderatedGame.slug)).json()).builds).toHaveLength(0);

    // Para o estúdio ele continua na lista, marcado: sumir do painel faria o
    // dono achar que perdeu o arquivo em vez de saber que houve takedown.
    const own = await (await listBuilds(moderatedGame.slug, owner.sessionToken)).json();

    expect(own.can_manage).toBe(true);
    expect(own.builds).toHaveLength(1);
    expect(own.builds[0].blocked).toBe(true);
  });

  test("Download de arquivo bloqueado é 404 até para quem administra o jogo", async () => {
    const anonymous = await requestDownload(suspectBuild.id);

    expect(anonymous.status).toBe(404);
    expect((await anonymous.json()).message).toMatch(/retirado do ar/);

    // Ser dono não reabre o arquivo: o bloqueio é do conteúdo, não da permissão.
    expect((await requestDownload(suspectBuild.id, owner.sessionToken)).status).toBe(404);
  });

  test("Revogar o bloqueio devolve o arquivo à lista e ao download", async () => {
    const blocks = await (await listBlocks("game_build", admin.sessionToken)).json();
    const active = blocks.find((item) => item.target_id === suspectBuild.id);

    expect(active).toBeDefined();

    expect((await revokeBlock(active.id, admin.sessionToken)).status).toBe(200);

    expect((await (await listBuilds(moderatedGame.slug)).json()).builds).toHaveLength(1);
    expect((await requestDownload(suspectBuild.id)).status).toBe(302);
  });

  test("Denúncia de arquivo entra na fila e some junto com o arquivo", async () => {
    // Denúncia é o caminho que leva um binário até a moderação.
    expect((await reportTarget("game_build", suspectBuild.id, reporter.sessionToken)).status).toBe(201);

    expect((await blockTarget("game_build", suspectBuild.id, admin.sessionToken)).status).toBe(201);

    // Remoção definitiva pelo estúdio: sem limpeza, denúncia e bloqueio ficariam
    // apontando para um arquivo que não existe mais e poluindo o painel.
    expect((await deleteBuild(moderatedGame.slug, suspectBuild.id, owner.sessionToken)).status).toBe(200);

    const blocks = await (await listBlocks("game_build", admin.sessionToken)).json();
    const reports = await (await listReports("game_build", admin.sessionToken)).json();

    expect(blocks.filter((item) => item.target_id === suspectBuild.id)).toHaveLength(0);
    expect(reports.filter((item) => item.target_id === suspectBuild.id)).toHaveLength(0);
  });
});
