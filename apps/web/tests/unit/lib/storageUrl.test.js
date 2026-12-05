import { isSafeDownloadName, isSafeStorageKey, signStorageUrl, verifyStorageUrl } from "@/lib/storageUrl";

/**
 * Assinatura das URLs do storage local.
 *
 * O driver local existe para `npm run dev` e para a suíte de integração; a
 * garantia que ele precisa dar é a mesma do R2: **a URL que o navegador recebe
 * não pode ser forjada nem reaproveitada fora do que foi autorizado**. Estes
 * casos fixam as quatro pontas — método, chave, validade e nome do download.
 */

const SECRET = "segredo-de-teste";
const FAR_FUTURE = Date.now() + 60 * 60 * 1000;

function sign(overrides = {}) {
  return {
    key: "games/jogo-1/build-1/instalador.zip",
    method: "GET",
    expiresAt: FAR_FUTURE,
    fileName: "Instalador.zip",
    secret: SECRET,
    ...overrides,
  };
}

function verifyFrom(query, overrides = {}) {
  const params = new URLSearchParams(query);

  return verifyStorageUrl({
    key: "games/jogo-1/build-1/instalador.zip",
    method: "GET",
    expires: params.get("expires"),
    signature: params.get("signature"),
    fileName: params.get("filename") || "",
    secret: SECRET,
    ...overrides,
  });
}

describe("Assinatura da URL de storage", () => {
  test("Aceita a URL que ele mesmo assinou", () => {
    expect(verifyFrom(signStorageUrl(sign()))).toBe(true);
  });

  test("Recusa a mesma URL para outro método", () => {
    const query = signStorageUrl(sign({ method: "PUT" }));

    expect(verifyFrom(query)).toBe(false);
    expect(verifyFrom(query, { method: "PUT" })).toBe(true);
  });

  test("Recusa URL expirada", () => {
    const query = signStorageUrl(sign({ expiresAt: Date.now() - 1000 }));

    expect(verifyFrom(query)).toBe(false);
  });

  test("Recusa chave trocada, mesmo com a assinatura do outra chave", () => {
    const query = signStorageUrl(sign());

    expect(verifyFrom(query, { key: "games/outro-jogo/build-9/instalador.zip" })).toBe(false);
  });

  test("Recusa nome de download adulterado", () => {
    const query = signStorageUrl(sign());

    expect(verifyFrom(query, { fileName: "Outro Jogo.zip" })).toBe(false);
  });

  test("Recusa segredo diferente", () => {
    const query = signStorageUrl(sign());

    expect(verifyFrom(query, { secret: "outro-segredo" })).toBe(false);
  });

  test("Recusa quando falta assinatura ou validade", () => {
    expect(verifyFrom("filename=Instalador.zip")).toBe(false);
    expect(verifyFrom("")).toBe(false);
  });

  test("Não assina sem segredo configurado", () => {
    expect(() => signStorageUrl(sign({ secret: "" }))).toThrow(/STORAGE_LOCAL_SECRET/);
  });
});

describe("Chaves e nomes aceitos na URL de storage", () => {
  test("Aceita caminho relativo em kebab-case", () => {
    expect(isSafeStorageKey("games/abc/build/meu-jogo.zip")).toBe(true);
  });

  test("Recusa travessia de diretório e caminho absoluto", () => {
    expect(isSafeStorageKey("games/../../.env.development")).toBe(false);
    expect(isSafeStorageKey("/etc/passwd")).toBe(false);
    expect(isSafeStorageKey("games//vazio.zip")).toBe(false);
    expect(isSafeStorageKey("games/a b.zip")).toBe(false);
    expect(isSafeStorageKey("")).toBe(false);
  });

  test("Nome de download não pode ter caminho nem caractere de controle", () => {
    expect(isSafeDownloadName("Jogo.zip")).toBe(true);
    expect(isSafeDownloadName("")).toBe(true);
    expect(isSafeDownloadName("../Jogo.zip")).toBe(false);
    expect(isSafeDownloadName("pasta/Jogo.zip")).toBe(false);
    expect(isSafeDownloadName("Jogo\u0000.zip")).toBe(false);
  });
});
