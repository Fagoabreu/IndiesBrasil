import database from "infra/database";
import { NotFoundError, ValidationError, ForbiddenError } from "infra/errors.js";
import { generateUniqueSlug } from "lib/slug";
import { isValidCnpj } from "lib/cnpj";
import { serializeContact } from "lib/contactTypes";
import { MAX_PRICE_NOTE_LENGTH, MAX_SERVICE_SUMMARY_LENGTH, MAX_STUDIO_SERVICES } from "lib/serviceGroups";
import { normalizePrice } from "lib/price";
import contactResolver from "./contact";
import { actorRole, canGrantRole, canRemoveMember, canRevokeRole } from "lib/studioPermissions";
import moderation from "./moderation.js";
import reputation from "./reputation";

/* =========================================================
 * Leitura
 * ========================================================= */

/**
 * Serviços do estúdio agregados numa coluna JSON.
 *
 * Subquery correlacionada, e não um JOIN com `GROUP BY`: o `findAll` já agrupa
 * por seis colunas e junta `org_followers`/`org_members`; um terceiro join
 * multiplicaria as linhas e inflaria `follower_count`/`member_count` — números
 * que os cards exibem.
 *
 * O `json_agg` só leva o que o card precisa (nome e grupo) para a listagem não
 * carregar resumo e preço de todo mundo.
 */
const SERVICES_AGG = `COALESCE((
  SELECT json_agg(
    json_build_object('id', s.id, 'slug', s.slug, 'name', s.name, 'group_key', s.group_key)
    ORDER BY s.group_key, s.display_order, s.name
  )
  FROM organization_services os
  JOIN services s ON s.id = os.service_id
  WHERE os.org_id = o.id
), '[]'::json) AS services`;

/**
 * Selo "CNPJ conferido" derivado da tabela `verifications`.
 *
 * Derivado, e não uma coluna em `organizations`, porque um booleano não diz
 * quem conferiu, quando nem com que base — e porque booleano e tabela divergem
 * em silêncio na primeira revogação feita só num dos dois lugares.
 *
 * A comparação com o CNPJ **atual** é o que invalida o selo sozinho quando o
 * estúdio troca o número depois de aprovado: a prova é do número antigo.
 */
const CNPJ_VERIFIED_SQL = `EXISTS (
  SELECT 1
  FROM verifications v
  WHERE v.target_type = 'organization'
    AND v.target_id   = o.id
    AND v.kind        = 'cnpj'
    AND v.status      = 'approved'
    AND (v.expires_at IS NULL OR v.expires_at > now())
    AND v.evidence    = regexp_replace(upper(COALESCE(o.cnpj, '')), '[^A-Z0-9]', '', 'g')
) AS cnpj_verified`;

/**
 * Selo "Domínio verificado", derivado da mesma tabela.
 *
 * A normalização do site é feita aqui em SQL porque a leitura pública não pode
 * carregar as linhas de `verifications` para decidir em JS. Ela reproduz
 * `normalizeDomain` (`lib/verification.js`): tira esquema, caminho, porta e o
 * `www.` — a mesma regra que gerou `evidence` no pedido. Se as duas
 * divergirem, o selo some da listagem sem sumir da ficha; por isso o teste de
 * integração confere os dois lados com o mesmo site.
 */
const DOMAIN_VERIFIED_SQL = `EXISTS (
  SELECT 1
  FROM verifications v
  WHERE v.target_type = 'organization'
    AND v.target_id   = o.id
    AND v.kind        = 'site_domain'
    AND v.status      = 'approved'
    AND (v.expires_at IS NULL OR v.expires_at > now())
    AND v.evidence    = regexp_replace(
          split_part(
            split_part(regexp_replace(lower(COALESCE(o.website, '')), '^[a-z][a-z0-9+.-]*://', ''), '/', 1),
            ':', 1
          ),
          '^www\\.', ''
        )
) AS domain_verified`;

async function findAll({ page = 1, limit = 20, search = "", service = "" } = {}) {
  const offset = (page - 1) * limit;
  const results = await database.query({
    text: `
      SELECT
        o.id, o.slug, o.name, o.pitch, o.description, o.founded_at,
        o.banner_image_id, o.banner_video_url,
        o.created_at,
        ui_logo.secure_url  AS logo_url,
        ui_ban.secure_url   AS banner_url,
        u.username          AS owner_username,
        u.avatar_image      AS owner_avatar_image,
        COUNT(DISTINCT of2.follower_id) AS follower_count,
        COUNT(DISTINCT om.member_id)    AS member_count,
        ${CNPJ_VERIFIED_SQL},
        ${DOMAIN_VERIFIED_SQL},
        ${SERVICES_AGG}
      FROM organizations o
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN uploaded_images ui_ban  ON ui_ban.id  = o.banner_image_id
      LEFT JOIN users u   ON u.id = o.owner_id
      LEFT JOIN org_followers of2 ON of2.org_id = o.id
      LEFT JOIN org_members om    ON om.org_id   = o.id AND om.status = 'active'
      WHERE (
          $3 = ''
          OR o.name ILIKE '%' || $3 || '%'
          OR o.pitch  ILIKE '%' || $3 || '%'
          /* A busca também alcança o nome do serviço: quem digita "QA" espera
             achar quem faz QA sem antes escolher o filtro de serviço. */
          OR EXISTS (
            SELECT 1
            FROM organization_services osb
            JOIN services sb ON sb.id = osb.service_id
            WHERE osb.org_id = o.id AND sb.name ILIKE '%' || $3 || '%'
          )
        )
        AND (
          $4 = ''
          OR EXISTS (
            SELECT 1
            FROM organization_services osf
            JOIN services sf ON sf.id = osf.service_id
            WHERE osf.org_id = o.id AND sf.slug = $4
          )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM moderation_actions ma
          WHERE ma.revoked_at IS NULL
            AND (ma.expires_at IS NULL OR ma.expires_at > now())
            AND ma.target_type = 'studio'
            AND ma.target_id = o.id::text
        )
      GROUP BY o.id, ui_logo.secure_url, ui_ban.secure_url, u.username, u.avatar_image
      ORDER BY o.created_at DESC
      LIMIT $1 OFFSET $2
    `,
    values: [limit, offset, search, service],
  });
  return results.rows;
}

/**
 * Lista para o sitemap: só o endereço (`slug`) e quando mudou.
 *
 * `organizations` é a única tabela de conteúdo sem `updated_at` — criação é o
 * único marco de tempo que existe. Ela é exposta com o nome `updated_at` para
 * o mapeamento do sitemap ser uniforme entre os tipos.
 *
 * O filtro de moderação é o mesmo de `findAll`: estúdio bloqueado não entra.
 */
async function findAllForSitemap() {
  const results = await database.query({
    text: `
      SELECT o.slug, o.created_at AS updated_at
      FROM organizations o
      WHERE NOT EXISTS (
        SELECT 1
        FROM moderation_actions ma
        WHERE ma.revoked_at IS NULL
          AND (ma.expires_at IS NULL OR ma.expires_at > now())
          AND ma.target_type = 'studio'
          AND ma.target_id = o.id::text
      )
      ORDER BY o.created_at DESC
    `,
  });
  return results.rows;
}

