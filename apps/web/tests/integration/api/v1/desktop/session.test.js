const { default: orchestrator } = require("tests/orchestrator");
import crypto from "node:crypto";
import session from "models/session";
import TEST_CREDENTIALS from "tests/helpers/testCredentials";
import database from "infra/database";
import webserver from "@/infra/webserver";
import { authorizeDesktop, exchange, loginDesktop, readSession, revokeSession } from "tests/helpers/desktopAuth";

/**
 * `POST`/`GET`/`DELETE /api/v1/desktop/session` — o que o aplicativo chama
 * depois que o navegador aprovou o login.
 *
 * O que estes testes protegem: a troca do `code` é o único lugar onde um código
 * de curta duração vira sessão de verdade. Errar aqui significa sessão de
 * aplicativo eterna, código reutilizável ou — pior — um token da web valendo
 * como token do aplicativo. São falhas silenciosas: o app só mostra "entrou".
 */
const DESKTOP_SESSION_HOURS = session.DESKTOP_EXPIRATION_IN_MILLISECONDS / (60 * 60 * 1000);
const DESKTOP_ACCESS_HOURS = session.DESKTOP_ACCESS_IN_MILLISECONDS / (60 * 60 * 1000);

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

describe("POST /api/v1/desktop/session", () => {
  describe("Formato do pedido", () => {
    test("sem `code` responde 400", async () => {
      const response = await exchange({});

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        name: "ValidationError",
        message: "Código de autorização inválido.",
        action: "Ajuste os dados enviados e tente novamente.",
        status_code: 400,
      });
    });

    test("com `code_verifier` fora do tamanho do PKCE responde 400", async () => {
      const { code, request } = await authorizeDesktop();

      const response = await exchange({ code, code_verifier: "curto", redirect_uri: request.redirect_uri });

      expect(response.status).toBe(400);
    });
  });

  describe("Código de autorização", () => {
    test("código inexistente responde 401", async () => {
      const response = await exchange({
        code: "a".repeat(43),
        code_verifier: "b".repeat(43),
        redirect_uri: "http://127.0.0.1:50123/callback",
      });

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        name: "UnauthorizedError",
        message: "Código inválido, usado ou expirado.",
        action: "Faça novamente o login para continuar.",
        status_code: 401,
      });
    });

    test("`code_verifier` que não corresponde ao `code_challenge` responde 401", async () => {
      // É a garantia central do PKCE: só quem gerou o `verifier` (o aplicativo)
      // troca o código. Sem isso, um `code` interceptado valeria para qualquer um.
      const { code, request } = await authorizeDesktop();

      const response = await exchange({ code, code_verifier: "b".repeat(43), redirect_uri: request.redirect_uri });

      expect(response.status).toBe(401);
      expect((await response.json()).message).toBe("Código inválido, usado ou expirado.");
    });

    test("`redirect_uri` diferente do usado na autorização responde 401", async () => {
      const { code, verifier } = await authorizeDesktop();

      const response = await exchange({ code, code_verifier: verifier, redirect_uri: "http://127.0.0.1:51999/callback" });

      expect(response.status).toBe(401);
    });

    test("o código só serve uma vez", async () => {
      const { code, verifier, request } = await authorizeDesktop();
      const body = { code, code_verifier: verifier, redirect_uri: request.redirect_uri };

      const first = await exchange(body);
      expect(first.status).toBe(201);

      // Replay: o código foi consumido no `DELETE ... RETURNING` da troca, então
      // a segunda tentativa não encontra nada — mesmo com o verifier correto.
      const second = await exchange(body);
      expect(second.status).toBe(401);

      const { rows } = await database.query({
        text: "select count(*)::int as total from desktop_authorization_codes where code_hash = $1",
        values: [crypto.createHash("sha256").update(code).digest("hex")],
      });
      expect(rows[0].total).toBe(0);
    });
  });

  describe("Troca válida", () => {
    test("devolve um par de tokens com prazos distintos", async () => {
      const { code, verifier, request } = await authorizeDesktop();

      const response = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });

      expect(response.status).toBe(201);
      const body = await response.json();

      expect(Object.keys(body).sort()).toEqual(["access_token", "expires_at", "refresh_expires_at", "refresh_token"]);
      expect(body.access_token).toMatch(/^[0-9a-f]{96}$/);
      expect(body.refresh_token).toMatch(/^[0-9a-f]{96}$/);
      expect(body.refresh_token).not.toBe(body.access_token);

      // O token de acesso vive 1 hora: é ele que fica no cofre do sistema
      // operacional, onde qualquer processo do usuário consegue lê-lo.
      const accessHours = (new Date(body.expires_at).getTime() - Date.now()) / 3600000;
      expect(accessHours).toBeGreaterThan(DESKTOP_ACCESS_HOURS - 0.1);
      expect(accessHours).toBeLessThanOrEqual(DESKTOP_ACCESS_HOURS);

      // A sessão continua com as 8 horas de sempre — e a renovação não passa
      // dela, senão "renovar" viraria sessão infinita.
      const sessionHours = (new Date(body.refresh_expires_at).getTime() - Date.now()) / 3600000;
      expect(sessionHours).toBeGreaterThan(DESKTOP_SESSION_HOURS - 0.1);
      expect(sessionHours).toBeLessThanOrEqual(DESKTOP_SESSION_HOURS);
    });

    test("a sessão nasce com `client = 'desktop'` e o token vai para o banco em hash", async () => {
      const { code, verifier, request, user } = await authorizeDesktop({ email: "desktop.sessao.nova@gmail.com" });

      const response = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
      const { access_token } = await response.json();

      const { rows } = await database.query({
        text: "select client, token, expires_at from sessions where user_id = $1 and client = 'desktop'",
        values: [user.id],
      });

      expect(rows).toHaveLength(1);
      expect(rows[0].client).toBe("desktop");
      // O mesmo tratamento das sessões da web: o banco guarda o SHA-256, nunca o
      // token que o cliente apresenta.
      expect(rows[0].token).toBe(crypto.createHash("sha256").update(access_token).digest("hex"));
      expect(rows[0].token).not.toBe(access_token);
    });

    test("a sessão da web continua válida depois da troca", async () => {
      // O login no aplicativo **não** substitui nem expira a sessão do
      // navegador: a pessoa fica logada nos dois lugares.
      const { browserSessionToken, code, verifier, request } = await authorizeDesktop();

      await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });

      const webResponse = await fetch(`${webserver.origin}/api/v1/user`, {
        headers: { cookie: `session_id=${browserSessionToken}` },
      });
      expect(webResponse.status).toBe(200);
    });

    test("registra o dispositivo e liga a sessão a ele", async () => {
      const { user, code, verifier, request } = await authorizeDesktop({ email: "desktop.dispositivo@gmail.com" });

      const response = await exchange({
        code,
        code_verifier: verifier,
        redirect_uri: request.redirect_uri,
        device: { name: "PC da produção", platform: "windows" },
      });
      expect(response.status).toBe(201);

      const { rows: devices } = await database.query({
        text: "select id, name, platform, revoked_at from desktop_devices where user_id = $1",
        values: [user.id],
      });
      expect(devices).toHaveLength(1);
      expect(devices[0]).toMatchObject({ name: "PC da produção", platform: "windows", revoked_at: null });

      const { rows: sessions } = await database.query({
        text: "select device_id from sessions where user_id = $1 and client = 'desktop'",
        values: [user.id],
      });
      expect(sessions[0].device_id).toBe(devices[0].id);
    });

    test("sem `device`, entra e o dispositivo fica com nome genérico", async () => {
      // Uma versão antiga do aplicativo não manda o campo. Recusar a troca por
      // causa disso deslogaria quem só atualizou o servidor.
      const { user, code, verifier, request } = await authorizeDesktop({ email: "desktop.sem.dispositivo@gmail.com" });

      const response = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
      expect(response.status).toBe(201);

      const { rows } = await database.query({
        text: "select name, platform from desktop_devices where user_id = $1",
        values: [user.id],
      });
      expect(rows).toEqual([{ name: "Jogos Social Desktop", platform: "desktop" }]);
    });

    test("`device` malformado responde 400 e não cria sessão", async () => {
      // O campo é opcional, mas quando vem precisa ser usável: o valor aparece
      // numa tela e é gravado como texto.
      const { user, code, verifier, request } = await authorizeDesktop({ email: "desktop.device.invalido@gmail.com" });

      const response = await exchange({
        code,
        code_verifier: verifier,
        redirect_uri: request.redirect_uri,
        device: "meu pc",
      });
      expect(response.status).toBe(400);
      expect((await response.json()).message).toBe("Identificação do dispositivo inválida.");

      const { rows } = await database.query({
        text: "select id from sessions where user_id = $1 and client = 'desktop'",
        values: [user.id],
      });
      expect(rows).toHaveLength(0);
    });
  });
});

