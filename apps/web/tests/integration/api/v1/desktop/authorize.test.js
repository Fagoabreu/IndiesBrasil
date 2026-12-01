const { default: orchestrator } = require("tests/orchestrator");
import crypto from "node:crypto";
import { createPrivilegedUser } from "tests/helpers/testUtils";
import database from "infra/database";
import webserver from "@/infra/webserver";
import rateLimit from "@/lib/rate-limit";
import { DESKTOP_AUTHORIZATION_PATH } from "@/lib/desktop-authorization";

/**
 * `POST /api/v1/desktop/authorize` — o passo em que o **navegador** da pessoa
 * aprova o aplicativo.
 *
 * Por que estes testes existem: este endpoint é a única porta de entrada do
 * login desktop, e ele mistura três checagens que falham de formas diferentes —
 * origem (anti-CSRF), formato do pedido (PKCE + loopback) e permissão da sessão
 * do navegador. Nenhuma delas é visível na interface: o aplicativo só mostra
 * "não foi possível entrar", então sem teste a regressão passa despercebida até
 * alguém tentar entrar de verdade.
 */
const AUTHORIZE_URL = `${webserver.origin}/api/v1/desktop/authorize`;

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

/** Pedido de autorização no formato que `desktop_auth.rs` monta. */
function desktopRequest(overrides = {}) {
  return {
    redirect_uri: "http://127.0.0.1:50123/callback",
    code_challenge: crypto.randomBytes(32).toString("base64url"),
    state: crypto.randomBytes(32).toString("base64url"),
    ...overrides,
  };
}

function approve(body, { sessionToken, origin = webserver.origin } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (origin !== null) headers.Origin = origin;
  if (sessionToken) headers.cookie = `session_id=${sessionToken}`;

  return fetch(AUTHORIZE_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "manual",
  });
}

