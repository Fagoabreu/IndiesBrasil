import crypto from "node:crypto";
import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import { createPrivilegedUser } from "tests/helpers/testUtils";
import { DESKTOP_FAILURE_RATE_LIMITED, desktopAuthorizationPath } from "@/lib/desktop-authorization";

/**
 * `GET /desktop/autorizar` — a página onde a pessoa confirma o aplicativo.
 *
 * O que este arquivo fixa, e por quê:
 *
 *  - **o pedido chega ao HTML**, em campos ocultos: sem eles o `<form
 *    method="post">` enviaria um corpo vazio e o `POST` responderia `400`;
 *  - **`?motivo=` vira aviso na página**, que é o outro lado do `303` de erro do
 *    `POST` — sozinho, o redirect só trocaria o JSON cru por uma página que
 *    finge que nada aconteceu;
 *  - **motivo desconhecido não vira texto**: a chave é traduzida por um mapa
 *    fixo, então uma URL escrita à mão não escreve nada em nome do servidor;
 *  - **sem cookie válido, manda para o login** com o pedido de volta, para o
 *    clique não perder o trabalho de ter aberto o aplicativo.
 */
const origin = webserver.origin;

const request = {
  redirect_uri: "http://127.0.0.1:50123/callback",
  code_challenge: crypto.randomBytes(32).toString("base64url"),
  state: crypto.randomBytes(32).toString("base64url"),
};

const RATE_LIMIT_NOTICE = "Muitas tentativas em pouco tempo.";

let session;

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  session = await createPrivilegedUser([], { email: "desktop.pagina@gmail.com" });
});

function open(query, { withSession = true } = {}) {
  const headers = withSession ? { cookie: `session_id=${session.sessionToken}` } : {};
  return fetch(`${origin}/desktop/autorizar?${new URLSearchParams(query)}`, { headers, redirect: "manual" });
}

describe("GET /desktop/autorizar", () => {
  test("sem cookie válido manda para o login com o pedido de volta", async () => {
    const response = await open(request, { withSession: false });

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`/login?desktopReturn=${encodeURIComponent(desktopAuthorizationPath(request))}`);
  });

  test("com sessão mostra o pedido em campos ocultos", async () => {
    const response = await open(request);

    expect(response.status).toBe(200);
    const html = await response.text();
    for (const [name, value] of Object.entries(request)) {
      expect(html).toContain(`name="${name}"`);
      expect(html).toContain(`value="${value}"`);
    }
    expect(html).toContain("Autorizar aplicativo");
  });

  test("o motivo do `POST` vira aviso sem tirar o botão", async () => {
    const response = await open({ ...request, motivo: DESKTOP_FAILURE_RATE_LIMITED });

    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(RATE_LIMIT_NOTICE);
    // O aviso é sobre esperar, não sobre desistir: o formulário continua ali
    // para a tentativa seguinte.
    expect(html).toContain("Autorizar aplicativo");
  });

  test("motivo desconhecido não vira texto na página", async () => {
    const response = await open({ ...request, motivo: "<script>alert(1)</script>" });

    expect(response.status).toBe(200);
    // `__NEXT_DATA__` carrega a `query` inteira por desenho (é JSON escapado);
    // o que não pode existir é o valor *renderizado* na página.
    const html = (await response.text()).replace(/<script id="__NEXT_DATA__"[\s\S]*?<\/script>/, "");
    expect(html).not.toContain("alert(1)");
    expect(html).not.toContain(RATE_LIMIT_NOTICE);
  });

  test("pedido fora do loopback responde 400 com a instrução de recomeçar", async () => {
    const response = await open({ redirect_uri: "https://evil.example/callback" });

    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Solicitação inválida");
  });
});
