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
 */

import database from "infra/database.js";
import { NotFoundError, ValidationError } from "infra/errors.js";
import { isValidCnpj } from "lib/cnpj";
import { normalizeCnpj, VERIFICATION_STATUSES } from "lib/verification";
import notification from "./notification";
import organization from "./organization";

/** Cópia do CNPJ conferido vale por um ano; depois o admin reconfere. */
const CNPJ_SEAL_TTL = "12 months";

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
 * Para CNPJ, `is_active` exige que a prova ainda seja o CNPJ atual do estúdio —
 * é o que faz o selo cair sozinho quando o estúdio troca o número.
 */
async function findForOrg(orgId, kind = "cnpj") {
  const result = await database.query({
    text: `
      SELECT
        v.*,
        (
          v.status = 'approved'
          AND (v.expires_at IS NULL OR v.expires_at > now())
          AND (
            v.kind <> 'cnpj'
            OR v.evidence = regexp_replace(upper(COALESCE(o.cnpj, '')), '[^A-Z0-9]', '', 'g')
          )
        ) AS is_active
      FROM verifications v
      INNER JOIN organizations o ON o.id = v.target_id
      WHERE v.target_type = 'organization' AND v.target_id = $1 AND v.kind = $2
    `,
    values: [orgId, kind],
  });

  return result.rows[0] ?? null;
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
 * Decisão do administrador sobre um pedido pendente.
 *
 * Aprovar reconfere o CNPJ atual do estúdio: se ele mudou depois do pedido, a
 * prova não corresponde mais ao número do estúdio e aprovar criaria um selo
 * sobre um CNPJ que já não é o dele.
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
    expiresAt: status === "approved" ? CNPJ_SEAL_TTL : null,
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
  review,
  revoke,
};

export default verification;
