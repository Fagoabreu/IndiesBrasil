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
