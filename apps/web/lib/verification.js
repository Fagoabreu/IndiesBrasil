/**
 * Vocabulário e normalização dos selos de verificação.
 *
 * Os rótulos vivem aqui, e não espalhados nas telas, porque o nome do selo é a
 * decisão de produto mais importante do recurso: **"CNPJ conferido"** diz o que
 * foi conferido e **"Domínio verificado"** diz o que foi verificado. Um selo
 * genérico ("verificado") significaria "depende" — o pior resultado possível,
 * porque o leitor não sabe o que a plataforma conferiu. Ver
 * `docs/verificacao-de-membros.md`.
 */

/** Nomes dos selos, exatamente como aparecem na tela. */
export const VERIFICATION_KIND_LABELS = {
  cnpj: "CNPJ conferido",
  site_domain: "Domínio verificado",
};

/** Estado do pedido em linguagem de tela (não o enum do banco). */
export const VERIFICATION_STATUS_LABELS = {
  pending: "Aguardando conferência",
  approved: "Conferido",
  rejected: "Não conferido",
  expired: "Expirado",
};

export const VERIFICATION_KINDS = Object.keys(VERIFICATION_KIND_LABELS);
export const VERIFICATION_STATUSES = Object.keys(VERIFICATION_STATUS_LABELS);

/**
 * Forma canônica do CNPJ para comparação: sem máscara, maiúsculo.
 *
 * O CNPJ alfanumérico (em vigor desde julho/2026) usa letras, então a
 * normalização **não** pode descartar não-dígitos como se fossem máscara: só
 * pontos, barra, hífen e espaços saem. Maiúsculo porque `lib/cnpj.js` compara
 * assim — `12.abc.345/01de-35` e `12ABC34501DE35` são o mesmo número.
 *
 * A comparação entre a prova gravada (`evidence`) e o CNPJ atual do estúdio
 * usa esta mesma função dos dois lados; se o estúdio trocar o CNPJ depois de
 * aprovado, o selo deixa de valer sozinho.
 */
export function normalizeCnpj(value) {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Rótulo do selo; `undefined` para tipo desconhecido. */
export function verificationKindLabel(kind) {
  return VERIFICATION_KIND_LABELS[kind];
}

/**
 * CNPJ com máscara para leitura humana.
 *
 * A máscara é só de exibição — quem compara é `normalizeCnpj`. Valor com
 * tamanho diferente de 14 volta como veio, em vez de virar uma máscara
 * torta que pareceria um CNPJ válido.
 */
export function formatCnpj(value) {
  const chars = normalizeCnpj(value);

  if (chars.length !== 14) return String(value ?? "");

  return `${chars.slice(0, 2)}.${chars.slice(2, 5)}.${chars.slice(5, 8)}/${chars.slice(8, 12)}-${chars.slice(12)}`;
}

/** Rótulo do estado; cai no próprio enum se vier um valor novo do banco. */
export function verificationStatusLabel(status) {
  return VERIFICATION_STATUS_LABELS[status] || status;
}

/* =========================================================
 * Domínio verificado
 * ========================================================= */

/**
 * Hostname canônico do site declarado pelo estúdio.
 *
 * O estúdio digita o site como quiser (`estudio.com.br`, `https://www.estudio.com.br/sobre`,
 * `HTTPS://Estudio.com.br:443`), e o desafio só pode ser publicado num nome
 * exato. A normalização resolve isso tirando o que não faz parte do domínio:
 * esquema, usuário/senha, caminho, query, fragmento, porta e o ponto final de
 * FQDN.
 *
 * **`www.` sai de propósito.** O registro `TXT` costuma ser criado na zona do
 * domínio (o apex), e não no host `www`, que muitas vezes é só um `CNAME` para
 * o provedor de hospedagem — e `CNAME` não convive com `TXT`. Quem declara
 * `www.estudio.com.br` prova o controle de `estudio.com.br`; o contrário
 * (provar `www.`) obrigaria a maioria dos estúdios a mexer onde não consegue.
 *
 * A comparação entre a prova gravada (`evidence`) e o site atual do estúdio usa
 * esta mesma função; trocar o site depois de verificado derruba o selo sozinho.
 */
export function normalizeDomain(value) {
  let raw = String(value ?? "")
    .trim()
    .toLowerCase();

  if (!raw) return "";

  raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // esquema
  raw = raw.replace(/^[^@/]*@/, ""); // usuário/senha
  raw = raw.split("/")[0]; // caminho
  raw = raw.split("?")[0]; // query
  raw = raw.split("#")[0]; // fragmento
  raw = raw.replace(/:\d+$/, ""); // porta
  raw = raw.replace(/\.$/, ""); // ponto final de FQDN
  raw = raw.replace(/^www\./, ""); // host www

  return raw;
}

/**
 * Um domínio que dá para conferir por `TXT`.
 *
 * Recusa IP, `localhost`, nome de um rótulo só e sufixos locais (`.local`,
 * `.localhost`, `.internal`): nenhum deles tem zona DNS pública onde o estúdio
 * publique prova — e `localhost` no campo de site é quase sempre engano de
 * digitação que viraria um pedido impossível de atender.
 */
export function isVerifiableDomain(domain) {
  if (typeof domain !== "string" || !domain) return false;
  if (domain === "localhost" || domain.endsWith(".localhost")) return false;
  if (domain.endsWith(".local") || domain.endsWith(".internal")) return false;

  // Rótulos de 1 a 63 caracteres, TLD alfabético de 2+, sem hífen nas pontas.
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain);
}

/** Nome do registro `TXT` que o estúdio publica: `_jogosocial.<domínio>`. */
export function domainChallengeName(domain) {
  return `_jogosocial.${domain}`;
}

/**
 * Valor do registro `TXT`.
 *
 * O prefixo existe para o registro se explicar sozinho no painel de DNS do
 * estúdio meses depois — um hexadecimal solto na zona vira lixo que ninguém
 * sabe se pode apagar.
 */
export function domainChallengeValue(token) {
  return `jogasocial-verification=${token}`;
}

/**
 * O token publicado está entre os registros `TXT` lidos?
 *
 * `resolveTxt` devolve um array de **pedaços** por registro (um `TXT` longo é
 * dividido, e cada pedaço tem até 255 bytes): os pedaços precisam ser unidos
 * antes de comparar. A comparação é de igualdade, não de substring, para um
 * registro maior (`...=<token>-outra-coisa`) não passar como prova.
 */
export function tokenInTxtRecords(records, token) {
  const expected = domainChallengeValue(token).toLowerCase();

  if (!token || !Array.isArray(records)) return false;

  return records.some((entry) => {
    const value = (Array.isArray(entry) ? entry.join("") : String(entry ?? "")).trim().toLowerCase();
    return value === expected;
  });
}
