import orchestrator from "tests/orchestrator";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession } from "tests/helpers/storeTestUtils";
import { BUILD_BYTES, confirmBuild, createOwnedGame, deleteBuild, listBuilds, postBuild, putBuild } from "tests/helpers/buildTestUtils";

/**
 * Publicação de arquivo de jogo (passo 1 e 2).
 *
 * O teste roda com o driver **local** de storage (`infra/storage/local.js`), que
 * segue o mesmo contrato do R2: `POST` cria a linha `pending` e devolve a URL
 * pré-assinada, o arquivo vai por `PUT` direto nela, e a confirmação chama
 * `headObject` antes de liberar o download. Sem mock de S3 — o que se quer
 * provar é justamente que `pending` sem objeto **não** vira download.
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

  test("Respeita o teto de arquivos por jogo", async () => {
    const cappedGame = await createOwnedGame(owner.user.id, "Jogo Cheio De Builds");

    for (let index = 0; index < 4; index += 1) {
      const response = await postBuild(cappedGame.slug, owner.sessionToken, {
        platform: "linux",
        file_name: `Build-${index}.zip`,
        size_bytes: 10,
      });

      expect(response.status).toBe(201);
    }

    const overflow = await postBuild(cappedGame.slug, owner.sessionToken, {
      platform: "linux",
      file_name: "Build-5.zip",
      size_bytes: 10,
    });

    expect(overflow.status).toBe(400);
    expect((await overflow.json()).message).toMatch(/4 arquivos/);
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