async function findBySlug(slug) {
  const results = await database.query({
    text: `
      SELECT
        o.*,
        ui_logo.secure_url  AS logo_url,
        ui_ban.secure_url   AS banner_url,
        u.username          AS owner_username,
        u.avatar_image      AS owner_avatar_image,
        a.street, a.number, a.complement, a.neighborhood,
        a.city, a.state, a.zip_code, a.country,
        COUNT(DISTINCT of2.follower_id) AS follower_count,
        ${CNPJ_VERIFIED_SQL},
        ${DOMAIN_VERIFIED_SQL}
      FROM organizations o
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN uploaded_images ui_ban  ON ui_ban.id  = o.banner_image_id
      LEFT JOIN users u    ON u.id = o.owner_id
      LEFT JOIN addresses a ON a.id = o.address_id
      LEFT JOIN org_followers of2 ON of2.org_id = o.id
      WHERE o.slug = $1
      GROUP BY o.id, ui_logo.secure_url, ui_ban.secure_url,
               u.username, u.avatar_image,
               a.street, a.number, a.complement, a.neighborhood,
               a.city, a.state, a.zip_code, a.country
    `,
    values: [slug],
  });

  if (!results.rows[0]) {
    throw new NotFoundError({ message: `Estúdio "${slug}" não encontrado.` });
  }

  const studio = results.rows[0];
  if (await moderation.isBlocked("studio", studio.id)) {
    throw new NotFoundError({ message: `Estúdio "${slug}" não encontrado.` });
  }
  return studio;
}

async function findById(id) {
  const results = await database.query({
    text: `SELECT * FROM organizations WHERE id = $1`,
    values: [id],
  });
  if (!results.rows[0]) {
    throw new NotFoundError({ message: "Estúdio não encontrado." });
  }
  return results.rows[0];
}

/**
 * O estúdio tem alguma obra publicada que o visitante consiga abrir?
 *
 * O press kit repete o catálogo do estúdio. Sem catálogo não há o que apresentar
 * — a página seria a mesma casca vazia em qualquer slug, e o Search Console lê
 * isso como soft 404 (`v-e-t-o-r-games` aparecia assim no relatório).
 *
 * O filtro de moderação é o mesmo de `findAll`/`findAllForSitemap` de cada
 * produto: obra bloqueada — ou de estúdio bloqueado — não aparece no press kit
 * (as rotas respondem 404 para ela), então não conta como catálogo. Sem esse
 * filtro, um estúdio com uma única obra bloqueada responderia 200 com a casca
 * vazia.
 */
async function hasCatalog(orgId) {
  const result = await database.query({
    text: `
      SELECT (
        EXISTS (
          SELECT 1 FROM games g
          WHERE g.owner_org_id = $1
            AND NOT EXISTS (
              SELECT 1 FROM moderation_actions ma
              WHERE ma.revoked_at IS NULL
                AND (ma.expires_at IS NULL OR ma.expires_at > now())
                AND (
                  (ma.target_type = 'game' AND ma.target_id = g.id::text)
                  OR (ma.target_type = 'studio' AND ma.target_id = g.owner_org_id::text)
                )
            )
        ) OR EXISTS (
          SELECT 1 FROM boardgames bg
          WHERE bg.owner_org_id = $1
            AND NOT EXISTS (
              SELECT 1 FROM moderation_actions ma
              WHERE ma.revoked_at IS NULL
                AND (ma.expires_at IS NULL OR ma.expires_at > now())
                AND (
                  (ma.target_type = 'boardgame' AND ma.target_id = bg.id::text)
                  OR (ma.target_type = 'studio' AND ma.target_id = bg.owner_org_id::text)
                )
            )
        ) OR EXISTS (
          SELECT 1 FROM books b
          WHERE b.owner_org_id = $1
            AND NOT EXISTS (
              SELECT 1 FROM moderation_actions ma
              WHERE ma.revoked_at IS NULL
                AND (ma.expires_at IS NULL OR ma.expires_at > now())
                AND (
                  (ma.target_type = 'book' AND ma.target_id = b.id::text)
                  OR (ma.target_type = 'studio' AND ma.target_id = b.owner_org_id::text)
                )
            )
        )
      ) AS has_catalog
    `,
    values: [orgId],
  });

  return result.rows[0].has_catalog;
}

/**
 * O que falta para o estúdio ser elegível a vender na loja.
 *
 * Critérios (dados verificados):
 *  1. CNPJ válido (dígitos verificadores);
 *  2. Endereço completo (rua, cidade, estado e CEP);
 *  3. Ao menos um contato cadastrado.
 *
 * Devolve os itens faltantes em linguagem de tela, e não um booleano: o selo de
 * CNPJ usa a mesma lista para dizer **o que** falta ("Para o selo falta:
 * endereço completo"), em vez de um "não elegível" que não orienta ninguém.
 * `isStoreEligible` é só a pergunta booleana por cima desta lista.
 *
 * @param {object} org Estúdio retornado por findBySlug/findById.
 * @returns {Promise<string[]>} rótulos do que falta; vazio quando elegível.
 */
async function findStoreEligibilityGaps(org) {
  if (!org?.id) return ["estúdio cadastrado"];

  const gaps = [];

  // 1. CNPJ válido.
  if (!org.cnpj || !isValidCnpj(org.cnpj)) gaps.push("CNPJ válido");

  // 2. Endereço completo.
  if (!org.address_id) {
    gaps.push("endereço completo (rua, cidade, estado e CEP)");
  } else {
    const addressResult = await database.query({
      text: `SELECT street, city, state, zip_code FROM addresses WHERE id = $1`,
      values: [org.address_id],
    });
    const address = addressResult.rows[0];

    if (!address || !address.street || !address.city || !address.state || !address.zip_code) {
      gaps.push("endereço completo (rua, cidade, estado e CEP)");
    }
  }

  // 3. Ao menos um contato.
  const contacts = await findContacts(org.id);
  if (contacts.length === 0) gaps.push("um contato cadastrado");

  return gaps;
}

/**
 * Verifica se um estúdio está apto a vender na loja.
 *
 * @param {object} org Estúdio retornado por findBySlug/findById.
 * @returns {Promise<boolean>}
 */
async function isStoreEligible(org) {
  return (await findStoreEligibilityGaps(org)).length === 0;
}

/* =========================================================
 * Criação
 * ========================================================= */

async function create(ownerUser, data) {
  await validateOwnerHasNoStudio(ownerUser.id);

  // Gera o UUID para o id
  const idResult = await database.query({
    text: `SELECT gen_random_uuid() AS id`,
  });
  const newId = idResult.rows[0].id;
  const slug = await generateUniqueSlug(data.name, "organizations", "slug", null, 60);

  const result = await database.query({
    text: `
      INSERT INTO organizations (id, owner_id, name, slug, description, history, pitch, cnpj, founded_at, website, features)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING *
    `,
    values: [
      newId,
      ownerUser.id,
      data.name,
      slug,
      data.description || null,
      data.history || null,
      data.pitch || null,
      data.cnpj || null,
      data.founded_at || new Date().toISOString(),
      data.website || null,
      data.features || null,
    ],
  });

  const org = result.rows[0];

  // Cria o endereço se fornecido
  if (data.address) {
    const addr = await createAddress(data.address);
    await database.query({
      text: `UPDATE organizations SET address_id = $1 WHERE id = $2`,
      values: [addr.id, org.id],
    });
    org.address_id = addr.id;
  }

  // Insere o criador como membro ativo
  await database.query({
    text: `INSERT INTO org_members (org_id, member_id, status) VALUES ($1, $2, 'active')`,
    values: [org.id, ownerUser.id],
  });

  // Concede a role de admin ao criador
  await database.query({
    text: `INSERT INTO org_roles (org_id, member_id, role, granted_by) VALUES ($1, $2, 'admin', $2)`,
    values: [org.id, ownerUser.id],
  });

  // Ponto de partida da trilha de auditoria: a concessão que funda o estúdio.
  await recordRoleEvent(null, { orgId: org.id, memberId: ownerUser.id, role: "admin", action: "granted", actorId: ownerUser.id });

  // Pontuação de reputação (best-effort: não bloqueia a criação do estúdio).
  try {
    await reputation.award({
      userId: ownerUser.id,
      action: "studio_created",
      referenceId: org.id,
    });
  } catch (error) {
    console.error("Falha ao pontuar criação de estúdio", error);
  }

  return org;
}

