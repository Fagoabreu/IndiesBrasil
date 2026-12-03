import {
  domainChallengeName,
  domainChallengeValue,
  formatCnpj,
  isVerifiableDomain,
  normalizeCnpj,
  normalizeDomain,
  tokenInTxtRecords,
  verificationKindLabel,
  verificationStatusLabel,
} from "@/lib/verification";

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

describe("lib/verification.js — normalizeDomain()", () => {
  test("tira esquema, caminho, query e fragmento", () => {
    expect(normalizeDomain("https://estudio.com.br/sobre?utm=1#time")).toBe("estudio.com.br");
  });

  test("tira a porta", () => {
    expect(normalizeDomain("http://estudio.com.br:3000")).toBe("estudio.com.br");
  });

  test("tira o host www", () => {
    // O TXT mora no apex: `www` costuma ser CNAME, e CNAME não convive com TXT.
    expect(normalizeDomain("https://www.estudio.com.br")).toBe("estudio.com.br");
  });

  test("normaliza para minúsculo e tira ponto final de FQDN", () => {
    expect(normalizeDomain("HTTPS://Estudio.COM.BR.")).toBe("estudio.com.br");
  });

  test("aceita o domínio puro", () => {
    expect(normalizeDomain("estudio.com.br")).toBe("estudio.com.br");
  });

  test("valor vazio ou nulo vira string vazia", () => {
    expect(normalizeDomain(null)).toBe("");
    expect(normalizeDomain(undefined)).toBe("");
    expect(normalizeDomain("   ")).toBe("");
  });
});

describe("lib/verification.js — isVerifiableDomain()", () => {
  test("aceita domínio com TLD", () => {
    expect(isVerifiableDomain("estudio.com.br")).toBe(true);
    expect(isVerifiableDomain("sub.estudio.dev")).toBe(true);
  });

  test("recusa IP", () => {
    expect(isVerifiableDomain("192.168.0.1")).toBe(false);
    expect(isVerifiableDomain("1.2.3.4")).toBe(false);
  });

  test("recusa nome de um rótulo só e hosts locais", () => {
    expect(isVerifiableDomain("estudio")).toBe(false);
    expect(isVerifiableDomain("localhost")).toBe(false);
    expect(isVerifiableDomain("estudio.local")).toBe(false);
    expect(isVerifiableDomain("estudio.internal")).toBe(false);
  });

  test("recusa rótulo que começa ou termina com hífen", () => {
    expect(isVerifiableDomain("-estudio.com.br")).toBe(false);
    expect(isVerifiableDomain("estudio-.com.br")).toBe(false);
  });

  test("recusa TLD numérico", () => {
    expect(isVerifiableDomain("estudio.123")).toBe(false);
  });
});

describe("lib/verification.js — desafio TXT", () => {
  test("o nome do registro fica sob `_jogosocial`", () => {
    expect(domainChallengeName("estudio.com.br")).toBe("_jogosocial.estudio.com.br");
  });

  test("o valor leva o prefixo que se explica sozinho no painel de DNS", () => {
    expect(domainChallengeValue("abc123")).toBe("jogasocial-verification=abc123");
  });

  test("encontra o token publicado", () => {
    expect(tokenInTxtRecords([["jogasocial-verification=abc123"]], "abc123")).toBe(true);
  });

  test("une os pedaços de um TXT longo antes de comparar", () => {
    // `resolveTxt` devolve um array de pedaços por registro.
    expect(tokenInTxtRecords([["jogasocial-verifi", "cation=abc123"]], "abc123")).toBe(true);
  });

  test("ignora maiúsculas e espaços nas pontas", () => {
    expect(tokenInTxtRecords([["  JOGASOCIAL-VERIFICATION=ABC123  "]], "abc123")).toBe(true);
  });

  test("token diferente não passa", () => {
    expect(tokenInTxtRecords([["jogasocial-verification=outro"]], "abc123")).toBe(false);
  });

  test("substring não passa: a comparação é de igualdade", () => {
    expect(tokenInTxtRecords([["jogasocial-verification=abc123-extra"]], "abc123")).toBe(false);
  });

  test("lista vazia, valor inválido ou token ausente não passam", () => {
    expect(tokenInTxtRecords([], "abc123")).toBe(false);
    expect(tokenInTxtRecords(null, "abc123")).toBe(false);
    expect(tokenInTxtRecords([["jogasocial-verification=abc123"]], "")).toBe(false);
  });
});
