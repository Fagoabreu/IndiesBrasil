import {
  BUILD_TOKEN_PREFIX,
  BUILD_TOKEN_PREFIX_LENGTH,
  buildTokenFromHeader,
  createBuildTokenValue,
  hashBuildToken,
  isBuildToken,
} from "@/lib/buildToken";

/**
 * Token de build, em regras puras.
 *
 * O que se fixa aqui é o que o resto do sistema assume: o formato (`jb_` +
 * 43 caracteres), o hash ser estável e não reversível, e o parser de header
 * recusar tudo que não é um Bearer de build — sem transformar header alheio em
 * erro, porque a rota cai na sessão nesse caso.
 */
describe("lib/buildToken", () => {
  describe("createBuildTokenValue", () => {
    test("sorteia token com prefixo identificável e tamanho fixo", () => {
      const { token, prefix } = createBuildTokenValue();

      expect(token.startsWith(BUILD_TOKEN_PREFIX)).toBe(true);
      // 32 bytes em base64url = 43 caracteres sem padding.
      expect(token).toHaveLength(BUILD_TOKEN_PREFIX.length + 43);
      expect(prefix).toHaveLength(BUILD_TOKEN_PREFIX_LENGTH);
      expect(token.startsWith(prefix)).toBe(true);
      expect(isBuildToken(token)).toBe(true);
    });

    test("não repete token entre chamadas", () => {
      const values = new Set(Array.from({ length: 50 }, () => createBuildTokenValue().token));

      expect(values.size).toBe(50);
    });
  });

  describe("isBuildToken", () => {
    test.each([
      ["token gerado", createBuildTokenValue().token, true],
      ["sem prefixo", "a".repeat(43), false],
      ["prefixo errado", `jb${"a".repeat(43)}`, false],
      ["curto demais", "jb_abc", false],
      ["caractere fora do base64url", `jb_${"a".repeat(42)}+`, false],
      ["vazio", "", false],
      ["nulo", null, false],
    ])("%s", (_label, value, expected) => {
      expect(isBuildToken(value)).toBe(expected);
    });
  });

  describe("hashBuildToken", () => {
    test("é estável, hex de 64 e independente do token", () => {
      const { token } = createBuildTokenValue();
      const first = hashBuildToken(token);

      expect(first).toBe(hashBuildToken(token));
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(first).not.toContain(token);
      expect(hashBuildToken(`${token}x`)).not.toBe(first);
    });
  });

  describe("buildTokenFromHeader", () => {
    test("extrai o token de um Bearer válido", () => {
      const { token } = createBuildTokenValue();

      expect(buildTokenFromHeader(`Bearer ${token}`)).toBe(token);
      // Esquema é case-insensitive (RFC 7235) e espaço extra não invalida.
      expect(buildTokenFromHeader(`bearer   ${token}  `)).toBe(token);
    });

    test.each([
      ["ausente", undefined],
      ["vazio", ""],
      ["esquema Basic", "Basic YWJjOmRlZg=="],
      ["Bearer sem prefixo jb_", `Bearer ${"b".repeat(43)}`],
      ["texto solto", "jb_token"],
      ["só o esquema", "Bearer"],
    ])("ignora header %s", (_label, value) => {
      expect(buildTokenFromHeader(value)).toBeNull();
    });
  });
});
