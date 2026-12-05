import orchestrator from "tests/orchestrator";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, createEligibleStudio } from "tests/helpers/storeTestUtils";
import organization from "models/organization";
import gameModel from "models/game";
import {
  BUILD_BYTES,
  confirmBuildWithToken,
  createOwnedGame,
  deleteBuildWithToken,
  getBuildToken,
  issueBuildToken,
  listBuilds,
  postBuildWithToken,
  publishReadyBuildWithToken,
  revokeBuildToken,
} from "tests/helpers/buildTestUtils";

/**
 * Token de build: como uma esteira de CI publica sem sessão.
 *
 * O token existe porque o binário não passa pelo servidor: o CI recebe uma
 * credencial do jogo, pede a URL pré-assinada e envia o arquivo direto ao
 * bucket. O que se prova aqui é que ele é uma **credencial**, não um atalho —
 * escopo (só o próprio jogo), ciclo de vida (rotacionar revoga) e limite (não
 * apaga arquivo, não emite outro token).
 */

describe("Token de build do jogo", () => {
  let owner;
  let otherDev;
  let ownerGame;
  let otherGame;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoDoToken",
      email: "dono.token@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456711,
    });

    otherDev = await createActivatedUserWithSession({
      username: "OutroDevToken",
      email: "outro.dev.token@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456712,
    });

    ownerGame = await createOwnedGame(owner.user.id, "Jogo Com Token");
    otherGame = await createOwnedGame(otherDev.user.id, "Jogo Sem Token");
  });

  test("Recusa emissão de visitante e de quem não administra o jogo", async () => {
    const anonymous = await issueBuildToken(ownerGame.slug, null);

    expect(anonymous.status).toBe(403);
    expect((await anonymous.json()).name).toBe("ForbiddenError");

    const notOwner = await issueBuildToken(otherGame.slug, owner.sessionToken);

    expect(notOwner.status).toBe(403);
    expect((await notOwner.json()).name).toBe("ForbiddenError");
  });

  test("Emite o token uma vez e depois mostra apenas o prefixo", async () => {
    const issued = await issueBuildToken(ownerGame.slug, owner.sessionToken);

    expect(issued.status).toBe(201);

    const body = await issued.json();

    expect(body.token).toMatch(/^jb_/);
    expect(body.prefix.startsWith("jb_")).toBe(true);
    expect(body.token.startsWith(body.prefix)).toBe(true);
    expect(body.last_used_at).toBeNull();

    const current = await getBuildToken(ownerGame.slug, owner.sessionToken);
    const state = await current.json();

    expect(current.status).toBe(200);
    expect(state.can_manage).toBe(true);
    expect(state.token.prefix).toBe(body.prefix);
    // O valor em claro não volta: o banco só tem o hash.
    expect(state.token).not.toHaveProperty("token");
    expect(JSON.stringify(state)).not.toContain(body.token);
  });

  test("Publica um arquivo com o token, sem cookie nenhum", async () => {
    const { token } = await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json();

    const build = await publishReadyBuildWithToken(ownerGame.slug, token, {
      file_name: "JogoComToken-v1.0.zip",
      source_tag: "v1.0.0",
      source_commit: "A1B2C3D4E5F6A7B8C9D0E1F2A3B4C5D6E7F8A9B0",
    });

    expect(build.status).toBe("ready");
    expect(build.size_bytes).toBe(BUILD_BYTES.length);
    // Procedência vem de quem publicou; o servidor não confere contra o Git.
    expect(build.source_tag).toBe("v1.0.0");
    expect(build.source_commit).toBe("a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0");

    // O visitante vê o arquivo na ficha do jogo, como qualquer outro build.
    const list = await (await listBuilds(ownerGame.slug)).json();

    expect(list.builds).toHaveLength(1);
    expect(list.builds[0].source_tag).toBe("v1.0.0");

    // O uso do token é registrado — é o que diz se a esteira continua viva.
    const state = await (await getBuildToken(ownerGame.slug, owner.sessionToken)).json();

    expect(state.token.last_used_at).not.toBeNull();
  });

  test("Token de um jogo não publica nem confirma em outro", async () => {
    const ownerToken = (await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json()).token;
    const otherToken = (await (await issueBuildToken(otherGame.slug, otherDev.sessionToken)).json()).token;

    const invasion = await postBuildWithToken(otherGame.slug, ownerToken, {
      platform: "windows",
      file_name: "Invasao.zip",
      size_bytes: 10,
    });

    expect(invasion.status).toBe(403);

    // O envio legítimo do jogo B abre, mas quem confirma com o token do jogo A
    // não fecha: o escopo vale para os dois passos.
    const created = await postBuildWithToken(otherGame.slug, otherToken, {
      platform: "windows",
      file_name: "JogoSemToken-v1.0.zip",
      size_bytes: 10,
    });

    expect(created.status).toBe(201);

    const { build } = await created.json();
    const wrongConfirm = await confirmBuildWithToken(otherGame.slug, build.id, ownerToken);

    expect(wrongConfirm.status).toBe(403);
    expect((await wrongConfirm.json()).name).toBe("ForbiddenError");
  });

  test("Revogar derruba o token na hora, e repetir a revogação não é erro", async () => {
    const { token } = await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json();

    const revoked = await revokeBuildToken(ownerGame.slug, owner.sessionToken);

    expect(revoked.status).toBe(200);
    expect((await revoked.json()).revoked).toBe(true);

    const afterRevoke = await postBuildWithToken(ownerGame.slug, token, {
      platform: "windows",
      file_name: "DepoisDaRevogacao.zip",
      size_bytes: 10,
    });

    expect(afterRevoke.status).toBe(401);
    expect((await afterRevoke.json()).name).toBe("UnauthorizedError");

    const again = await revokeBuildToken(ownerGame.slug, owner.sessionToken);

    expect(again.status).toBe(200);
    expect((await again.json()).revoked).toBe(false);
  });

  test("Token forjado é 401 e Bearer que não é token de build cai na regra de sessão", async () => {
    const forged = await postBuildWithToken(ownerGame.slug, `jb_${"a".repeat(43)}`, {
      platform: "windows",
      file_name: "Forjado.zip",
      size_bytes: 10,
    });

    expect(forged.status).toBe(401);
    expect((await forged.json()).name).toBe("UnauthorizedError");

    // Sem o prefixo `jb_` o header não é credencial de build: a requisição é
    // tratada como visitante e recebe o 403 de sempre. Recusar antes disso
    // quebraria cliente que manda um `Authorization` a mais.
    const notABuildToken = await postBuildWithToken(ownerGame.slug, "abc123", {
      platform: "windows",
      file_name: "Qualquer.zip",
      size_bytes: 10,
    });

    expect(notABuildToken.status).toBe(403);
  });

  test("Rotacionar invalida o token anterior", async () => {
    const first = await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json();
    const second = await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json();

    expect(second.token).not.toBe(first.token);

    const body = { platform: "windows", file_name: "Rotacao.zip", size_bytes: 10 };

    expect((await postBuildWithToken(ownerGame.slug, first.token, body)).status).toBe(401);
    expect((await postBuildWithToken(ownerGame.slug, second.token, body)).status).toBe(201);
  });

  test("Token publica, mas não apaga arquivo nem emite outro token", async () => {
    const { token } = await (await issueBuildToken(ownerGame.slug, owner.sessionToken)).json();

    const build = await publishReadyBuildWithToken(ownerGame.slug, token, { file_name: "SomentePublica.zip" });

    expect(build.status).toBe("ready");

    // Segredo de esteira vazado publica; não apaga o que a comunidade baixou.
    const removed = await deleteBuildWithToken(ownerGame.slug, build.id, token);

    expect(removed.status).toBe(403);
    expect((await removed.json()).name).toBe("ForbiddenError");

    // E não se renova sozinho: emitir exige sessão.
    const issued = await issueBuildToken(ownerGame.slug, token);

    expect([401, 403]).toContain(issued.status);
    expect(await issued.text()).not.toContain("jb_");
  });

  test("Quem não administra o jogo não vê o estado do token", async () => {
    const state = await (await getBuildToken(ownerGame.slug, otherDev.sessionToken)).json();

    expect(state.can_manage).toBe(false);
    expect(state.token).toBeNull();
  });
});

