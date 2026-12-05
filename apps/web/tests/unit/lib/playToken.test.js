import { PLAY_URL_TTL_SECONDS, createPlayToken, playTokenPayload, verifyPlayToken } from "@/lib/playToken";

/**
 * Token do player.
 *
 * Ele é a autorização de **cada arquivo** do jogo: o `iframe` roda com origem
 * opaca, então o `.wasm` e o atlas chegam sem cookie nenhum, e o que prova que
 * aquilo pode ser servido é esta assinatura. Um token forjável abriria jogo pago
 * e jogo bloqueado pela moderação — por isso os casos negativos são a maior
 * parte do arquivo.
 */

const BUILD_ID = "5f2d7c1e-0000-4000-8000-000000000001";
const SECRET = "segredo-de-teste-do-player";

describe("Assinatura do token", () => {
  test("Token criado é aceito para a mesma build", () => {
    const { token, expires_at } = createPlayToken(BUILD_ID, { secret: SECRET });

    expect(verifyPlayToken({ buildId: BUILD_ID, token, secret: SECRET })).toBe(true);
    expect(Number.isNaN(Date.parse(expires_at))).toBe(false);
  });

  test("Token de uma build não abre outra", () => {
    const { token } = createPlayToken(BUILD_ID, { secret: SECRET });

    expect(verifyPlayToken({ buildId: "outra-build", token, secret: SECRET })).toBe(false);
  });

  test("Assinatura alterada é recusada", () => {
    const { token } = createPlayToken(BUILD_ID, { secret: SECRET });
    const [expiresAt, signature] = token.split("-");
    const tampered = `${expiresAt}-${signature.slice(0, -1)}${signature.slice(-1) === "a" ? "b" : "a"}`;

    expect(verifyPlayToken({ buildId: BUILD_ID, token: tampered, secret: SECRET })).toBe(false);
  });

  test("Token expirado é recusado", () => {
    const now = Date.now();
    const { token } = createPlayToken(BUILD_ID, { secret: SECRET, now });

    const afterExpiry = now + PLAY_URL_TTL_SECONDS * 1000 + 1;

    expect(verifyPlayToken({ buildId: BUILD_ID, token, secret: SECRET, now: afterExpiry })).toBe(false);
  });

  test("Segredo diferente invalida o token", () => {
    const { token } = createPlayToken(BUILD_ID, { secret: SECRET });

    expect(verifyPlayToken({ buildId: BUILD_ID, token, secret: "outro-segredo" })).toBe(false);
  });

  test("Lixo no lugar do token não vira acesso", () => {
    expect(verifyPlayToken({ buildId: BUILD_ID, token: "", secret: SECRET })).toBe(false);
    expect(verifyPlayToken({ buildId: BUILD_ID, token: "abc", secret: SECRET })).toBe(false);
    expect(verifyPlayToken({ buildId: BUILD_ID, token: undefined, secret: SECRET })).toBe(false);
  });

  test("O texto assinado cobre build e validade", () => {
    expect(playTokenPayload({ buildId: BUILD_ID, expiresAt: 123 })).toBe(`play\n${BUILD_ID}\n123`);
  });
});