/* =========================================================
 * Atualização
 * ========================================================= */

async function update(slug, data) {
  const org = await findBySlug(slug);

  const fields = [];
  const values = [];
  let idx = 1;

  const updatable = [
    "name",
    "description",
    "history",
    "pitch",
    "cnpj",
    "founded_at",
    "banner_video_url",
    "twitch_channel",
    "youtube_channel_id",
    "website",
    "features",
  ];
  for (const key of updatable) {
    if (key in data) {
      fields.push(`${key} = $${idx++}`);
      values.push(data[key]);
    }
  }

  let effectiveSlug = slug;

  if (fields.length > 0) {
    // Se o nome mudou, regenera o slug
    if ("name" in data) {
      const newSlug = await generateUniqueSlug(data.name, "organizations", "slug", org.slug, 60);
      if (newSlug !== org.slug) {
        effectiveSlug = newSlug;
        fields.push(`slug = $${idx++}`);
        values.push(newSlug);
      }
    }

    values.push(org.id);
    await database.query({
      text: `UPDATE organizations SET ${fields.join(", ")} WHERE id = $${idx}`,
      values,
    });
  }

  // Atualiza endereço
  if (data.address) {
    if (org.address_id) {
      await updateAddress(org.address_id, data.address);
    } else {
      const addr = await createAddress(data.address);
      await database.query({
        text: `UPDATE organizations SET address_id = $1 WHERE id = $2`,
        values: [addr.id, org.id],
      });
    }
  } else if (data.address === null && org.address_id) {
    await database.query({
      text: `UPDATE organizations SET address_id = NULL WHERE id = $1`,
      values: [org.id],
    });
    await deleteAddress(org.address_id);
  }

  return findBySlug(effectiveSlug);
}

/* =========================================================
 * Imagens (logo e banner)
 * ========================================================= */

async function saveLogo(slug, imageId) {
  await database.query({
    text: `UPDATE organizations SET img = $1 WHERE slug = $2`,
    values: [imageId, slug],
  });
}

async function saveBanner(slug, imageId) {
  await database.query({
    text: `UPDATE organizations SET banner_image_id = $1 WHERE slug = $2`,
    values: [imageId, slug],
  });
}

/* =========================================================
 * Membros
 * ========================================================= */

async function findMembers(orgId) {
  // `bio` entra por causa do press kit de produto: a ficha da equipe é o
  // "quem faz o quê" que a imprensa usa para humanizar a matéria. É campo
  // público (já sai em read:user), então não muda autorização.
  const results = await database.query({
    text: `
      SELECT
        u.id, u.username, u.resumo AS display_name, u.bio, ui.secure_url AS avatar_url,
        om.joined_at, om.status,
        array_agg(DISTINCT r.role::text) FILTER (WHERE r.role IS NOT NULL) AS roles
      FROM org_members om
      JOIN users u ON u.id = om.member_id
      LEFT JOIN uploaded_images ui ON ui.id = u.avatar_image
      LEFT JOIN org_roles r ON r.org_id = om.org_id AND r.member_id = om.member_id
      WHERE om.org_id = $1 AND om.status = 'active'
      GROUP BY u.id, u.username, u.resumo, u.bio, ui.secure_url, om.joined_at, om.status
      ORDER BY om.joined_at
    `,
    values: [orgId],
  });
  return results.rows;
}

async function isMember(orgId, userId) {
  const result = await database.query({
    text: `SELECT 1 FROM org_members WHERE org_id = $1 AND member_id = $2 AND status = 'active'`,
    values: [orgId, userId],
  });
  return result.rows.length > 0;
}

/**
 * É administrador **ativo** do estúdio?
 *
 * Exige o vínculo em `org_members` com `status = 'active'`, não só a linha em
 * `org_roles`. Sem o JOIN, uma linha órfã de papel virava admin permanente: a
 * remoção de membro apagava o papel numa query separada, e se aquela query
 * falhasse o usuário saía do estúdio continuando admin — invisível, porque
 * `findMembers` filtra por `status = 'active'`. Privilégio retido em silêncio.
 */
async function isAdmin(orgId, userId) {
  const result = await database.query({
    text: `
      SELECT 1
      FROM org_roles r
      JOIN org_members m
        ON m.org_id = r.org_id
       AND m.member_id = r.member_id
       AND m.status = 'active'
      WHERE r.org_id = $1 AND r.member_id = $2 AND r.role = 'admin'
    `,
    values: [orgId, userId],
  });
  return result.rows.length > 0;
}

async function isOwner(org, userId) {
  return org.owner_id === userId;
}

/**
 * Papel efetivo de um usuário no estúdio (`owner | admin | member | null`).
 *
 * As invariantes de escrita usam isto para decidir sozinhas, sem depender de a
 * rota ter checado antes.
 */
async function resolveMemberRole(orgId, userId) {
  if (!userId) return null;

  const org = await findById(orgId);
  if (org.owner_id === userId) return "owner";

  const [admin, member] = await Promise.all([isAdmin(orgId, userId), isMember(orgId, userId)]);
  return actorRole({ isAdmin: admin, isMember: member });
}

/**
 * Registra um evento de papel (auditoria).
 *
 * `org_roles` é destrutivo — revogar apaga a linha —, então este é o único
 * lugar onde a concessão sobrevive à revogação. Aceita o cliente de uma
 * transação em curso (e aí grava dentro dela) ou usa a conexão padrão.
 */
async function recordRoleEvent(client, { orgId, memberId, role, action, actorId }) {
  const runner = client ?? database;
  await runner.query({
    text: `
      INSERT INTO org_role_events (org_id, member_id, role, action, actor_id)
      VALUES ($1, $2, $3, $4, $5)
    `,
    values: [orgId, memberId, role, action, actorId ?? null],
  });
}

async function removeMember(orgId, memberId, removedBy) {
  const [removedByRole, targetRole] = await Promise.all([resolveMemberRole(orgId, removedBy), resolveMemberRole(orgId, memberId)]);

  if (!canRemoveMember(removedByRole, targetRole, removedBy === memberId)) {
    throw new ForbiddenError({
      message: "Sem permissão para remover este membro.",
    });
  }

  // Uma transação só: `org_members` e `org_roles` precisam sair juntas. Em
  // queries separadas, uma falha no DELETE deixaria o usuário fora do estúdio
  // continuando admin (ver o comentário de `isAdmin`).
  await database.transaction(async (client) => {
    await client.query({
      text: `UPDATE org_members SET status = 'removed' WHERE org_id = $1 AND member_id = $2`,
      values: [orgId, memberId],
    });

    const revoked = await client.query({
      text: `DELETE FROM org_roles WHERE org_id = $1 AND member_id = $2 RETURNING role`,
      values: [orgId, memberId],
    });

    for (const row of revoked.rows) {
      await recordRoleEvent(client, { orgId, memberId, role: row.role, action: "revoked", actorId: removedBy });
    }
  });
}