/**
 * O token herda a permissão de quem o emitiu.
 *
 * Um segredo emitido por alguém que depois saiu do estúdio continuaria
 * publicando para sempre, e a tela só mostraria "token ativo" — o estúdio não
 * teria como descobrir. `authenticate` reconfere `game.canEdit` a cada uso, e o
 * efeito pretendido é este: tirar o acesso da pessoa derruba o segredo dela,
 * sem ninguém precisar lembrar de revogar.
 */
describe("Token de build em jogo de estúdio", () => {
  test("Para de valer quando quem emitiu deixa de administrar o jogo", async () => {
    const founder = await createActivatedUserWithSession({
      username: "FundadorDoEstudio",
      email: "fundador.token@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456713,
    });

    const admin = await createActivatedUserWithSession({
      username: "AdminDoEstudio",
      email: "admin.token@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456714,
    });

    const studio = await createEligibleStudio(founder.user, { name: "Estúdio Com Token" });

    const invitation = await organization.createInvitation(studio.id, admin.user.id, founder.user.id, { role: "admin" });

    await organization.respondToInvitation(invitation.id, admin.user.id, true);

    // Jogo do estúdio: quem administra é o dono **ou** o admin do estúdio.
    const studioGame = await gameModel.create(studio.id, founder.user.id, { name: "Jogo do Estudio" });
    const { token } = await (await issueBuildToken(studioGame.slug, admin.sessionToken)).json();

    const body = { platform: "windows", file_name: "DoEstudio.zip", size_bytes: 10 };

    expect((await postBuildWithToken(studioGame.slug, token, body)).status).toBe(201);

    await organization.removeMember(studio.id, admin.user.id, founder.user.id);

    expect((await postBuildWithToken(studioGame.slug, token, body)).status).toBe(401);
  });
});

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});