describe("POST /api/v1/desktop/authorize", () => {
  describe("Visitante sem sessão no navegador", () => {
    test("não autoriza o aplicativo", async () => {
      const response = await approve(desktopRequest());

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        name: "ForbiddenError",
        message: "Entre com uma conta autorizada para continuar.",
        action: "Verifique as features necessárias antes de continuar.",
        status_code: 403,
      });
    });

    test("cookie de sessão inválido responde 401 em vez de 403", async () => {
      // Quem chega com um `session_id` que não existe é tratado como sessão
      // vencida — e não como falta de permissão. A distinção importa porque o
      // aplicativo trata 401 como "peça login de novo" e 403 como "esta conta
      // não pode entrar".
      const response = await approve(desktopRequest(), { sessionToken: "f".repeat(96) });

      expect(response.status).toBe(401);
      expect((await response.json()).name).toBe("UnauthorizedError");
    });
  });

  describe("Origem da requisição", () => {
    test("sem `Origin` a autorização é recusada", async () => {
      const { sessionToken } = await createPrivilegedUser([], { email: "desktop.sem.origem@gmail.com" });

      const response = await approve(desktopRequest(), { sessionToken, origin: null });

      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        name: "ForbiddenError",
        message: "Origem inválida para autorizar o aplicativo.",
        action: "Verifique as features necessárias antes de continuar.",
        status_code: 403,
      });
    });

    test("`Origin` de outro site é recusada", async () => {
      // CSRF: sem essa checagem, um site qualquer conseguiria disparar o POST e
      // receber o `code` no `Location` — o que já seria meia autorização.
      const { sessionToken } = await createPrivilegedUser([], { email: "desktop.csrf@gmail.com" });

      const response = await approve(desktopRequest(), { sessionToken, origin: "https://evil.example" });

      expect(response.status).toBe(403);
      expect((await response.json()).message).toBe("Origem inválida para autorizar o aplicativo.");
    });
  });

  describe("Formato do pedido", () => {
    const invalidRequests = [
      ["`https` em vez do loopback", { redirect_uri: "https://127.0.0.1:50123/callback" }],
      ["`localhost` em vez de `127.0.0.1`", { redirect_uri: "http://localhost:50123/callback" }],
      ["porta privilegiada", { redirect_uri: "http://127.0.0.1:80/callback" }],
      ["caminho diferente de `/callback`", { redirect_uri: "http://127.0.0.1:50123/receber" }],
      ["`code_challenge` curto demais", { code_challenge: "a".repeat(42) }],
      ["`state` fora do alfabeto base64url", { state: `${"a".repeat(42)}+` }],
    ];

    test.each(invalidRequests)("%s responde 400", async (_label, overrides) => {
      const { sessionToken } = await createPrivilegedUser([], {
        email: `desktop.invalido.${crypto.randomUUID()}@gmail.com`,
      });

      const response = await approve(desktopRequest(overrides), { sessionToken });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        name: "ValidationError",
        message: "Solicitação inválida. Inicie novamente no aplicativo.",
        action: "Ajuste os dados enviados e tente novamente.",
        status_code: 400,
      });
    });
  });

  /**
   * O caminho que a pessoa realmente percorre: o `<form method="post">` da
   * página de autorização. Ele não fala JSON — manda
   * `application/x-www-form-urlencoded` e pede HTML no `Accept` —, e é o único
   * ponto em que o `req.body` vem do body parser de formulário do Next. Sem
   * estes testes, uma quebra no parse do formulário ou uma resposta de erro em
   * JSON cru passariam despercebidas: o aplicativo só sabe dizer que não entrou.
   */
  describe("Formulário do navegador", () => {
    function submit(body, { sessionToken, forwardedFor } = {}) {
      const headers = {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Origin: webserver.origin,
      };
      if (sessionToken) headers.cookie = `session_id=${sessionToken}`;
      if (forwardedFor) headers["X-Forwarded-For"] = forwardedFor;

      return fetch(AUTHORIZE_URL, {
        method: "POST",
        headers,
        body: new URLSearchParams(body).toString(),
        redirect: "manual",
      });
    }

    test("autoriza e devolve o `code` no loopback", async () => {
      const { sessionToken } = await createPrivilegedUser([], { email: "desktop.formulario@gmail.com" });
      const request = desktopRequest();

      const response = await submit(request, { sessionToken });

      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location"));
      expect(`${location.origin}${location.pathname}`).toBe(request.redirect_uri);
      expect(location.searchParams.get("state")).toBe(request.state);
      expect(location.searchParams.get("code")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    test("sem sessão, volta para a página em vez de mostrar JSON", async () => {
      const request = desktopRequest();

      const response = await submit(request);

      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location"), webserver.origin);
      expect(location.pathname).toBe(DESKTOP_AUTHORIZATION_PATH);
      // O pedido volta inteiro: é com esses três campos que a página remonta o
      // formulário para a próxima tentativa.
      expect(location.searchParams.get("state")).toBe(request.state);
      expect(location.searchParams.get("motivo")).toBeNull();
    });

    test("pedido inválido volta para a página sem parâmetros", async () => {
      const response = await submit({ redirect_uri: "https://evil.example/callback" });

      expect(response.status).toBe(303);
      expect(new URL(response.headers.get("location"), webserver.origin).pathname).toBe(DESKTOP_AUTHORIZATION_PATH);
    });

    test("excesso de tentativas volta com o motivo `limite`", async () => {
      // `X-Forwarded-For` é o que decide o IP do limiter (`getClientIp` lê a
      // última entrada). Um endereço de documentação (RFC 5737) isola este teste
      // do resto da suíte, que fala por loopback — e loopback nunca é limitado.
      const forwardedFor = "203.0.113.7";
      let response;
      let motive = null;

      for (let attempt = 1; attempt <= rateLimit.limiters.desktop.max + 1; attempt += 1) {
        response = await submit(desktopRequest(), { forwardedFor });
        motive = new URL(response.headers.get("location"), webserver.origin).searchParams.get("motivo");
        if (motive) break;
      }

      expect(response.status).toBe(303);
      expect(motive).toBe("limite");
    });
  });

  describe("Usuário autenticado", () => {
    test("conta sem `create:session` (não ativada) não autoriza", async () => {
      const inactiveUser = await orchestrator.createUser({ email: "desktop.nao.ativado@gmail.com" });
      const { token } = await orchestrator.createSession(inactiveUser);

      const response = await approve(desktopRequest(), { sessionToken: token });

      expect(response.status).toBe(403);
      expect((await response.json()).message).toBe("Entre com uma conta autorizada para continuar.");
    });

    test("autoriza e devolve o `code` no loopback", async () => {
      const { sessionToken } = await createPrivilegedUser([], { email: "desktop.autoriza@gmail.com" });
      const request = desktopRequest();

      const response = await approve(request, { sessionToken });

      expect(response.status).toBe(303);
      const location = new URL(response.headers.get("location"));
      // O destino é o loopback que o aplicativo abriu — nunca um endereço
      // escolhido pelo pedido além do que `parseDesktopRequest` aceitou.
      expect(`${location.origin}${location.pathname}`).toBe(request.redirect_uri);
      expect(location.searchParams.get("state")).toBe(request.state);

      const code = location.searchParams.get("code");
      expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    test("o banco guarda o hash do `code`, nunca o `code`", async () => {
      // Mesmo raciocínio do hash dos tokens de sessão: um dump do banco não pode
      // entregar um `code` que ainda serve para trocar por sessão.
      const { sessionToken } = await createPrivilegedUser([], { email: "desktop.hash.code@gmail.com" });
      const request = desktopRequest();

      const response = await approve(request, { sessionToken });
      const code = new URL(response.headers.get("location")).searchParams.get("code");

      const { rows } = await database.query({
        text: "select code_hash, challenge, redirect_uri, expires_at from desktop_authorization_codes where challenge = $1",
        values: [request.code_challenge],
      });

      expect(rows).toHaveLength(1);
      expect(rows[0].code_hash).toBe(crypto.createHash("sha256").update(code).digest("hex"));
      expect(rows[0].code_hash).not.toBe(code);
      expect(rows[0].redirect_uri).toBe(request.redirect_uri);

      // Curta duração: é um código de passagem, não uma credencial.
      const minutesToExpire = (new Date(rows[0].expires_at).getTime() - Date.now()) / 60000;
      expect(minutesToExpire).toBeGreaterThan(0);
      expect(minutesToExpire).toBeLessThanOrEqual(2);
    });

    test("a autorização nasce ligada à sessão do navegador", async () => {
      // O `code` não carrega usuário: quem resolve o dono é a sessão do navegador
      // que o emitiu. Se essa ligação quebrar, o código passa a valer para
      // qualquer conta.
      const { user, sessionToken } = await createPrivilegedUser([], { email: "desktop.dono@gmail.com" });

      const response = await approve(desktopRequest(), { sessionToken });
      const code = new URL(response.headers.get("location")).searchParams.get("code");

      const { rows } = await database.query({
        text: `select s.user_id from desktop_authorization_codes c
               join sessions s on s.id = c.browser_session_id
               where c.code_hash = $1`,
        values: [crypto.createHash("sha256").update(code).digest("hex")],
      });

      expect(rows).toHaveLength(1);
      expect(rows[0].user_id).toBe(user.id);
    });
  });
});
