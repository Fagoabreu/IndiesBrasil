import {
  DESKTOP_AUTHORIZATION_PATH,
  desktopAuthorizationPath,
  desktopFailurePath,
  desktopReturnPath,
  parseDesktopRequest,
} from "@/lib/desktop-authorization";

/**
 * A validação do pedido de login desktop é a fronteira entre "o aplicativo pediu"
 * e "qualquer um pediu". Ela aceita **apenas** loopback em `http`, porta alta e
 * tokens no alfabeto base64url — o suficiente para o `desktop_auth.rs`, insuficiente
 * para um `redirect_uri` apontar para um site de terceiro.
 */
const validRequest = {
  redirect_uri: "http://127.0.0.1:43210/callback",
  code_challenge: "A".repeat(43),
  state: "B".repeat(43),
};

describe("parseDesktopRequest", () => {
  test("aceita o pedido que o aplicativo monta", () => {
    expect(parseDesktopRequest(validRequest)).toEqual(validRequest);
  });

  test("aceita as duas pontas da faixa de portas permitida", () => {
    expect(parseDesktopRequest({ ...validRequest, redirect_uri: "http://127.0.0.1:1024/callback" })).not.toBeNull();
    expect(parseDesktopRequest({ ...validRequest, redirect_uri: "http://127.0.0.1:65535/callback" })).not.toBeNull();
  });

  test("devolve só os três campos conhecidos, nunca o objeto inteiro", () => {
    expect(parseDesktopRequest({ ...validRequest, next: "//evil.example" })).toEqual(validRequest);
  });

  const rejected = [
    ["`redirect_uri` com `https`", { redirect_uri: "https://127.0.0.1:43210/callback" }],
    ["`redirect_uri` com `localhost`", { redirect_uri: "http://localhost:43210/callback" }],
    ["`redirect_uri` fora do loopback", { redirect_uri: "http://evil.example:43210/callback" }],
    ["porta abaixo de 1024", { redirect_uri: "http://127.0.0.1:1023/callback" }],
    ["porta acima de 65535", { redirect_uri: "http://127.0.0.1:70000/callback" }],
    ["caminho diferente de `/callback`", { redirect_uri: "http://127.0.0.1:43210/autorizar" }],
    ["`redirect_uri` com query própria", { redirect_uri: "http://127.0.0.1:43210/callback?next=/x" }],
    ["`code_challenge` curto demais", { code_challenge: "A".repeat(42) }],
    ["`code_challenge` longo demais", { code_challenge: "A".repeat(129) }],
    ["`code_challenge` com caractere fora do base64url", { code_challenge: `${"A".repeat(42)}=` }],
    ["`state` ausente", { state: undefined }],
    ["pedido vazio", { redirect_uri: undefined, code_challenge: undefined, state: undefined }],
  ];

  test.each(rejected)("recusa %s", (_label, overrides) => {
    expect(parseDesktopRequest({ ...validRequest, ...overrides })).toBeNull();
  });
});

describe("desktopAuthorizationPath", () => {
  test("monta o caminho da página com o pedido na query", () => {
    const path = desktopAuthorizationPath(validRequest);

    expect(path.startsWith(`${DESKTOP_AUTHORIZATION_PATH}?`)).toBe(true);
    const parsed = new URL(path, "http://localhost");
    expect(Object.fromEntries(parsed.searchParams)).toEqual(validRequest);
  });
});

describe("desktopFailurePath", () => {
  // Este caminho é o `Location` de um `303` disparado pelo clique em
  // "Autorizar aplicativo". Se ele perder um dos três parâmetros, a página não
  // consegue reconstruir o formulário e o utilizador fica sem botão para tentar
  // de novo — o mesmo beco sem saída que o JSON cru fazia, só que em HTML.
  test("devolve o pedido inteiro para a página, mais o motivo", () => {
    const path = desktopFailurePath(validRequest, "limite");

    expect(path.startsWith(`${DESKTOP_AUTHORIZATION_PATH}?`)).toBe(true);
    const parsed = new URL(path, "http://localhost");
    expect(parseDesktopRequest(Object.fromEntries(parsed.searchParams))).toEqual(validRequest);
    expect(parsed.searchParams.get("motivo")).toBe("limite");
  });

  test("sem motivo, devolve só o pedido", () => {
    expect(new URL(desktopFailurePath(validRequest), "http://localhost").searchParams.get("motivo")).toBeNull();
  });

  test("com pedido inválido cai para a página sem query", () => {
    expect(desktopFailurePath(null)).toBe(DESKTOP_AUTHORIZATION_PATH);
    expect(desktopFailurePath(null, "limite")).toBe(`${DESKTOP_AUTHORIZATION_PATH}?motivo=limite`);
  });

  test("escapa o motivo em vez de deixá-lo abrir parâmetros novos", () => {
    const parsed = new URL(desktopFailurePath(validRequest, "a&next=//evil.example"), "http://localhost");

    expect(parsed.searchParams.get("next")).toBeNull();
    expect(parsed.searchParams.get("motivo")).toBe("a&next=//evil.example");
  });
});

describe("desktopReturnPath", () => {
  test("devolve o próprio caminho quando o pedido é válido", () => {
    const path = desktopAuthorizationPath(validRequest);

    expect(desktopReturnPath(path)).toBe(path);
  });

  test("descarta campos que não fazem parte do pedido", () => {
    const path = `${desktopAuthorizationPath(validRequest)}&next=${encodeURIComponent("//evil.example")}`;

    expect(desktopReturnPath(path)).toBe(desktopAuthorizationPath(validRequest));
  });

  // `desktopReturnPath` alimenta um `redirect` depois do login: aceitar qualquer
  // coisa aqui seria um open redirect servido pela própria página de login.
  test.each([
    ["endereço absoluto", "https://evil.example"],
    ["caminho protocol-relative", "//evil.example"],
    ["outra página do site", "/configuracoes"],
    ["o caminho sem query", DESKTOP_AUTHORIZATION_PATH],
    ["pedido inválido no caminho", `${DESKTOP_AUTHORIZATION_PATH}?redirect_uri=https%3A%2F%2Fevil.example`],
    ["vazio", ""],
    ["nulo", null],
    ["indefinido", undefined],
  ])("cai para a home com %s", (_label, value) => {
    expect(desktopReturnPath(value)).toBe("/");
  });
});