describe("GET /api/v1/desktop/session", () => {
  describe("Token de aplicativo", () => {
    test("sem `Authorization` responde 401", async () => {
      const response = await readSession(null);

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        name: "UnauthorizedError",
        message: "Entre no aplicativo para continuar.",
        action: "Faça novamente o login para continuar.",
        status_code: 401,
      });
    });

    test("`Authorization` malformado responde 401", async () => {
      const response = await readSession("nao-e-um-token");

      expect(response.status).toBe(401);
      expect((await response.json()).message).toBe("Entre no aplicativo para continuar.");
    });

    test("token de sessão da web não vale como token do aplicativo", async () => {
      // Isolamento de cliente: os dois tipos de sessão vivem na mesma tabela, e
      // sem o filtro por `client` um token de navegador autenticaria o app (e
      // vice-versa) — inclusive um cookie vazado por XSS.
      const { browserSessionToken } = await authorizeDesktop();

      const response = await readSession(browserSessionToken);
      expect(response.status).toBe(401);
    });

    test("sessão expirada responde 401", async () => {
      const { access_token: token } = await loginDesktop({ email: "desktop.expirado@gmail.com" });

      await database.query({
        text: "update sessions set expires_at = now() - interval '1 minute' where token = $1",
        values: [crypto.createHash("sha256").update(token).digest("hex")],
      });

      const response = await readSession(token);
      expect(response.status).toBe(401);
    });

    test("devolve apenas a identificação da conta", async () => {
      const { user, code, verifier, request } = await authorizeDesktop({ email: "desktop.conta@gmail.com" });
      const exchangeResponse = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
      const { access_token } = await exchangeResponse.json();

      const response = await readSession(access_token);

      expect(response.status).toBe(200);
      // Só o que a tela inicial do aplicativo precisa. Nem e-mail, nem CPF, nem
      // a lista de features: o aplicativo não tem o que fazer com isso.
      expect(await response.json()).toEqual({ id: user.id, username: user.username });
    });

    test("conta que perdeu `read:session` responde 403", async () => {
      const { user, code, verifier, request } = await authorizeDesktop({ email: "desktop.sem.feature@gmail.com" });
      const exchangeResponse = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
      const { access_token } = await exchangeResponse.json();

      // A permissão é reavaliada a cada leitura: tirar `read:session` da conta
      // encerra o acesso do aplicativo sem precisar apagar a sessão.
      await database.query({
        text: "update users set features = array_remove(features, 'read:session') where id = $1",
        values: [user.id],
      });

      const response = await readSession(access_token);

      expect(response.status).toBe(403);
      expect((await response.json()).message).toBe("Você não possui permissão para executar esta ação");
    });
  });
});

