/**
 * Model: selos de verificação.
 *
 * Um selo é uma **prova datada com autor**, não um booleano. A linha nasce
 * `pending` (pedido do estúdio), o administrador confere contra a base pública
 * da Receita e decide, e o selo exibido é sempre derivado desta tabela.
 *
 * ## Por que `cnpj` e não "empresa verificada"
 *
 * O que a conferência prova é que o **número existe e está ativo na base
 * pública** — não que o estúdio seja o titular dele. Comparar titularidade
 * exigiria o nome civil do responsável cruzado com a Receita, e o cadastro não
 * pede razão social. Por isso o selo se chama "CNPJ conferido": nomear o selo
 * pelo que foi conferido é o que o mantém honesto quando alguém o questiona.
 *
 * ## Revogação e mudança de CNPJ
 *
 * - Revogar (`revoke`) marca a linha como `rejected` com motivo — o histórico
 *   de quem concedeu e quem revogou fica preservado.
 * - Trocar o CNPJ do estúdio **invalida o selo sozinho**: a leitura ativa
 *   compara `evidence` (o CNPJ que foi conferido) com o CNPJ atual do estúdio.
 *   A linha continua `approved` de propósito — é ela que registra o que foi
 *   aprovado e quando.
 * - `expires_at` (12 meses no CNPJ) força a reconferência periódica. Sem prazo,
 *   um CNPJ que muda de dono continuaria "conferido" para sempre.
 *
 * ## Domínio verificado (segundo selo, mesma tabela)
 *
 * `kind = 'site_domain'` responde outra pergunta: **quem controla o site que o
 * estúdio declarou**. A prova é um registro `TXT` em `_jogosocial.<domínio>`
 * com um token que só quem administra a zona DNS consegue publicar — nenhum
 * documento, nenhum dado pessoal.
 *
 * - `evidence` guarda o **domínio conferido** (normalizado por
 *   `normalizeDomain`), e `token` guarda o desafio publicado. Trocar o site do
 *   estúdio derruba o selo pela mesma comparação derivada do CNPJ.
 * - A conferência é **automática**: `checkDomain` lê o DNS e, se o token
 *   estiver lá, aprova sozinho (`reviewed_by` nulo, nota explicando o achado).
 *   Não há fila para o admin — mas a revogação continua existindo, porque
 *   domínio expira, muda de dono e é vendido.
 * - `expires_at` de **6 meses** (metade do CNPJ): domínio troca de mão com muito
 *   mais frequência que CNPJ — expiração não paga, transferência, drop.
 */

import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";

import database from "infra/database.js";
import { NotFoundError, ValidationError } from "infra/errors.js";
import { isValidCnpj } from "lib/cnpj";
import {
  domainChallengeName,
  domainChallengeValue,
  isVerifiableDomain,
  normalizeCnpj,
  normalizeDomain,
  tokenInTxtRecords,
  VERIFICATION_STATUSES,
} from "lib/verification";
import notification from "./notification";
import organization from "./organization";

/** Cópia do CNPJ conferido vale por um ano; depois o admin reconfere. */
const CNPJ_SEAL_TTL = "12 months";

/** Domínio muda de dono mais rápido que CNPJ: prazo menor, mesma lógica. */
const DOMAIN_SEAL_TTL = "6 months";

/** Prazo de cada selo na aprovação (admin ou automática). */
const SEAL_TTL_BY_KIND = {
  cnpj: CNPJ_SEAL_TTL,
  site_domain: DOMAIN_SEAL_TTL,
};

/**
 * Teto da consulta de DNS.
 *
 * Sem teto explícito, um resolvedor lento segura a requisição do estúdio por
 * dezenas de segundos (o padrão do Node é 5 s × 2 tentativas). Quatro segundos
 * cabem no tempo de resposta aceitável e ainda cobrem um DNS saudável.
 */
const TXT_LOOKUP_TIMEOUT_MS = 4_000;

const FIELDS = `
  v.id, v.target_type, v.target_id, v.kind, v.status, v.evidence,
  v.requested_by, v.requested_at, v.review_note, v.reviewed_by, v.reviewed_at,
  v.expires_at,
  COALESCE(o.name, u.username) AS target_name,
  o.slug AS org_slug,
  requester.username AS requested_by_username,
  reviewer.username  AS reviewed_by_username`;

/**
 * Alvo do selo por tipo.
 *
 * `LEFT JOIN` + filtro de alvo existente porque a tabela é polimórfica e não
 * tem FK: sem o filtro, uma linha cujo estúdio foi excluído apareceria na fila
 * com nome vazio e o admin não teria o que conferir.
 */