async function setMemberRole(orgId, memberId, role, grantedBy) {
  const grantedByRole = await resolveMemberRole(orgId, grantedBy);

  if (!canGrantRole(grantedByRole, role)) {
    throw new ForbiddenError({
      message: "Apenas o responsável pelo estúdio pode conceder acesso de administrador.",
    });
  }

  await database.transaction(async (client) => {
    const inserted = await client.query({
      text: `
        INSERT INTO org_roles (org_id, member_id, role, granted_by)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (org_id, member_id, role) DO NOTHING
        RETURNING role
      `,
      values: [orgId, memberId, role, grantedBy],
    });

    // Só registra quando o papel passou a existir de fato: repetir a concessão
    // de quem já é admin não é um evento novo.
    if (inserted.rowCount > 0) {
      await recordRoleEvent(client, { orgId, memberId, role, action: "granted", actorId: grantedBy });
    }
  });
}

async function revokeMemberRole(orgId, memberId, role, revokedBy) {
  const revokedByRole = await resolveMemberRole(orgId, revokedBy);

  if (!canRevokeRole(revokedByRole, role)) {
    throw new ForbiddenError({
      message: "Apenas o responsável pelo estúdio pode revogar o acesso de administrador.",
    });
  }

  await database.transaction(async (client) => {
    const deleted = await client.query({
      text: `DELETE FROM org_roles WHERE org_id = $1 AND member_id = $2 AND role = $3 RETURNING role`,
      values: [orgId, memberId, role],
    });

    if (deleted.rowCount > 0) {
      await recordRoleEvent(client, { orgId, memberId, role, action: "revoked", actorId: revokedBy });
    }
  });
}

/* =========================================================
 * Convites
 * ========================================================= */

async function createInvitation(orgId, invitedUserId, invitedBy, { role = "member", message = null } = {}) {
  // Verifica se já é membro
  const alreadyMember = await isMember(orgId, invitedUserId);
  if (alreadyMember) {
    throw new ValidationError({
      message: "Usuário já é membro deste estúdio.",
    });
  }

  const result = await database.query({
    text: `
      INSERT INTO org_invitations (org_id, invited_user_id, invited_by, role, message)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `,
    values: [orgId, invitedUserId, invitedBy, role, message],
  });
  return result.rows[0];
}

async function findPendingInvitations(orgId) {
  const results = await database.query({
    text: `
      SELECT i.*, u.username AS invited_username, u2.username AS invited_by_username
      FROM org_invitations i
      JOIN users u  ON u.id  = i.invited_user_id
      JOIN users u2 ON u2.id = i.invited_by
      WHERE i.org_id = $1 AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `,
    values: [orgId],
  });
  return results.rows;
}

async function findInvitationById(id) {
  const result = await database.query({
    text: `SELECT * FROM org_invitations WHERE id = $1`,
    values: [id],
  });
  if (!result.rows[0]) throw new NotFoundError({ message: "Convite não encontrado." });
  return result.rows[0];
}

async function findPendingInvitationForUser(orgId, userId) {
  const result = await database.query({
    text: `
      SELECT i.*, u.username AS invited_by_username
      FROM org_invitations i
      JOIN users u ON u.id = i.invited_by
      WHERE i.org_id = $1 AND i.invited_user_id = $2 AND i.status = 'pending'
      LIMIT 1
    `,
    values: [orgId, userId],
  });
  return result.rows[0] || null;
}

async function respondToInvitation(invitationId, userId, accept) {
  const inv = await findInvitationById(invitationId);

  if (inv.invited_user_id !== userId) {
    throw new ForbiddenError({ message: "Este convite não é para você." });
  }
  if (inv.status !== "pending") {
    throw new ValidationError({ message: "Este convite já foi respondido." });
  }

  const newStatus = accept ? "accepted" : "declined";

  await database.query({
    text: `UPDATE org_invitations SET status = $1, updated_at = now() WHERE id = $2`,
    values: [newStatus, invitationId],
  });

  if (accept) {
    // Insere como membro ativo
    await database.query({
      text: `
        INSERT INTO org_members (org_id, member_id, status)
        VALUES ($1, $2, 'active')
        ON CONFLICT (org_id, member_id) DO UPDATE SET status = 'active', joined_at = now()
      `,
      values: [inv.org_id, userId],
    });
    // Atribui a role do convite
    await setMemberRole(inv.org_id, userId, inv.role, inv.invited_by);
  }

  return { ...inv, status: newStatus };
}

async function cancelInvitation(invitationId, requestingUserId, org) {
  const inv = await findInvitationById(invitationId);
  if (inv.org_id !== org.id)
    throw new ForbiddenError({
      message: "Convite não pertence a este estúdio.",
    });

  const canCancel = inv.invited_by === requestingUserId || (await isAdmin(org.id, requestingUserId)) || org.owner_id === requestingUserId;
  if (!canCancel)
    throw new ForbiddenError({
      message: "Sem permissão para cancelar este convite.",
    });

  await database.query({
    text: `UPDATE org_invitations SET status = 'cancelled', updated_at = now() WHERE id = $1`,
    values: [invitationId],
  });
}

/* =========================================================
 * Follow / Unfollow
 * ========================================================= */