describe("DELETE /api/v1/desktop/session", () => {
  test("estreia a sessão do aplicativo e responde 204", async () => {
    const { access_token: token } = await loginDesktop({ email: "desktop.sair@gmail.com" });

    const response = await revokeSession(token);
    expect(response.status).toBe(204);

    // O token deixa de valer imediatamente — não há janela de carência.
    expect((await readSession(token)).status).toBe(401);
  });

  test("encerrar de novo responde 204 (idempotente)", async () => {
    // O aplicativo pode chamar `logout` duas vezes (clique duplo, retry de rede).
    // Um 401 aqui faria a tela mostrar erro depois de um logout que funcionou.
    const { access_token: token } = await loginDesktop({ email: "desktop.sair.duas.vezes@gmail.com" });

    await revokeSession(token);

    const response = await revokeSession(token);
    expect(response.status).toBe(204);
  });

  test("sem token responde 401", async () => {
    const response = await revokeSession(null);

    expect(response.status).toBe(401);
  });

  test("sair do aplicativo não desloga o navegador", async () => {
    // As duas sessões são independentes: sair do aplicativo não derruba a
    // sessão da web (e é por isso que elas têm `client` separado).
    const { browserSessionToken, code, verifier, request } = await authorizeDesktop({
      email: "desktop.sair.web@gmail.com",
    });
    const exchangeResponse = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
    const { access_token } = await exchangeResponse.json();

    await revokeSession(access_token);

    const webResponse = await fetch(`${webserver.origin}/api/v1/user`, {
      headers: { cookie: `session_id=${browserSessionToken}` },
    });
    expect(webResponse.status).toBe(200);
  });

  test("token da web não encerra sessão de aplicativo", async () => {
    // Um `DELETE` com o token da web não pode atingir a sessão desktop — o filtro
    // por `client` é o que impede um logout cruzado. A resposta continua `204`
    // porque o encerramento é idempotente: "não havia sessão de aplicativo com
    // este token" é o mesmo estado final de "acabei de encerrar".
    const { browserSessionToken } = await authorizeDesktop({ email: "desktop.sair.cruzado@gmail.com" });
    const { access_token: token } = await loginDesktop({ email: "desktop.sair.cruzado.sessao@gmail.com" });

    const response = await revokeSession(browserSessionToken);
    expect(response.status).toBe(204);

    expect((await readSession(token)).status).toBe(200);
  });
});

describe("Sessão do aplicativo e troca de senha", () => {
  test("trocar a senha encerra a sessão do aplicativo e preserva a do navegador", async () => {
    // O aplicativo vive fora do navegador, então a troca de senha precisa
    // alcançá-lo: sem isso, quem já tinha uma sessão desktop continuaria
    // entrando depois do "esqueci a senha" — o buraco que o reset deveria fechar.
    // A sessão do navegador que fez a troca é preservada de propósito.
    const { user, browserSessionToken, code, verifier, request } = await authorizeDesktop({
      email: "desktop.troca.senha@gmail.com",
    });
    const exchangeResponse = await exchange({ code, code_verifier: verifier, redirect_uri: request.redirect_uri });
    const { access_token } = await exchangeResponse.json();

    const patchResponse = await fetch(`${webserver.origin}/api/v1/users/${user.username}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `session_id=${browserSessionToken}` },
      body: JSON.stringify({ password: TEST_CREDENTIALS.newOne }),
    });
    expect(patchResponse.status).toBe(200);

    expect((await readSession(access_token)).status).toBe(401);

    const webResponse = await fetch(`${webserver.origin}/api/v1/user`, {
      headers: { cookie: `session_id=${browserSessionToken}` },
    });
    expect(webResponse.status).toBe(200);
  });
});
