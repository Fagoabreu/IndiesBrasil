const { default: orchestrator } = require("tests/orchestrator");
import crypto from "node:crypto";
import session from "models/session";
import database from "infra/database";
import { loginDesktop, readSession, refreshSession, revokeSession } from "tests/helpers/desktopAuth";

/**
 * `POST /api/v1/desktop/refresh` — a renovação silenciosa da sessão do
 * aplicativo.
 *
 * O que estes testes protegem: o token de acesso que fica no cofre do sistema
 * operacional vive 1 hora, então **toda** sessão de 8 horas passa por esta rota
 * várias vezes. Se ela aceitar um token duas vezes, uma cópia do cofre continua
 * valendo; se ela estender o prazo a cada chamada, a sessão de 8 horas vira
 * eterna; se ela não gravar o token novo, o aplicativo fica logado com um token
 * que o servidor não reconhece.
 */
const DESKTOP_SESSION_HOURS = session.DESKTOP_EXPIRATION_IN_MILLISECONDS / (60 * 60 * 1000);

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

describe("POST /api/v1/desktop/refresh", () => {
  describe("Formato do pedido", () => {
    test("sem `refresh_token` responde 400", async () => {
      const response = await refreshSession({});

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        name: "ValidationError",
        message: "Token de renovação inválido.",
        action: "Ajuste os dados enviados e tente novamente.",
        status_code: 400,
      });
    });

    test("`refresh_token` fora do formato responde 400", async () => {
      const response = await refreshSession({ refresh_token: "curto" });

      expect(response.status).toBe(400);
    });
  });

  describe("Rotação", () => {
    test("troca o par e o token de acesso novo já vale", async () => {
      const login = await loginDesktop({ email: "refresh.rotacao@gmail.com" });

      const response = await refreshSession({ refresh_token: login.refresh_token });

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(Object.keys(body).sort()).toEqual(["access_token", "expires_at", "refresh_expires_at", "refresh_token"]);
      expect(body.access_token).toMatch(/^[0-9a-f]{96}$/);
      expect(body.refresh_token).toMatch(/^[0-9a-f]{96}$/);
      expect(body.access_token).not.toBe(login.access_token);
      expect(body.refresh_token).not.toBe(login.refresh_token);

      expect((await readSession(body.access_token)).status).toBe(200);
      // O token anterior morre na rotação: a sessão tem um token de acesso por
      // vez, então uma cópia antiga do cofre não sobrevive ao refresh legítimo.
      expect((await readSession(login.access_token)).status).toBe(401);
    });

    test("grava o token novo em hash, na mesma sessão", async () => {
      const login = await loginDesktop({ email: "refresh.hash@gmail.com" });
      const refreshed = await (await refreshSession({ refresh_token: login.refresh_token })).json();

      const { rows } = await database.query({
        text: "select token from sessions where user_id = $1 and client = 'desktop'",
        values: [login.user.id],
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].token).toBe(hash(refreshed.access_token));

      const { rows: tokens } = await database.query({
        text: `select token_hash, used_at from desktop_refresh_tokens
               where session_id in (select id from sessions where user_id = $1)
               order by created_at`,
        values: [login.user.id],
      });
      expect(tokens.map((row) => row.token_hash)).toEqual([hash(login.refresh_token), hash(refreshed.refresh_token)]);
      // O consumo fica registrado: é esse histórico que permite detectar reuso.
      expect(tokens[0].used_at).not.toBeNull();
      expect(tokens[1].used_at).toBeNull();
    });

    test("não estende o fim da sessão de 8 horas", async () => {
      const login = await loginDesktop({ email: "refresh.prazo@gmail.com" });

      const body = await (await refreshSession({ refresh_token: login.refresh_token })).json();

      expect(new Date(body.refresh_expires_at).toISOString()).toBe(new Date(login.refresh_expires_at).toISOString());
      const hoursToExpire = (new Date(body.refresh_expires_at).getTime() - Date.now()) / 3600000;
      expect(hoursToExpire).toBeLessThanOrEqual(DESKTOP_SESSION_HOURS);
    });
  });

  describe("Token já usado", () => {
    test("reapresentar o token antigo responde 401 e derruba o dispositivo", async () => {
      const login = await loginDesktop({
        email: "refresh.reuso@gmail.com",
        device: { name: "PC do reuso", platform: "windows" },
      });
      const refreshed = await (await refreshSession({ refresh_token: login.refresh_token })).json();

      const replay = await refreshSession({ refresh_token: login.refresh_token });
      expect(replay.status).toBe(401);
      expect((await replay.json()).message).toBe("A sessão do aplicativo expirou. Entre novamente no aplicativo.");

      // O par emitido na primeira rotação também cai: diante de duas cópias do
      // mesmo token, o servidor não tem como saber qual é a legítima.
      expect((await readSession(refreshed.access_token)).status).toBe(401);
      expect((await refreshSession({ refresh_token: refreshed.refresh_token })).status).toBe(401);

      const { rows } = await database.query({
        text: "select revoked_at from desktop_devices where user_id = $1",
        values: [login.user.id],
      });
      expect(rows[0].revoked_at).not.toBeNull();
    });

    test("um token inventado não derruba ninguém", async () => {
      // Só o reuso comprovado revoga: um chute de token não pode servir para
      // deslogar outra pessoa.
      const login = await loginDesktop({ email: "refresh.inventado@gmail.com" });

      const response = await refreshSession({ refresh_token: "a".repeat(96) });
      expect(response.status).toBe(401);

      expect((await readSession(login.access_token)).status).toBe(200);
    });
  });

  describe("Sessão encerrada", () => {
    test("depois do logout a renovação responde 401", async () => {
      // Sem isso o logout seria reversível: bastaria guardar o refresh token que
      // o aplicativo tinha em mãos.
      const login = await loginDesktop({ email: "refresh.pos.logout@gmail.com" });
      expect((await revokeSession(login.access_token)).status).toBe(204);

      const response = await refreshSession({ refresh_token: login.refresh_token });

      expect(response.status).toBe(401);
    });

    test("sessão expirada não renova", async () => {
      const login = await loginDesktop({ email: "refresh.sessao.expirada@gmail.com" });
      await database.query({
        text: "update sessions set expires_at = now() - interval '1 minute' where user_id = $1 and client = 'desktop'",
        values: [login.user.id],
      });

      const response = await refreshSession({ refresh_token: login.refresh_token });

      expect(response.status).toBe(401);
    });

    test("token de renovação vencido responde 401", async () => {
      const login = await loginDesktop({ email: "refresh.token.vencido@gmail.com" });
      await database.query({
        text: `update desktop_refresh_tokens set expires_at = now() - interval '1 minute'
               where session_id in (select id from sessions where user_id = $1)`,
        values: [login.user.id],
      });

      const response = await refreshSession({ refresh_token: login.refresh_token });

      expect(response.status).toBe(401);
    });
  });

  describe("Isolamento entre clientes", () => {
    test("token de sessão da web não renova sessão de aplicativo", async () => {
      // Os dois tokens têm o mesmo formato (96 hexadecimais). Sem a busca na
      // tabela de renovações, um token da web entraria aqui como se fosse um.
      const login = await loginDesktop({ email: "refresh.token.web@gmail.com" });

      const response = await refreshSession({ refresh_token: login.browserSessionToken });

      expect(response.status).toBe(401);
    });
  });
});