const JOINS = `
  FROM verifications v
  LEFT JOIN organizations o ON v.target_type = 'organization' AND o.id = v.target_id
  LEFT JOIN users         u ON v.target_type = 'user'         AND u.id = v.target_id
  LEFT JOIN users requester ON requester.id = v.requested_by
  LEFT JOIN users reviewer  ON reviewer.id  = v.reviewed_by
  WHERE (o.id IS NOT NULL OR u.id IS NOT NULL)`;

/**
 * Fila do administrador.
 *
 * `status` desconhecido responde 400 em vez de cair no `pending`: `?status=ok`
 * devolveria lista vazia e pareceria "não há nada para revisar".
 */
async function findAll({ status = "pending" } = {}) {
  if (!VERIFICATION_STATUSES.includes(status)) {
    throw new ValidationError({
      message: `Status inválido: "${status}".`,
      action: `Use um destes: ${VERIFICATION_STATUSES.join(", ")}.`,
    });
  }

  const result = await database.query({
    text: `
      SELECT ${FIELDS}
      ${JOINS}
        AND v.status = $1
      ORDER BY v.requested_at ASC
    `,
    values: [status],
  });

  return result.rows;
}

async function findById(id) {
  const result = await database.query({
    text: `SELECT ${FIELDS} ${JOINS} AND v.id = $1`,
    values: [id],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({ message: "Verificação não encontrada." });
  }

  return result.rows[0];
}

/**
 * Verificação de um estúdio, com o estado **derivado** do selo.
 *
 * `is_active` é calculado aqui, não gravado: um booleano em coluna divergiria da
 * tabela na primeira revogação feita só num dos lados.
 *
 * A comparação com o dado **atual** do estúdio roda em JS (e não em SQL, como
 * antes) porque a normalização de domínio tem regras demais para virar
 * `regexp_replace` legível — e porque a mesma função `normalizeDomain` precisa
 * valer no pedido, na conferência e na leitura. Uma expressão SQL própria
 * divergiria na primeira mudança de regra.
 *
 * Para CNPJ, `is_active` exige que a prova ainda seja o CNPJ atual do estúdio.
 * Para domínio, que a prova ainda seja o site atual — é o que faz o selo cair
 * sozinho quando o estúdio troca o número ou o site.
 */
async function findForOrg(orgId, kind = "cnpj") {
  const result = await database.query({
    text: `
      SELECT v.*, o.cnpj AS org_cnpj, o.website AS org_website
      FROM verifications v
      INNER JOIN organizations o ON o.id = v.target_id
      WHERE v.target_type = 'organization' AND v.target_id = $1 AND v.kind = $2
    `,
    values: [orgId, kind],
  });

  const row = result.rows[0];

  if (!row) return null;

  const { org_cnpj: orgCnpj, org_website: orgWebsite, ...verification } = row;

  return present({
    ...verification,
    is_active: isSealActive({ ...verification, cnpj: orgCnpj, website: orgWebsite }),
  });
}

/**
 * Selo valendo agora? Três condições, todas na leitura.
 *
 * `evidence` igual ao dado atual é a parte que mais importa: é ela que impede
 * um selo de sobreviver à troca do CNPJ ou do site. Um selo sem prova
 * correspondente não é selo.
 */
function isSealActive({ kind, status, evidence, expires_at: expiresAt, cnpj, website }) {
  if (status !== "approved") return false;

  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return false;

  const current = kind === "site_domain" ? normalizeDomain(website) : normalizeCnpj(cnpj);

  return Boolean(current) && current === evidence;
}

/**
 * Acrescenta o desafio à leitura do selo de domínio.
 *
 * O desafio não é coluna: é derivado de `evidence` + `token`. Devolvê-lo junto
 * evita que cada tela monte `_jogosocial.<domínio>` por conta própria — e é a
 * tela que o estúdio copia para o painel de DNS.
 */
function present(verification) {
  if (verification.kind !== "site_domain" || !verification.token) return verification;

  return {
    ...verification,
    challenge: {
      name: domainChallengeName(verification.evidence),
      value: domainChallengeValue(verification.token),
    },
  };
}

/**
 * Pedido de selo de CNPJ, feito por quem administra o estúdio.
 *
 * Critério (o mesmo da elegibilidade de loja, que já existia): CNPJ válido,
 * endereço completo e ao menos um contato. Reusar a elegibilidade evita uma
 * segunda definição de "estúdio levado a sério" que divergiria da primeira.
 *
 * A prova gravada é o CNPJ **do momento do pedido**. Se o estúdio mudar o
 * número antes da conferência, aprovar é recusado (ver `review`) — o admin
 * estaria conferindo um número que não é mais o do estúdio.
 */
async function requestCnpj(studio, userId) {
  const evidence = normalizeCnpj(studio.cnpj);

  if (!evidence) {
    throw new ValidationError({
      message: "O estúdio não tem CNPJ cadastrado.",
      action: "Preencha o CNPJ nas configurações do estúdio e solicite a conferência de novo.",
    });
  }

  if (!isValidCnpj(evidence)) {
    throw new ValidationError({
      message: "O CNPJ cadastrado não é válido.",
      action: "Corrija os dígitos verificadores nas configurações do estúdio antes de solicitar a conferência.",
    });
  }

  const gaps = await organization.findStoreEligibilityGaps(studio);

  if (gaps.length > 0) {
    throw new ValidationError({
      message: `Para o selo falta: ${gaps.join(", ")}.`,
      action: "Complete os dados nas configurações do estúdio e solicite de novo.",
    });
  }

  const existing = await findForOrg(studio.id, "cnpj");

  if (existing?.status === "approved" && existing.is_active) {
    throw new ValidationError({
      message: "Este CNPJ já está conferido.",
      action: "O selo é reconferido periodicamente; se o CNPJ mudou de dono, fale com a administração.",
    });
  }

  // Pedido repetido com o mesmo CNPJ é idempotente: quem clica duas vezes (ou
  // recarrega a página) não cria um segundo pedido nem reinicia a fila.
  if (existing?.status === "pending" && existing.evidence === evidence) {
    return existing;
  }

  // `ON CONFLICT` porque o índice único é (alvo, tipo): reaproveitar a linha é
  // o desenho — recusa anterior não pode virar uma segunda linha silenciosa.
  await database.query({
    text: `
      INSERT INTO verifications (target_type, target_id, kind, status, evidence, requested_by)
      VALUES ('organization', $1, 'cnpj', 'pending', $2, $3)
      ON CONFLICT (target_type, target_id, kind) DO UPDATE SET
        status       = 'pending',
        evidence     = EXCLUDED.evidence,
        requested_by = EXCLUDED.requested_by,
        requested_at = now(),
        review_note  = NULL,
        reviewed_by  = NULL,
        reviewed_at  = NULL,
        expires_at   = NULL
    `,
    values: [studio.id, evidence, userId],
  });

  return findForOrg(studio.id, "cnpj");
}

/**
 * Pedido do selo de domínio: gera o desafio `TXT` para o site declarado.
 *
 * O critério aqui é outro de propósito. O selo de CNPJ exige elegibilidade de
 * loja (CNPJ, endereço, contato) porque responde "existe empresa"; o de domínio
 * responde "controla este endereço" e a prova é o próprio DNS. Exigir endereço
 * de um estúdio que só tem site seria inventar uma barreira que nada tem a ver
 * com o que o selo atesta.
 *
 * O pedido **não confere o DNS** — só publica o desafio. A conferência é um
 * passo separado (`checkDomain`) porque a propagação do TXT pode levar minutos:
 * quem pede o desafio hoje confere amanhã sem ter que gerar outro token.
 */
async function requestDomain(studio, userId) {
  const domain = normalizeDomain(studio.website);

  if (!domain) {
    throw new ValidationError({
      message: "O estúdio não tem site cadastrado.",
      action: "Preencha o site do estúdio nas configurações e solicite o desafio de novo.",
    });
  }

  if (!isVerifiableDomain(domain)) {
    throw new ValidationError({
      message: `"${domain}" não é um domínio verificável.`,
      action: "Use o endereço do site, como estudio.com.br — sem caminho, porta nem endereço de IP.",
    });
  }

  const existing = await findForOrg(studio.id, "site_domain");

  if (existing?.status === "approved" && existing.is_active) {
    throw new ValidationError({
      message: "Este domínio já está verificado.",
      action: "O selo é reconferido periodicamente; se o domínio mudou de dono, fale com a administração.",
    });
  }

  // Desafio pendente do mesmo domínio devolve o mesmo token: o registro que o
  // estúdio já publicou (ou está publicando) continua valendo. Gerar outro a
  // cada clique transformaria dois cliques numa tarde perdida de DNS.
  if (existing?.status === "pending" && existing.evidence === domain && existing.token) {
    return existing;
  }

  const token = randomBytes(16).toString("hex");

  // `ON CONFLICT` porque o índice único é (alvo, tipo): trocar o site depois de
  // uma recusa reaproveita a linha em vez de criar uma segunda silenciosa.
  await database.query({
    text: `
      INSERT INTO verifications (target_type, target_id, kind, status, evidence, token, requested_by)
      VALUES ('organization', $1, 'site_domain', 'pending', $2, $3, $4)
      ON CONFLICT (target_type, target_id, kind) DO UPDATE SET
        status       = 'pending',
        evidence     = EXCLUDED.evidence,
        token        = EXCLUDED.token,
        requested_by = EXCLUDED.requested_by,
        requested_at = now(),
        review_note  = NULL,
        reviewed_by  = NULL,
        reviewed_at  = NULL,
        expires_at   = NULL
    `,
    values: [studio.id, domain, token, userId],
  });

  return findForOrg(studio.id, "site_domain");
}

/**
 * Confere o desafio no DNS e, se estiver publicado, concede o selo sozinho.
 *
 * `resolveTxt` é injetável porque é a **única** parte deste caminho que depende
 * de rede: os testes exercitam a concessão inteira (gravação, prazo,
 * notificação) com uma resposta fixa, sem depender de DNS de verdade — e o
 * caminho HTTP cobre a falha real ("registro não publicado").
 *
 * Qualquer erro de DNS (nome inexistente, domínio sem `TXT`, timeout) cai no
 * mesmo lugar: "não encontramos o registro". Distinguir `ENOTFOUND` de
 * `ENODATA` na tela do estúdio não muda o que ele precisa fazer — publicar o
 * registro.
 */
async function checkDomain(studio, userId, { resolveTxt = defaultResolveTxt } = {}) {
  const current = await findForOrg(studio.id, "site_domain");

  if (!current) {
    throw new ValidationError({
      message: "Este estúdio não tem desafio de domínio em aberto.",
      action: "Solicite o desafio antes de conferir.",
    });
  }

  // Já verificado e ainda válido: conferir de novo é só devolver o selo. Sem
  // isto, um clique repetido no botão viraria erro para quem já tem o selo.
  if (current.status === "approved" && current.is_active) return current;

  const domain = normalizeDomain(studio.website);

  if (current.evidence !== domain) {
    throw new ValidationError({
      message: "O site do estúdio mudou depois do desafio.",
      action: "Solicite um desafio novo para o domínio atual.",
    });
  }

  if (!current.token) {
    throw new ValidationError({
      message: "Este pedido não tem desafio de domínio.",
      action: "Solicite o desafio de novo.",
    });
  }

  const name = domainChallengeName(domain);
  const records = await readTxtRecords(resolveTxt, name);

  if (!tokenInTxtRecords(records, current.token)) {
    throw new ValidationError({
      message: `Não encontramos o registro TXT em ${name}.`,
      action: `Publique um TXT em ${name} com o valor ${domainChallengeValue(current.token)} e confira de novo. A propagação do DNS pode levar alguns minutos.`,
    });
  }

  await markReviewed(current.id, {
    status: "approved",
    // `reviewed_by` fica nulo porque não houve decisão humana — e a nota diz
    // como a prova foi obtida, que é o que a moderação precisa saber depois.
    note: `Registro TXT encontrado em ${name} (conferência automática).`,
    reviewerId: null,
    expiresAt: DOMAIN_SEAL_TTL,
  });

  await notifyStudio(studio, studio.id, userId);

  return findForOrg(studio.id, "site_domain");
}

/** Leitura do `TXT`, com qualquer falha de DNS tratada como "não publicado". */
async function readTxtRecords(resolveTxt, name) {
  try {
    const records = await resolveTxt(name);
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

/**
 * Resolvedor padrão.
 *
 * `Resolver` (e não `dns.resolveTxt` do módulo) porque o construtor aceita
 * limite de tempo e tentativas: um DNS lento não pode segurar a requisição.
 *
 * A consulta é ao registro do domínio do estúdio, não ao endereço do site —
 * `TXT` não é requisição HTTP, então não há o risco de SSRF que `safeFetch`
 * cobre e que valeria para a alternativa de "buscar uma meta tag na página".
 */
async function defaultResolveTxt(name) {
  const resolver = new Resolver({ timeout: TXT_LOOKUP_TIMEOUT_MS, tries: 1 });
  return resolver.resolveTxt(name);
}

/**
 * Decisão do administrador sobre um pedido pendente.
 *
 * Aprovar reconfere o CNPJ atual do estúdio: se ele mudou depois do pedido, a
 * prova não corresponde mais ao número do estúdio e aprovar criaria um selo
 * sobre um CNPJ que já não é o dele. No selo de domínio a reconferência é a
 * automática (`checkDomain`); o admin também pode aprovar à mão um pedido que o
 * DNS não confirmou — é uma decisão dele, registrada com motivo.
 *
 * `note` é obrigatório nos dois sentidos. Aprovar sem motivo ("ok") deixa a
 * decisão irrevisável depois, e é justamente a pergunta que a moderação recebe
 * quando alguém contesta o selo.
 */
async function review(id, body = {}, reviewerId) {
  const verification = await findById(id);

  if (verification.status !== "pending") {
    throw new ValidationError({
      message: "Esta verificação já foi decidida.",
      action: "Use a revogação para desfazer um selo concedido.",
    });
  }

  const status = body.status;

  if (status !== "approved" && status !== "rejected") {
    throw new ValidationError({
      message: 'Informe `status: "approved"` ou `status: "rejected"`.',
    });
  }

  const note = requireNote(body.note);
  const studio = await organization.findById(verification.target_id);

  if (status === "approved" && verification.kind === "cnpj" && normalizeCnpj(studio.cnpj) !== verification.evidence) {
    throw new ValidationError({
      message: "O CNPJ do estúdio mudou depois do pedido.",
      action: "Recuse este pedido e peça para o estúdio solicitar a conferência de novo.",
    });
  }

  const updated = await markReviewed(id, {
    status,
    note,
    reviewerId,
    expiresAt: status === "approved" ? (SEAL_TTL_BY_KIND[verification.kind] ?? CNPJ_SEAL_TTL) : null,
  });

  await notifyStudio(studio, verification.target_id, reviewerId);

  return updated;
}

/**
 * Revoga um selo concedido.
 *
 * Motivo obrigatório: revogar é uma decisão com consequência pública (o selo
 * some da ficha do estúdio e do press kit) e sem motivo registrado ninguém
 * consegue explicá-la depois.
 */
async function revoke(id, body = {}, reviewerId) {
  const verification = await findById(id);

  if (verification.status !== "approved") {
    throw new ValidationError({
      message: "Só um selo concedido pode ser revogado.",
      action: "Pedidos pendentes são decididos por aprovação ou recusa.",
    });
  }

  const note = requireNote(body.note);

  const updated = await markReviewed(id, { status: "rejected", note, reviewerId, expiresAt: null });
  const studio = await organization.findById(verification.target_id);
  await notifyStudio(studio, verification.target_id, reviewerId);

  return updated;
}

/* =========================================================
 * Escrita
 * ========================================================= */

async function markReviewed(id, { status, note, reviewerId, expiresAt }) {
  const result = await database.query({
    text: `
      UPDATE verifications
      SET status      = $2,
          review_note = $3,
          reviewed_by = $4,
          reviewed_at = now(),
          expires_at  = CASE WHEN $5::text IS NULL THEN NULL ELSE now() + $5::interval END
      WHERE id = $1
      RETURNING id
    `,
    values: [id, status, note, reviewerId, expiresAt],
  });

  if (!result.rowCount) {
    throw new NotFoundError({ message: "Verificação não encontrada." });
  }

  return findById(id);
}

/**
 * Avisa os administradores do estúdio.
 *
 * `recipient_role: "admin"` porque a decisão sobre o selo é da governança do
 * estúdio, não de todo membro. O construtor de notificação do estúdio já é o
 * canal compartilhado do feed (`org_notifications`), então não há tela nova.
 *
 * `reviewerId` nulo é a conferência automática do domínio: a notificação
 * continua saindo (o estúdio precisa saber que o selo mudou), mas sem autor
 * humano — e sem inventar um.
 */
async function notifyStudio(studio, orgId, reviewerId) {
  await notification.createOrgNotification({
    org_id: orgId,
    type: "studio_verification",
    source_user_id: reviewerId,
    resource_type: "studio",
    resource_id: orgId,
    subject_title: studio?.name ?? null,
    recipient_role: "admin",
  });
}

/* =========================================================
 * Validações
 * ========================================================= */

const MIN_NOTE_LENGTH = 3;
const MAX_NOTE_LENGTH = 500;

function requireNote(raw) {
  const note = typeof raw === "string" ? raw.trim() : "";

  if (note.length < MIN_NOTE_LENGTH) {
    throw new ValidationError({
      message: "Informe o motivo da decisão.",
      action: "A nota fica no histórico da verificação e é o que permite revisar a decisão depois.",
    });
  }

  return note.slice(0, MAX_NOTE_LENGTH);
}

const verification = {
  findAll,
  findById,
  findForOrg,
  requestCnpj,
  requestDomain,
  checkDomain,
  review,
  revoke,
};

export default verification;
