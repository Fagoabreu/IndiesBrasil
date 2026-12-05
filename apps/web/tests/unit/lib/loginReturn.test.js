import { loginReturnPath } from "@/lib/loginReturn";

/**
 * `?next=` é lido da URL e vira destino do `router.push` depois do login.
 *
 * O teste fixa a fronteira: caminho interno passa; tudo o que o navegador
 * poderia interpretar como outro site — endereço absoluto, protocol-relative,
 * barra invertida — cai para a raiz.
 */
describe("loginReturnPath", () => {
  test.each([["/"], ["/jogos/meu-jogo"], ["/jogos/meu-jogo?aba=downloads"], ["/estudios/qualquer/configuracoes"]])(
    "devolve o caminho interno %s",
    (value) => {
      expect(loginReturnPath(value)).toBe(value);
    },
  );

  test.each([
    ["endereço absoluto", "https://evil.example"],
    ["esquema `javascript:`", "javascript:alert(1)"],
    ["caminho protocol-relative", "//evil.example"],
    ["barra invertida no início", "/\\evil.example"],
    ["barra invertida no meio", "/jogos\\evil.example"],
    ["espaço no caminho", "/jogos/meu jogo"],
    ["quebra de linha", "/jogos/x\nSet-Cookie: sessao=1"],
    ["sem barra inicial", "jogos/meu-jogo"],
    ["vazio", ""],
    ["nulo", null],
    ["indefinido", undefined],
    ["query repetida (lista)", ["/jogos/a", "/jogos/b"]],
  ])("cai para a raiz com %s", (_label, value) => {
    expect(loginReturnPath(value)).toBe("/");
  });
});