async function followOrg(orgId, userId) {
  await database.query({
    text: `INSERT INTO org_followers (org_id, follower_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    values: [orgId, userId],
  });
}

async function unfollowOrg(orgId, userId) {
  await database.query({
    text: `DELETE FROM org_followers WHERE org_id = $1 AND follower_id = $2`,
    values: [orgId, userId],
  });
}

async function isFollowing(orgId, userId) {
  const result = await database.query({
    text: `SELECT 1 FROM org_followers WHERE org_id = $1 AND follower_id = $2`,
    values: [orgId, userId],
  });
  return result.rows.length > 0;
}

async function findFollowing(userId, { page = 1, limit = 20, search = "" } = {}) {
  const offset = (page - 1) * limit;
  const results = await database.query({
    text: `
      SELECT
        o.id, o.slug, o.name, o.pitch, o.description, o.founded_at,
        o.banner_image_id, o.banner_video_url,
        o.created_at,
        ui_logo.secure_url  AS logo_url,
        ui_ban.secure_url   AS banner_url,
        u.username          AS owner_username,
        COUNT(DISTINCT of2.follower_id) AS follower_count,
        COUNT(DISTINCT om.member_id)    AS member_count
      FROM org_followers f
      JOIN organizations o ON o.id = f.org_id
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN uploaded_images ui_ban  ON ui_ban.id  = o.banner_image_id
      LEFT JOIN users u   ON u.id = o.owner_id
      LEFT JOIN org_followers of2 ON of2.org_id = o.id
      LEFT JOIN org_members om    ON om.org_id   = o.id AND om.status = 'active'
      WHERE f.follower_id = $1
        AND ($4 = '' OR o.name ILIKE '%' || $4 || '%' OR o.pitch ILIKE '%' || $4 || '%')
      GROUP BY o.id, ui_logo.secure_url, ui_ban.secure_url, u.username
      ORDER BY o.created_at DESC
      LIMIT $2 OFFSET $3
    `,
    values: [userId, limit, offset, search],
  });
  return results.rows;
}

/* =========================================================
 * Transferência de responsabilidade
 * ========================================================= */

async function requestOwnershipTransfer(orgId, fromUserId, toUserId) {
  // Verifica que o destinatário é membro
  const targetIsMember = await isMember(orgId, toUserId);
  if (!targetIsMember) {
    throw new ValidationError({
      message: "O destinatário precisa ser membro do estúdio antes de receber a responsabilidade.",
    });
  }

  // Verifica que não há transferência pendente
  const existing = await database.query({
    text: `SELECT 1 FROM org_ownership_transfers WHERE org_id = $1 AND status = 'pending'`,
    values: [orgId],
  });
  if (existing.rows.length > 0) {
    throw new ValidationError({
      message: "Já existe uma transferência pendente para este estúdio.",
    });
  }

  const result = await database.query({
    text: `
      INSERT INTO org_ownership_transfers (org_id, from_user_id, to_user_id)
      VALUES ($1, $2, $3) RETURNING *
    `,
    values: [orgId, fromUserId, toUserId],
  });
  return result.rows[0];
}

async function respondToTransfer(transferId, userId, accept) {
  const result = await database.query({
    text: `SELECT * FROM org_ownership_transfers WHERE id = $1`,
    values: [transferId],
  });
  const transfer = result.rows[0];
  if (!transfer) throw new NotFoundError({ message: "Transferência não encontrada." });
  if (transfer.to_user_id !== userId)
    throw new ForbiddenError({
      message: "Esta transferência não é para você.",
    });
  if (transfer.status !== "pending")
    throw new ValidationError({
      message: "Esta transferência já foi respondida.",
    });

  const newStatus = accept ? "accepted" : "declined";
  await database.query({
    text: `UPDATE org_ownership_transfers SET status = $1, responded_at = now() WHERE id = $2`,
    values: [newStatus, transferId],
  });

  if (accept) {
    await database.query({
      text: `UPDATE organizations SET owner_id = $1 WHERE id = $2`,
      values: [userId, transfer.org_id],
    });
    // Garante que o novo dono tem role admin
    await setMemberRole(transfer.org_id, userId, "admin", userId);
  }
}

/**
 * Estúdio de que o usuário é **titular**, com os membros ativos e os papéis.
 *
 * É o que a tela de exclusão de conta precisa mostrar antes de apagar: um dos
 * dois caminhos (excluir o estúdio ou transferir) exige saber quem está no
 * estúdio. Devolve `null` quando a conta não é responsável por nenhum.
 */
async function findOwnedWithMembers(userId) {
  const result = await database.query({
    text: `SELECT id, slug, name FROM organizations WHERE owner_id = $1 LIMIT 1`,
    values: [userId],
  });

  const org = result.rows[0];
  if (!org) return null;

  const members = await findMembers(org.id);
  return { ...org, members };
}

/**
 * Executa `callback` com o cliente de uma transação já aberta — ou abre uma.
 *
 * As funções abaixo são chamadas de dois jeitos: dentro da transação do
 * `user.purgeByEmail` (onde precisam ser atômicas com o resto) e isoladas, por
 * quem só quer aquela operação. Receber o cliente em vez de abrir uma transação
 * interna é o que evita uma transação aninhada — que daria COMMIT parcial e
 * deixaria a exclusão pela metade justamente quando algo falha.
 */
function withClient(client, callback) {
  if (client) return callback(client);
  return database.transaction(callback);
}

/**
 * Transfere a titularidade **sem etapa de aceite** — caminho administrativo.
 *
 * O fluxo normal (`requestOwnershipTransfer` + `respondToTransfer`) é uma
 * negociação: quem recebe precisa aceitar. Aqui não pode haver espera, porque a
 * transferência é pré-requisito para excluir a conta do titular atual — deixar
 * uma transferência pendente bloquearia a exclusão para sempre.
 *
 * Por isso as regras de segurança ficam no próprio model e valem para qualquer
 * chamador: o novo responsável precisa ser **membro ativo** (não se transfere
 * estúdio para quem não participa), o estúdio precisa de fato pertencer a
 * `fromUserId` (evita corrida com outra transferência), e o novo dono recebe a
 * role `admin` — `owner` é derivado de `owner_id`, mas o papel é o que aparece
 * em `findMembers` e o que as checagens de escrita usam no dia a dia.
 */
async function transferOwnership(orgId, { fromUserId, toUserId, actorId, client } = {}) {
  return withClient(client, async (runner) => {
    if (!toUserId) {
      throw new ValidationError({
        message: "Escolha o novo responsável pelo estúdio.",
        action: "Informe `toUserId` com um membro ativo do estúdio.",
      });
    }

    if (toUserId === fromUserId) {
      throw new ValidationError({
        message: "O estúdio já pertence a esta conta.",
        action: "Escolha outro membro para receber a responsabilidade.",
      });
    }

    const orgResult = await runner.query({
      text: `SELECT id, slug, name, owner_id FROM organizations WHERE id = $1`,
      values: [orgId],
    });
    const org = orgResult.rows[0];

    if (!org) {
      throw new NotFoundError({ message: "Estúdio não encontrado." });
    }

    if (org.owner_id !== fromUserId) {
      throw new ValidationError({
        message: "Esta conta não é mais a responsável pelo estúdio.",
        action: "Atualize a página e confira quem é o titular atual.",
      });
    }

    const member = await runner.query({
      text: `SELECT 1 FROM org_members WHERE org_id = $1 AND member_id = $2 AND status = 'active'`,
      values: [orgId, toUserId],
    });

    if (member.rowCount === 0) {
      throw new ValidationError({
        message: "O novo responsável precisa ser membro ativo do estúdio.",
        action: "Convide a pessoa para o estúdio antes de transferir a responsabilidade.",
      });
    }

    await runner.query({
      text: `UPDATE organizations SET owner_id = $1 WHERE id = $2`,
      values: [toUserId, orgId],
    });

    // `ON CONFLICT DO NOTHING` + evento só quando a linha é criada: o evento é
    // auditoria de concessão, e repetir "granted" a cada transferência para
    // quem já era admin tornaria a trilha ilegível.
    const granted = await runner.query({
      text: `
        INSERT INTO org_roles (org_id, member_id, role, granted_by)
        VALUES ($1, $2, 'admin', $3)
        ON CONFLICT (org_id, member_id, role) DO NOTHING
        RETURNING role
      `,
      values: [orgId, toUserId, actorId ?? null],
    });

    if (granted.rowCount > 0) {
      await recordRoleEvent(runner, { orgId, memberId: toUserId, role: "admin", action: "granted", actorId });
    }

    // Uma transferência pendente passaria a apontar para um dono que não é mais
    // o dono; se aceita depois, sobrescreveria a titularidade recém-definida.
    await runner.query({
      text: `UPDATE org_ownership_transfers SET status = 'cancelled', responded_at = now() WHERE org_id = $1 AND status = 'pending'`,
      values: [orgId],
    });

    return { studio: { id: org.id, slug: org.slug, name: org.name }, from_user_id: fromUserId, to_user_id: toUserId };
  });
}

/**
 * Exclui o estúdio **e as obras dele** (jogos, jogos de mesa, livros).
 *
 * Existe para o caso de conta descartável que é dona de um estúdio de teste:
 * sem isto, a alternativa seria deixar um estúdio sem responsável — estado em
 * que ninguém consegue administrar, transferir nem excluir.
 *
 * Apaga o que o estúdio possui e o que apontaria para ele depois:
 * - posts do estúdio **e as respostas** encadeadas a eles (de qualquer autor,
 *   porque `parent_post_id` é `NO ACTION` e ficariam órfãs);
 * - post_tags / comments / post_likes / post_notifications desses posts, e
 *   enquetes que eles usavam (`posts.poll_id` é `SET NULL`: a enquete ficaria
 *   sem dono);
 * - jogos, jogos de mesa e livros com `owner_org_id` — os filhos caem por
 *   `CASCADE`;
 * - `org_followers`, `org_members` e `organization_contacts`, que são
 *   `NO ACTION` (o `DELETE` do estúdio falharia);
 * - denúncias e bloqueios contra o estúdio (`target_id` é texto, sem FK);
 * - o endereço do estúdio, que ficaria sozinho na tabela.
 *
 * O que **não** é apagado: `uploaded_images`. É infraestrutura compartilhada
 * (a mesma imagem pode estar em outro conteúdo) e o arquivo no Cloudinary não
 * pode ser removido de dentro de uma transação de banco — se a transação
 * falhasse, a imagem já teria ido embora.
 */
async function deleteWithWorks(orgId, { client } = {}) {
  return withClient(client, async (runner) => {
    const orgResult = await runner.query({
      text: `SELECT id, slug, name, address_id FROM organizations WHERE id = $1`,
      values: [orgId],
    });
    const org = orgResult.rows[0];

    if (!org) {
      throw new NotFoundError({ message: "Estúdio não encontrado." });
    }

    // Posts do estúdio + todas as respostas encadeadas. A CTE recursiva sobe a
    // partir dos posts da organização; sem ela, uma resposta de terceiro
    // impediria o DELETE com violação de FK em `parent_post_id`.
    await runner.query({
      text: `
        CREATE TEMP TABLE org_purge_posts ON COMMIT DROP AS
        WITH RECURSIVE tree AS (
          SELECT id FROM posts WHERE organization_id = $1
          UNION
          SELECT p.id FROM posts p JOIN tree t ON p.parent_post_id = t.id
        )
        SELECT id FROM tree
      `,
      values: [orgId],
    });

    await runner.query({ text: `DELETE FROM post_notifications WHERE post_id IN (SELECT id FROM org_purge_posts)` });
    await runner.query({ text: `DELETE FROM post_likes WHERE post_id IN (SELECT id FROM org_purge_posts)` });

    const commentsResult = await runner.query({
      text: `DELETE FROM comments WHERE post_id IN (SELECT id FROM org_purge_posts) RETURNING id`,
    });

    const pollsResult = await runner.query({
      text: `
        DELETE FROM polls
        WHERE id IN (
          SELECT poll_id FROM posts
          WHERE id IN (SELECT id FROM org_purge_posts) AND poll_id IS NOT NULL
        )
        RETURNING id
      `,
    });

    // Ordem impossível de garantir dentro de um único DELETE: soltar o vínculo
    // antes é o que evita a violação em `parent_post_id`.
    await runner.query({ text: `UPDATE posts SET parent_post_id = NULL WHERE id IN (SELECT id FROM org_purge_posts)` });

    const postsResult = await runner.query({ text: `DELETE FROM posts WHERE id IN (SELECT id FROM org_purge_posts) RETURNING id` });

    const gamesResult = await runner.query({ text: `DELETE FROM games WHERE owner_org_id = $1 RETURNING id`, values: [orgId] });
    const boardgamesResult = await runner.query({ text: `DELETE FROM boardgames WHERE owner_org_id = $1 RETURNING id`, values: [orgId] });
    const booksResult = await runner.query({ text: `DELETE FROM books WHERE owner_org_id = $1 RETURNING id`, values: [orgId] });
    // `assets` cairia por CASCADE, mas a exclusão explícita entra no resumo —
    // e é o que mantém a ordem previsível dentro da transação.
    const assetsResult = await runner.query({ text: `DELETE FROM assets WHERE owner_org_id = $1 RETURNING id`, values: [orgId] });

    await runner.query({ text: `DELETE FROM org_followers WHERE org_id = $1`, values: [orgId] });
    await runner.query({ text: `DELETE FROM org_members WHERE org_id = $1`, values: [orgId] });
    await runner.query({ text: `DELETE FROM organization_contacts WHERE org_id = $1`, values: [orgId] });

    await runner.query({ text: `DELETE FROM reports WHERE target_type = 'studio' AND target_id = $1::text`, values: [orgId] });
    await runner.query({ text: `DELETE FROM moderation_actions WHERE target_type = 'studio' AND target_id = $1::text`, values: [orgId] });
    // `verifications.target_id` não tem FK (tabela polimórfica): sem esta
    // limpeza, o pedido de selo do estúdio excluído ficaria na fila do admin
    // com nome vazio.
    await runner.query({ text: `DELETE FROM verifications WHERE target_type = 'organization' AND target_id = $1`, values: [orgId] });

    const deletedOrg = await runner.query({
      text: `DELETE FROM organizations WHERE id = $1 RETURNING id, slug, name`,
      values: [orgId],
    });

    if (org.address_id) {
      await runner.query({ text: `DELETE FROM addresses WHERE id = $1`, values: [org.address_id] });
    }

    return {
      studio: deletedOrg.rows[0],
      removed: {
        posts: postsResult.rowCount,
        comments: commentsResult.rowCount,
        polls: pollsResult.rowCount,
        games: gamesResult.rowCount,
        boardgames: boardgamesResult.rowCount,
        books: booksResult.rowCount,
        assets: assetsResult.rowCount,
      },
    };
  });
}

/* =========================================================
 * Validações
 * ========================================================= */

async function validateOwnerHasNoStudio(userId) {
  const result = await database.query({
    text: `SELECT 1 FROM organizations WHERE owner_id = $1`,
    values: [userId],
  });
  if (result.rows.length > 0) {
    throw new ValidationError({
      message: "Você já é responsável por um estúdio. Transfira a responsabilidade antes de criar um novo.",
    });
  }
}

/* =========================================================
 * Endereço (helper interno)
 * ========================================================= */

function normalizeZip(raw) {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, "");
  return digits.slice(0, 8) || null;
}

async function createAddress(addr) {
  const result = await database.query({
    text: `
      INSERT INTO addresses (street, number, complement, neighborhood, city, state, zip_code, country)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `,
    values: [
      addr.street || null,
      addr.number || null,
      addr.complement || null,
      addr.neighborhood || null,
      addr.city,
      addr.state,
      normalizeZip(addr.zip_code),
      addr.country || "Brasil",
    ],
  });
  return result.rows[0];
}

async function deleteAddress(addressId) {
  await database.query({
    text: `DELETE FROM addresses WHERE id = $1`,
    values: [addressId],
  });
}

async function updateAddress(addressId, addr) {
  const fields = ["street", "number", "complement", "neighborhood", "city", "state", "zip_code", "country"];
  const sets = [];
  const values = [];
  let idx = 1;
  for (const f of fields) {
    if (f in addr) {
      sets.push(`${f} = $${idx++}`);
      values.push(f === "zip_code" ? normalizeZip(addr[f]) : addr[f]);
    }
  }
  if (sets.length === 0) return;
  values.push(addressId);
  await database.query({
    text: `UPDATE addresses SET ${sets.join(", ")}, updated_at = now() WHERE id = $${idx}`,
    values,
  });
}

/**
 * Contatos do estúdio prontos para exibição.
 *
 * Passa por `serializeContact` pelo mesmo motivo que o contato de perfil passa
 * em `authorization.getProfileContactResource`: a rota de estúdio não usa o
 * `filterOutput`, então sem isto as duas telas exibiriam o contato de formas
 * diferentes — que era exatamente o caso antes (uma mostrava a URL crua, a
 * outra escolhia por conta própria).
 */
async function findContacts(orgId) {
  const result = await database.query({
    text: `
      SELECT oc.id, oc.contact_value, ct.icon_key, ct.icon_img, ct.id AS contact_type_id
      FROM organization_contacts oc
      JOIN contact_type ct ON ct.id = oc.contact_type_id
      WHERE oc.org_id = $1
      ORDER BY oc.id
    `,
    values: [orgId],
  });
  return result.rows.map(serializeContact);
}

/**
 * Cria um contato do estúdio, normalizando o valor pelo tipo.
 *
 * A normalização vive aqui (e não na rota) pelo mesmo motivo do contato de
 * perfil: é neste ponto que tipo e valor estão juntos, e assim as três rotas de
 * escrita compartilham a mesma regra.
 *
 * A CTE devolve o contato já com `icon_key`/`icon_img` — o `RETURNING *` não os
 * tem (vivem em `contact_type`), e sem eles a serialização não sabe interpretar
 * o valor, fazendo o handle desaparecer da resposta.
 */
async function createContact(orgId, contactTypeId, contactValue) {
  const { value } = await contactResolver.resolveValue({
    contact_type_id: contactTypeId,
    contact_value: contactValue,
  });

  const result = await database.query({
    text: `
      WITH inserted AS (
        INSERT INTO organization_contacts (org_id, contact_type_id, contact_value)
        VALUES ($1, $2, $3)
        RETURNING *
      )
      SELECT
        oc.id,
        oc.contact_value,
        ct.icon_key,
        ct.icon_img,
        ct.id AS contact_type_id
      FROM inserted oc
      JOIN contact_type ct ON ct.id = oc.contact_type_id
    `,
    values: [orgId, contactTypeId, value],
  });
  return serializeContact(result.rows[0]);
}

async function deleteContact(id, orgId) {
  const result = await database.query({
    text: `DELETE FROM organization_contacts WHERE id = $1 AND org_id = $2 RETURNING id`,
    values: [id, orgId],
  });
  if (!result.rowCount) {
    throw new NotFoundError({ message: "Contato não encontrado." });
  }
}

/* =========================================================
 * Serviços prestados
 * ========================================================= */

/**
 * Serviços que o estúdio declara, com rótulo e grupo.
 *
 * Inclui serviços **desativados** que o estúdio ainda declara: é o que permite o
 * formulário mostrá-los marcados (em vez de apagá-los em silêncio no próximo
 * salvamento) e a página pública continuar dizendo o que o estúdio faz.
 */
async function findServices(orgId) {
  const result = await database.query({
    text: `
      SELECT
        s.id, s.slug, s.name, s.group_key,
        s.is_active, s.display_order,
        os.summary, os.price, os.price_note
      FROM organization_services os
      JOIN services s ON s.id = os.service_id
      WHERE os.org_id = $1
      ORDER BY s.group_key, s.display_order, s.name
    `,
    values: [orgId],
  });
  return result.rows;
}

/**
 * Substitui a lista de serviços do estúdio.
 *
 * Valida **antes** de escrever: uma lista inválida respondia 400 deixando o
 * estúdio sem serviço nenhum (o mesmo defeito que a validação de categorias de
 * asset já corrigiu).
 *
 * Aceita serviço **ativo** ou **já vinculado** ao estúdio. Sem a segunda parte,
 * salvar o formulário de um estúdio antigo apagaria o serviço que o admin
 * desativou depois — e o estúdio não teria como recuperá-lo, porque ele não
 * aparece mais no seletor.
 *
 * @param {string} orgId
 * @param {Array<{ service_id: number|string, summary?: string, price?: number|string|null, price_note?: string|null }>} entries
 */
async function setServices(orgId, entries) {
  if (entries !== undefined && !Array.isArray(entries)) {
    throw new ValidationError({ message: "A lista de serviços deve ser um array." });
  }

  const list = entries ?? [];

  if (list.length > MAX_STUDIO_SERVICES) {
    throw new ValidationError({
      message: `O estúdio pode declarar no máximo ${MAX_STUDIO_SERVICES} serviços.`,
      action: "Desmarque os que não presta mais.",
    });
  }

  const normalized = list.map(normalizeServiceEntry);
  const ids = normalized.map((entry) => entry.serviceId);

  if (new Set(ids).size !== ids.length) {
    throw new ValidationError({
      message: "A lista de serviços tem itens repetidos.",
    });
  }

  if (ids.length > 0) {
    const allowed = await database.query({
      text: `
        SELECT s.id
        FROM services s
        WHERE s.id = ANY($1::int[])
          AND (
            s.is_active
            OR EXISTS (
              SELECT 1 FROM organization_services os
              WHERE os.org_id = $2 AND os.service_id = s.id
            )
          )
      `,
      values: [ids, orgId],
    });

    const allowedIds = new Set(allowed.rows.map((row) => row.id));
    const rejected = ids.filter((id) => !allowedIds.has(id));

    if (rejected.length > 0) {
      throw new ValidationError({
        message: "Um ou mais serviços escolhidos não estão disponíveis.",
        action: "Recarregue a página e marque os serviços novamente.",
      });
    }
  }

  await database.transaction(async (client) => {
    await client.query({
      text: `DELETE FROM organization_services WHERE org_id = $1`,
      values: [orgId],
    });

    for (const entry of normalized) {
      await client.query({
        text: `
          INSERT INTO organization_services (org_id, service_id, summary, price, price_note)
          VALUES ($1, $2, $3, $4, $5)
        `,
        values: [orgId, entry.serviceId, entry.summary, entry.price, entry.priceNote],
      });
    }
  });

  return findServices(orgId);
}

/** Normaliza uma entrada de `setServices`, recusando o que viria como `NaN`. */
function normalizeServiceEntry(raw) {
  const serviceId = Number.parseInt(raw?.service_id, 10);

  if (!Number.isInteger(serviceId) || serviceId <= 0) {
    throw new ValidationError({ message: "Serviço inválido na lista." });
  }

  return {
    serviceId,
    summary: normalizeServiceSummary(raw.summary),
    price: normalizePrice(raw.price, (message) => new ValidationError({ message })),
    priceNote: normalizePriceNote(raw.price_note),
  };
}

function normalizeServiceSummary(raw) {
  if (raw === undefined || raw === null) return null;

  const value = String(raw).trim().replace(/\s+/g, " ");
  if (!value) return null;

  if (value.length > MAX_SERVICE_SUMMARY_LENGTH) {
    throw new ValidationError({
      message: `O resumo do serviço deve ter no máximo ${MAX_SERVICE_SUMMARY_LENGTH} caracteres.`,
    });
  }

  return value;
}

function normalizePriceNote(raw) {
  if (raw === undefined || raw === null) return null;

  const value = String(raw).trim();
  if (!value) return null;

  if (value.length > MAX_PRICE_NOTE_LENGTH) {
    throw new ValidationError({
      message: `A nota de preço deve ter no máximo ${MAX_PRICE_NOTE_LENGTH} caracteres.`,
    });
  }

  return value;
}

/**
 * Retorna os estúdios dos quais o usuário é dono ou membro ativo.
 * Útil para renderizar seletor de RSVP em eventos.
 */
/**
 * Estúdios de que o usuário participa, com o **papel** dele em cada um.
 *
 * O papel é o que permite a tela "escolher estúdio" mostrar só os que a pessoa
 * pode de fato editar e separar os que são só leitura. Antes, `/api/v1/studios`
 * devolvia lista de slugs sem dizer o papel, e quem era membro comum de um
 * estúdio e admin de outro só descobria a diferença depois do 403.
 *
 * `owner` vem de `organizations.owner_id` (é estrutural), `admin` exige a linha
 * em `org_roles` **e** o vínculo ativo em `org_members` — a mesma regra de
 * `isAdmin`, que existe porque papel órfão virava admin permanente.
 */
async function findByMember(userId) {
  const results = await database.query({
    text: `
      SELECT
        o.id, o.slug, o.name,
        ui_logo.secure_url AS logo_url,
        CASE
          WHEN o.owner_id = $1 THEN 'owner'
          WHEN EXISTS (
            SELECT 1
            FROM org_roles r
            JOIN org_members m
              ON m.org_id = r.org_id
             AND m.member_id = r.member_id
             AND m.status = 'active'
            WHERE r.org_id = o.id AND r.member_id = $1 AND r.role = 'admin'
          ) THEN 'admin'
          ELSE 'member'
        END AS role
      FROM organizations o
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      WHERE o.owner_id = $1
         OR EXISTS (
           SELECT 1 FROM org_members om
           WHERE om.org_id = o.id AND om.member_id = $1 AND om.status = 'active'
         )
      ORDER BY o.name ASC
    `,
    values: [userId],
  });
  return results.rows;
}

/**
 * Retorna todos os relacionamentos de um estúdio, separados por status.
 * @returns {{ accepted: [], pending_incoming: [], pending_outgoing: [] }}
 */
async function getRelationships(orgId) {
  const result = await database.query({
    text: `
      SELECT
        r.id,
        r.relationship_type,
        r.status,
        r.requested_by_org_id,
        r.created_at,
        -- dados do estúdio "parceiro" (o outro lado)
        CASE WHEN r.org_a_id = $1 THEN ob.id    ELSE oa.id    END AS other_id,
        CASE WHEN r.org_a_id = $1 THEN ob.slug  ELSE oa.slug  END AS other_slug,
        CASE WHEN r.org_a_id = $1 THEN ob.name  ELSE oa.name  END AS other_name,
        CASE WHEN r.org_a_id = $1 THEN uib.secure_url ELSE uia.secure_url END AS other_logo_url
      FROM org_relationships r
      INNER JOIN organizations oa ON oa.id = r.org_a_id
      INNER JOIN organizations ob ON ob.id = r.org_b_id
      LEFT  JOIN uploaded_images uia ON uia.id = oa.img
      LEFT  JOIN uploaded_images uib ON uib.id = ob.img
      WHERE (r.org_a_id = $1 OR r.org_b_id = $1)
        AND r.status != 'rejected'
      ORDER BY r.updated_at DESC
    `,
    values: [orgId],
  });

  const accepted = [];
  const pending_incoming = [];
  const pending_outgoing = [];

  for (const row of result.rows) {
    if (row.status === "accepted") {
      accepted.push(row);
    } else if (row.status === "pending") {
      if (row.requested_by_org_id === orgId) {
        pending_outgoing.push(row);
      } else {
        pending_incoming.push(row);
      }
    }
  }

  return { accepted, pending_incoming, pending_outgoing };
}

const VALID_RELATIONSHIP_TYPES = [
  "partner",
  "distributor",
  "cooperative",
  "workers_association",
  "collective",
  "publisher",
  "incubator",
  "investor",
  "other",
];

/**
 * Solicita um relacionamento entre dois estúdios.
 * O par é normalizado: LEAST(a,b) vai para org_a_id.
 */
async function requestRelationship(fromOrgId, toSlug, type, userId) {
  if (!VALID_RELATIONSHIP_TYPES.includes(type)) {
    throw new ValidationError({
      message: `Tipo de relacionamento inválido: ${type}`,
    });
  }

  const target = await findBySlug(toSlug);
  if (target.id === fromOrgId) {
    throw new ValidationError({
      message: "Um estúdio não pode criar um relacionamento consigo mesmo.",
    });
  }

  const orgAId = fromOrgId < target.id ? fromOrgId : target.id;
  const orgBId = fromOrgId < target.id ? target.id : fromOrgId;

  const existing = await database.query({
    text: `SELECT id, status FROM org_relationships WHERE org_a_id = $1 AND org_b_id = $2`,
    values: [orgAId, orgBId],
  });
  if (existing.rowCount) {
    const s = existing.rows[0].status;
    if (s === "accepted")
      throw new ValidationError({
        message: "Já existe um relacionamento ativo entre esses estúdios.",
      });
    if (s === "pending")
      throw new ValidationError({
        message: "Já existe uma solicitação pendente entre esses estúdios.",
      });
  }

  const result = await database.query({
    text: `
      INSERT INTO org_relationships
        (org_a_id, org_b_id, relationship_type, status, requested_by_org_id, requested_by_user_id)
      VALUES ($1, $2, $3, 'pending', $4, $5)
      RETURNING *
    `,
    values: [orgAId, orgBId, type, fromOrgId, userId],
  });

  return result.rows[0];
}

/**
 * Aceita ou rejeita uma solicitação de relacionamento.
 * Só o estúdio que recebeu a solicitação pode responder.
 */
async function respondToRelationship(relationshipId, orgId, userId, action) {
  if (!["accept", "reject"].includes(action)) {
    throw new ValidationError({
      message: "Ação inválida. Use 'accept' ou 'reject'.",
    });
  }

  const rel = await database.query({
    text: `SELECT * FROM org_relationships WHERE id = $1`,
    values: [relationshipId],
  });
  if (!rel.rowCount) throw new NotFoundError({ message: "Relacionamento não encontrado." });

  const row = rel.rows[0];
  if (row.status !== "pending")
    throw new ValidationError({
      message: "Apenas solicitações pendentes podem ser respondidas.",
    });

  const receiverOrgId = row.requested_by_org_id === row.org_a_id ? row.org_b_id : row.org_a_id;
  if (receiverOrgId !== orgId) {
    throw new ForbiddenError({
      message: "Apenas o estúdio que recebeu a solicitação pode respondê-la.",
    });
  }

  const newStatus = action === "accept" ? "accepted" : "rejected";
  const result = await database.query({
    text: `
      UPDATE org_relationships
      SET status = $1, responded_by_user_id = $2, updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `,
    values: [newStatus, userId, relationshipId],
  });
  return result.rows[0];
}

/**
 * Remove um relacionamento. Qualquer admin de qualquer um dos dois estúdios pode remover.
 */
async function removeRelationship(relationshipId, orgId) {
  const rel = await database.query({
    text: `SELECT org_a_id, org_b_id FROM org_relationships WHERE id = $1`,
    values: [relationshipId],
  });
  if (!rel.rowCount) throw new NotFoundError({ message: "Relacionamento não encontrado." });

  const { org_a_id, org_b_id } = rel.rows[0];
  if (orgId !== org_a_id && orgId !== org_b_id) {
    throw new ForbiddenError({
      message: "Você não tem permissão para remover este relacionamento.",
    });
  }

  await database.query({
    text: `DELETE FROM org_relationships WHERE id = $1`,
    values: [relationshipId],
  });
}

const organization = {
  findAll,
  findAllForSitemap,
  findByMember,
  findBySlug,
  findById,
  hasCatalog,
  create,
  update,
  saveLogo,
  saveBanner,
  findMembers,
  isMember,
  isAdmin,
  isOwner,
  resolveMemberRole,
  isStoreEligible,
  findStoreEligibilityGaps,
  removeMember,
  setMemberRole,
  revokeMemberRole,
  createInvitation,
  findPendingInvitations,
  findPendingInvitationForUser,
  findInvitationById,
  respondToInvitation,
  cancelInvitation,
  followOrg,
  unfollowOrg,
  isFollowing,
  findFollowing,
  findContacts,
  createContact,
  deleteContact,
  findServices,
  setServices,
  requestOwnershipTransfer,
  respondToTransfer,
  findOwnedWithMembers,
  transferOwnership,
  deleteWithWorks,
  getRelationships,
  requestRelationship,
  respondToRelationship,
  removeRelationship,
};

export default organization;
