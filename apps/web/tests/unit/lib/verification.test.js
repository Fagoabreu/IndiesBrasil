import { formatCnpj, normalizeCnpj, verificationKindLabel, verificationStatusLabel } from "@/lib/verification";

/**
 * Vocabulário dos selos.
 *
 * O ponto do módulo é o **nome** do selo: "CNPJ conferido" e "Domínio
 * verificado" dizem o que foi conferido. Um rótulo genérico ("verificado")
 * faria o selo significar "depende", que é pior do que não ter selo — ver
 * `docs/verificacao-de-membros.md`.
 *
 * A normalização também não é cosmética: é ela que compara a prova gravada com
 * o CNPJ atual do estúdio e derruba o selo sozinho quando o número muda.
 */

describe("lib/verification.js — normalizeCnpj()", () => {
  test("remove a máscara", () => {
    expect(normalizeCnpj("11.222.333/0001-81")).toBe("11222333000181");
  });

  test("mantém letras do CNPJ alfanumérico", () => {
    // Desde julho/2026 a Receita aceita letras nos 12 primeiros caracteres.
    // Tratar letra como máscara apagaria metade do número.
    expect(normalizeCnpj("12.ABC.345/01DE-35")).toBe("12ABC34501DE35");
  });

  test("normaliza para maiúsculo", () => {
    expect(normalizeCnpj("12.abc.345/01de-35")).toBe("12ABC34501DE35");
  });

  test("valor vazio ou nulo vira string vazia", () => {
    expect(normalizeCnpj(null)).toBe("");
    expect(normalizeCnpj(undefined)).toBe("");
    expect(normalizeCnpj("")).toBe("");
  });
});

describe("lib/verification.js — formatCnpj()", () => {
  test("aplica a máscara em 14 caracteres", () => {
    expect(formatCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });

  test("mascara CNPJ alfanumérico", () => {
    expect(formatCnpj("12abc34501de35")).toBe("12.ABC.345/01DE-35");
  });

  test("valor com tamanho inesperado volta como veio", () => {
    // Máscara torta pareceria um CNPJ válido na tela da fila.
    expect(formatCnpj("123")).toBe("123");
    expect(formatCnpj("")).toBe("");
  });
});

describe("lib/verification.js — rótulos", () => {
  test("o selo de CNPJ é nomeado pelo que foi conferido", () => {
    expect(verificationKindLabel("cnpj")).toBe("CNPJ conferido");
    expect(verificationKindLabel("cnpj")).not.toBe("Verificado");
  });

  test("o selo de domínio tem nome próprio", () => {
    expect(verificationKindLabel("site_domain")).toBe("Domínio verificado");
  });

  test("tipo desconhecido não tem rótulo", () => {
    expect(verificationKindLabel("kyc")).toBeUndefined();
  });

  test("estado desconhecido cai no próprio enum", () => {
    expect(verificationStatusLabel("pending")).toBe("Aguardando conferência");
    expect(verificationStatusLabel("novo_estado")).toBe("novo_estado");
  });
});
