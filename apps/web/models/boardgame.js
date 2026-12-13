import database from "infra/database.js";
import { ForbiddenError, NotFoundError, ValidationError } from "infra/errors.js";
import { generateUniqueSlug } from "lib/slug";
import uploadFile from "@/infra/uploadFile.js";
import moderation from "./moderation.js";
import notification from "./notification";
import reputation from "./reputation";
import { FILTER_NONE } from "lib/productFilters";

/* =========================================================
 * List / Search
 * ========================================================= */

async function findAll({ page = 1, limit = 20, search = "", category = "", stage = "", contentRating = "", aiLevel = "", sort = "rating" } = {}) {
  const offset = (page - 1) * limit;
  const filters = [];
  const values = [limit, offset, search, category, stage];

  // Ver `game.findAll`: `"none"` é o não classificado; o resto já chega
  // validado por `lib/productFilters.js`.
  if (contentRating === FILTER_NONE) {
    filters.push(`bg.content_rating IS NULL`);
  } else if (contentRating) {
    values.push(contentRating);
    filters.push(`bg.content_rating = $${values.length}`);
  }

  if (aiLevel === FILTER_NONE) {
    filters.push(`bg.ai_level IS NULL`);
  } else if (aiLevel) {
    values.push(Number(aiLevel));
    filters.push(`bg.ai_level = $${values.length}`);
  }

  const filterSql = filters.length ? `AND ${filters.join("\n        AND ")}` : "";

  // Ver `game.findAll`: ordem do catálogo (avaliação → completude → seguidores)
  // e `recent` para a leitura antiga. Campos básicos de um jogo de mesa: capa,
  // nome, classificação, categoria, uso de IA e descrição.
  const completeness = `(
          (CASE WHEN ui_cover.secure_url IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN bg.name IS NOT NULL AND bg.name <> '' THEN 1 ELSE 0 END)
        + (CASE WHEN bg.content_rating IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN bg.category IS NOT NULL AND bg.category <> '' THEN 1 ELSE 0 END)
        + (CASE WHEN bg.ai_level IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN bg.short_description IS NOT NULL OR bg.description IS NOT NULL THEN 1 ELSE 0 END)
      )`;

  const orderBy =
    sort === "recent"
      ? "bg.created_at DESC, bg.id DESC"
      : `avg_rating DESC NULLS LAST, ${completeness} DESC, follower_count DESC, bg.created_at DESC, bg.id DESC`;

  const result = await database.query({
    text: `
      SELECT
        bg.id, bg.slug, bg.name, bg.short_description,
        bg.category, bg.stage, bg.release_date, bg.created_at,
        bg.player_count_min, bg.player_count_max,
        bg.play_time_min, bg.play_time_max,
        bg.age_rating, bg.weight, bg.content_rating, bg.ai_level,
        ui_cover.secure_url  AS cover_url,
        ui_ban.secure_url    AS banner_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        ui_logo.secure_url   AS studio_logo_url,
        COUNT(DISTINCT bf.follower_id)   AS follower_count,
        ROUND(AVG(br.rating), 1)           AS avg_rating,
        COUNT(DISTINCT br.id)              AS review_count,
        ARRAY_AGG(DISTINCT bm.mechanic) FILTER (WHERE bm.mechanic IS NOT NULL) AS mechanics
      FROM boardgames bg
      LEFT JOIN uploaded_images ui_cover ON ui_cover.id = bg.cover_image_id
      LEFT JOIN uploaded_images ui_ban   ON ui_ban.id   = bg.banner_image_id
      LEFT JOIN organizations o          ON o.id = bg.owner_org_id
      LEFT JOIN uploaded_images ui_logo  ON ui_logo.id  = o.img
      LEFT JOIN boardgame_followers bf   ON bf.boardgame_id = bg.id
      LEFT JOIN boardgame_mechanics bm   ON bm.boardgame_id = bg.id
      LEFT JOIN boardgame_reviews br     ON br.boardgame_id = bg.id
      WHERE ($3 = '' OR bg.name ILIKE '%' || $3 || '%' OR bg.short_description ILIKE '%' || $3 || '%')
        AND ($4 = '' OR bg.category = $4)
        AND ($5 = '' OR bg.stage = $5)
        ${filterSql}
        AND NOT EXISTS (
          SELECT 1
          FROM moderation_actions ma
          WHERE ma.revoked_at IS NULL
            AND (ma.expires_at IS NULL OR ma.expires_at > now())
            AND (
              (ma.target_type = 'boardgame' AND ma.target_id = bg.id::text)
              OR (ma.target_type = 'studio' AND ma.target_id = bg.owner_org_id::text)
            )
        )
      GROUP BY bg.id, ui_cover.secure_url, ui_ban.secure_url,
               o.name, o.slug, ui_logo.secure_url
      ORDER BY ${orderBy}
      LIMIT $1 OFFSET $2
    `,
    values,
  });
  return result.rows;
}

/**
 * Lista para o sitemap: só o endereço (`slug`) e quando mudou.
 *
 * Mesma razão de `game.findAllForSitemap`: `findAll` monta o card com JOINs e
 * agregações, corta por página e não devolve `updated_at`. O filtro de
 * moderação é repetido aqui para jogo de mesa bloqueado — ou de estúdio
 * bloqueado — não virar endereço no sitemap.
 */
async function findAllForSitemap() {
  const result = await database.query({
    text: `
      SELECT bg.slug, bg.updated_at
      FROM boardgames bg
      WHERE NOT EXISTS (
        SELECT 1
        FROM moderation_actions ma
        WHERE ma.revoked_at IS NULL
          AND (ma.expires_at IS NULL OR ma.expires_at > now())
          AND (
            (ma.target_type = 'boardgame' AND ma.target_id = bg.id::text)
            OR (ma.target_type = 'studio' AND ma.target_id = bg.owner_org_id::text)
          )
      )
      ORDER BY bg.updated_at DESC
    `,
  });
  return result.rows;
}

async function findFollowedBy(userId) {
  const result = await database.query({
    text: `
      SELECT
        bg.id, bg.slug, bg.name, bg.short_description,
        bg.category, bg.stage, bg.release_date, bg.created_at,
        bg.player_count_min, bg.player_count_max,
        bg.play_time_min, bg.play_time_max,
        bg.age_rating, bg.weight, bg.content_rating, bg.ai_level,
        ui_cover.secure_url  AS cover_url,
        ui_ban.secure_url    AS banner_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        ui_logo.secure_url   AS studio_logo_url,
        COUNT(DISTINCT bf.follower_id)   AS follower_count,
        ARRAY_AGG(DISTINCT bm.mechanic) FILTER (WHERE bm.mechanic IS NOT NULL) AS mechanics
      FROM boardgame_followers ubf
      JOIN boardgames bg          ON bg.id = ubf.boardgame_id
      LEFT JOIN uploaded_images ui_cover ON ui_cover.id = bg.cover_image_id
      LEFT JOIN uploaded_images ui_ban   ON ui_ban.id   = bg.banner_image_id
      LEFT JOIN organizations o          ON o.id = bg.owner_org_id
      LEFT JOIN uploaded_images ui_logo  ON ui_logo.id  = o.img
      LEFT JOIN boardgame_followers bf   ON bf.boardgame_id = bg.id
      LEFT JOIN boardgame_mechanics bm   ON bm.boardgame_id = bg.id
      WHERE ubf.follower_id = $1
      GROUP BY bg.id, ui_cover.secure_url, ui_ban.secure_url,
               o.name, o.slug, ui_logo.secure_url
      ORDER BY bg.created_at DESC
    `,
    values: [userId],
  });
  return result.rows;
}

async function findBySlug(slug) {
  const result = await database.query({
    text: `
      SELECT
        bg.*,
        ui_cover.secure_url  AS cover_url,
        ui_ban.secure_url    AS banner_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        o.pitch              AS studio_pitch,
        ui_logo.secure_url   AS studio_logo_url,
        u.username           AS owner_username,
        COUNT(DISTINCT bf.follower_id) AS follower_count,
        ROUND(AVG(br.rating), 1)       AS avg_rating,
        COUNT(DISTINCT br.id)          AS review_count,
        ARRAY_AGG(DISTINCT bm.mechanic) FILTER (WHERE bm.mechanic IS NOT NULL) AS mechanics
      FROM boardgames bg
      LEFT JOIN uploaded_images ui_cover ON ui_cover.id = bg.cover_image_id
      LEFT JOIN uploaded_images ui_ban   ON ui_ban.id   = bg.banner_image_id
      LEFT JOIN organizations o          ON o.id = bg.owner_org_id
      LEFT JOIN uploaded_images ui_logo  ON ui_logo.id  = o.img
      LEFT JOIN users u                  ON u.id = bg.owner_id
      LEFT JOIN boardgame_followers bf   ON bf.boardgame_id = bg.id
      LEFT JOIN boardgame_mechanics bm   ON bm.boardgame_id = bg.id
      LEFT JOIN boardgame_reviews br     ON br.boardgame_id = bg.id
      WHERE bg.slug = $1
      GROUP BY bg.id, ui_cover.secure_url, ui_ban.secure_url,
               o.name, o.slug, o.pitch, ui_logo.secure_url, u.username
    `,
    values: [slug],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({
      message: `Jogo de mesa "${slug}" não encontrado.`,
    });
  }

  const boardgame = result.rows[0];
  const studioBlocked = boardgame.owner_org_id ? await moderation.isBlocked("studio", boardgame.owner_org_id) : false;
  if ((await moderation.isBlocked("boardgame", boardgame.id)) || studioBlocked) {
    throw new NotFoundError({
      message: `Jogo de mesa "${slug}" não encontrado.`,
    });
  }
  return boardgame;
}

async function findByOrg(orgId) {
  const result = await database.query({
    text: `
      SELECT
        bg.id, bg.slug, bg.name, bg.short_description,
        bg.category, bg.stage, bg.release_date, bg.created_at,
        bg.player_count_min, bg.player_count_max,
        bg.play_time_min, bg.play_time_max,
        bg.age_rating, bg.weight, bg.website_url, bg.content_rating,
        bg.ai_level, bg.ai_level_notes,
        ui_cover.secure_url  AS cover_url,
        ui_ban.secure_url    AS banner_url,
        COUNT(DISTINCT bf.follower_id) AS follower_count
      FROM boardgames bg
      LEFT JOIN uploaded_images ui_cover ON ui_cover.id = bg.cover_image_id
      LEFT JOIN uploaded_images ui_ban   ON ui_ban.id   = bg.banner_image_id
      LEFT JOIN boardgame_followers bf   ON bf.boardgame_id = bg.id
      WHERE bg.owner_org_id = $1
      GROUP BY bg.id, ui_cover.secure_url, ui_ban.secure_url
      ORDER BY bg.created_at DESC
    `,
    values: [orgId],
  });
  return result.rows;
}

/* =========================================================
 * Follow / Unfollow
 * ========================================================= */

async function followBoardgame(boardgameId, userId) {
  await database.query({
    text: `INSERT INTO boardgame_followers (boardgame_id, follower_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    values: [boardgameId, userId],
  });
}

async function unfollowBoardgame(boardgameId, userId) {
  await database.query({
    text: `DELETE FROM boardgame_followers WHERE boardgame_id = $1 AND follower_id = $2`,
    values: [boardgameId, userId],
  });
}

async function isFollowing(boardgameId, userId) {
  const result = await database.query({
    text: `SELECT 1 FROM boardgame_followers WHERE boardgame_id = $1 AND follower_id = $2`,
    values: [boardgameId, userId],
  });
  return result.rows.length > 0;
}

/* =========================================================
 * Slug
 * ========================================================= */

async function generateSlug(name) {
  return generateUniqueSlug(name, "boardgames");
}

async function saveCover(slug, imageId) {
  await database.query({
    text: `UPDATE boardgames SET cover_image_id = $1, updated_at = now() WHERE slug = $2`,
    values: [imageId, slug],
  });
}

async function saveBanner(slug, imageId) {
  await database.query({
    text: `UPDATE boardgames SET banner_image_id = $1, updated_at = now() WHERE slug = $2`,
    values: [imageId, slug],
  });
}

/* =========================================================
 * Mídia (vídeos)
 * ========================================================= */

async function findMedia(boardgameId) {
  const result = await database.query({
    text: `SELECT * FROM boardgame_media WHERE boardgame_id = $1 ORDER BY display_order, created_at`,
    values: [boardgameId],
  });
  return result.rows;
}

async function addMedia(boardgameId, { media_type, url, caption = null, display_order = 0 }) {
  if (!["image", "video"].includes(media_type)) {
    throw new ValidationError({
      message: "media_type deve ser 'image' ou 'video'.",
    });
  }
  const result = await database.query({
    text: `
      INSERT INTO boardgame_media (boardgame_id, media_type, url, caption, display_order)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `,
    values: [boardgameId, media_type, url, caption, display_order],
  });
  return result.rows[0];
}

async function removeMedia(mediaId, boardgameId) {
  const result = await database.query({
    text: `DELETE FROM boardgame_media WHERE id = $1 AND boardgame_id = $2 RETURNING id`,
    values: [mediaId, boardgameId],
  });
  if (!result.rowCount) throw new NotFoundError({ message: "Mídia não encontrada." });
}

/* =========================================================
 * Avaliações
 * ========================================================= */

async function createReview(boardgameId, userId, { rating, content = null }) {
  rating = Number(rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ValidationError({
      message: "A nota deve ser um número inteiro entre 1 e 5.",
    });
  }
  const existing = await database.query({
    text: `SELECT id FROM boardgame_reviews WHERE boardgame_id = $1 AND reviewer_id = $2`,
    values: [boardgameId, userId],
  });
  if (existing.rows[0]) {
    throw new ValidationError({
      message: "Você já avaliou este jogo. Edite sua avaliação existente.",
    });
  }
  const result = await database.query({
    text: `
      INSERT INTO boardgame_reviews (boardgame_id, reviewer_id, rating, content)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `,
    values: [boardgameId, userId, rating, content?.trim() || null],
  });

  await notifyOrgReview(boardgameId, userId);

  return result.rows[0];

  async function notifyOrgReview(boardgameId, userId) {
    const boardgame = await database.query({
      text: `SELECT owner_org_id, name, slug FROM boardgames WHERE id = $1`,
      values: [boardgameId],
    });
    const boardgameRow = boardgame.rows[0];
    if (!boardgameRow?.owner_org_id) return;

    await notification.createOrgNotification({
      org_id: boardgameRow.owner_org_id,
      type: "org_boardgame_reviewed",
      source_user_id: userId,
      resource_type: "boardgame",
      resource_id: boardgameRow.slug,
      subject_title: boardgameRow.name,
    });
  }
}

async function updateReview(reviewId, userId, { rating, content }) {
  if (rating !== undefined) {
    rating = Number(rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new ValidationError({
        message: "A nota deve ser um número inteiro entre 1 e 5.",
      });
    }
  }
  const existing = await database.query({
    text: `SELECT * FROM boardgame_reviews WHERE id = $1`,
    values: [reviewId],
  });
  if (!existing.rows[0]) throw new NotFoundError({ message: "Avaliação não encontrada." });
  if (existing.rows[0].reviewer_id !== userId) {
    throw new ForbiddenError({
      message: "Você não pode editar a avaliação de outro usuário.",
    });
  }
  const fields = [];
  const values = [];
  let idx = 1;
  if (rating !== undefined) {
    fields.push(`rating = $${idx++}`);
    values.push(rating);
  }
  if (content !== undefined) {
    fields.push(`content = $${idx++}`);
    values.push(content?.trim() || null);
  }
  if (fields.length === 0) return existing.rows[0];
  fields.push(`updated_at = now()`);
  values.push(reviewId);
  const result = await database.query({
    text: `UPDATE boardgame_reviews SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *`,
    values,
  });
  return result.rows[0];
}

async function getReviews(boardgameId, { page = 1, limit = 10 } = {}) {
  const offset = (page - 1) * limit;
  const result = await database.query({
    text: `
      SELECT
        br.id, br.rating, br.content, br.created_at, br.updated_at,
        u.username,
        u.resumo AS display_name,
        ui.secure_url AS avatar_url
      FROM boardgame_reviews br
      JOIN users u ON u.id = br.reviewer_id
      LEFT JOIN uploaded_images ui ON ui.id = u.avatar_image
      WHERE br.boardgame_id = $1
      ORDER BY br.created_at DESC
      LIMIT $2 OFFSET $3
    `,
    values: [boardgameId, limit, offset],
  });
  return result.rows;
}

async function getUserReview(boardgameId, userId) {
  const result = await database.query({
    text: `SELECT * FROM boardgame_reviews WHERE boardgame_id = $1 AND reviewer_id = $2`,
    values: [boardgameId, userId],
  });
  return result.rows[0] ?? null;
}

/* =========================================================
 * Curtidas
 * ========================================================= */

async function setLikes(boardgameId, userId, liked) {
  const boardgame = await database.query({
    text: `SELECT owner_org_id, name, slug FROM boardgames WHERE id = $1`,
    values: [boardgameId],
  });
  if (!boardgame.rows[0]) throw new NotFoundError({ message: "Jogo de mesa não encontrado." });
  const boardgameRow = boardgame.rows[0];

  const { rowCount } = await database.query({
    text: `SELECT 1 FROM boardgame_likes WHERE boardgame_id = $1 AND user_id = $2`,
    values: [boardgameId, userId],
  });

  const alreadyLiked = rowCount > 0;
  const shouldLike = liked === undefined ? !alreadyLiked : liked;

  if (shouldLike && !alreadyLiked) {
    await database.query({
      text: `INSERT INTO boardgame_likes (boardgame_id, user_id) VALUES ($1, $2)`,
      values: [boardgameId, userId],
    });

    if (boardgameRow.owner_org_id) {
      await notification.createOrgNotification({
        org_id: boardgameRow.owner_org_id,
        type: "org_boardgame_liked",
        source_user_id: userId,
        resource_type: "boardgame",
        resource_id: boardgameRow.slug,
        subject_title: boardgameRow.name,
      });
    }

    return { liked: true, action: "created" };
  }

  if (!shouldLike && alreadyLiked) {
    await database.query({
      text: `DELETE FROM boardgame_likes WHERE boardgame_id = $1 AND user_id = $2`,
      values: [boardgameId, userId],
    });
    return { liked: false, action: "removed" };
  }

  return { liked: alreadyLiked, action: "noop" };
}

async function isLiked(boardgameId, userId) {
  if (!userId) return false;
  const result = await database.query({
    text: `SELECT 1 FROM boardgame_likes WHERE boardgame_id = $1 AND user_id = $2`,
    values: [boardgameId, userId],
  });
  return result.rowCount > 0;
}

async function getLikesCount(boardgameId) {
  const result = await database.query({
    text: `SELECT COUNT(*)::int AS count FROM boardgame_likes WHERE boardgame_id = $1`,
    values: [boardgameId],
  });
  return result.rows[0].count;
}

/* =========================================================
 * Comentários
 * ========================================================= */

async function createComment(boardgameId, userId, content) {
  const boardgame = await database.query({
    text: `SELECT owner_org_id, name, slug FROM boardgames WHERE id = $1`,
    values: [boardgameId],
  });
  if (!boardgame.rows[0]) throw new NotFoundError({ message: "Jogo de mesa não encontrado." });
  const boardgameRow = boardgame.rows[0];

  const result = await database.query({
    text: `INSERT INTO boardgame_comments (boardgame_id, author_id, content) VALUES ($1, $2, $3) RETURNING *`,
    values: [boardgameId, userId, content],
  });

  if (boardgameRow.owner_org_id) {
    await notification.createOrgNotification({
      org_id: boardgameRow.owner_org_id,
      type: "org_boardgame_commented",
      source_user_id: userId,
      resource_type: "boardgame",
      resource_id: boardgameRow.slug,
      subject_title: boardgameRow.name,
    });
  }

  return result.rows[0];
}

async function getComments(boardgameId, userId) {
  const result = await database.query({
    text: `
      SELECT
        c.id,
        c.boardgame_id,
        c.created_at,
        c.content,
        u.username AS author_username,
        uui.secure_url AS author_avatar_image,
        (c.author_id = $2) AS is_current_user
      FROM boardgame_comments c
      INNER JOIN users u ON u.id = c.author_id
      LEFT JOIN uploaded_images uui ON uui.id = u.avatar_image
      WHERE c.boardgame_id = $1
      ORDER BY c.created_at DESC
    `,
    values: [boardgameId, userId || null],
  });
  return result.rows;
}

async function getCommentById(commentId, userId) {
  const result = await database.query({
    text: `
      SELECT
        c.id,
        c.boardgame_id,
        c.created_at,
        c.content,
        u.username AS author_username,
        uui.secure_url AS author_avatar_image,
        (c.author_id = $2) AS is_current_user
      FROM boardgame_comments c
      INNER JOIN users u ON u.id = c.author_id
      LEFT JOIN uploaded_images uui ON uui.id = u.avatar_image
      WHERE c.id = $1
    `,
    values: [commentId, userId || null],
  });
  return result.rows[0];
}

async function deleteComment(commentId) {
  await database.query({
    text: `DELETE FROM boardgame_comments WHERE id = $1`,
    values: [commentId],
  });
}

async function getCommentsCount(boardgameId) {
  const result = await database.query({
    text: `SELECT COUNT(*)::int AS count FROM boardgame_comments WHERE boardgame_id = $1`,
    values: [boardgameId],
  });
  return result.rows[0].count;
}

/* =========================================================
 * Create / Update
 * ========================================================= */

async function create(ownerId, ownerOrgId, data) {
  const {
    name,
    short_description,
    description,
    category,
    stage,
    player_count_min,
    player_count_max,
    play_time_min,
    play_time_max,
    age_rating,
    weight,
    release_date,
    website_url,
    mechanics = [],
  } = data;

  if (!name?.trim()) {
    throw new ValidationError({ message: "O nome do jogo é obrigatório." });
  }

  const slug = await generateSlug(name.trim());

  const result = await database.query({
    text: `
      INSERT INTO boardgames
        (slug, name, short_description, description, category, stage,
         player_count_min, player_count_max, play_time_min, play_time_max,
         age_rating, weight, release_date, owner_id, owner_org_id, website_url)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *
    `,
    values: [
      slug,
      name.trim(),
      short_description || null,
      description || null,
      category || "board_game",
      stage || "concept",
      player_count_min || null,
      player_count_max || null,
      play_time_min || null,
      play_time_max || null,
      age_rating || null,
      weight || null,
      release_date || null,
      ownerId,
      ownerOrgId || null,
      website_url || null,
    ],
  });

  const boardgame = result.rows[0];

  if (mechanics.length > 0) {
    const values = mechanics.map((m) => `('${boardgame.id}', '${m.replaceAll("'", "''")}')`).join(",");
    await database.query({
      text: `INSERT INTO boardgame_mechanics (boardgame_id, mechanic) VALUES ${values} ON CONFLICT DO NOTHING`,
    });
  }

  // Pontuação de reputação (best-effort: não bloqueia a publicação).
  try {
    await reputation.award({
      userId: ownerId,
      action: "boardgame_created",
      referenceId: boardgame.id,
    });
  } catch (error) {
    console.error("Falha ao pontuar criação de jogo de mesa", error);
  }

  return boardgame;
}

async function update(slug, data) {
  const existing = await database.query({
    text: `SELECT id FROM boardgames WHERE slug = $1`,
    values: [slug],
  });
  const boardgameId = existing.rows[0]?.id;
  if (!boardgameId)
    throw new NotFoundError({
      message: `Jogo de mesa "${slug}" não encontrado.`,
    });

  const updatable = [
    "name",
    "short_description",
    "description",
    "category",
    "stage",
    "player_count_min",
    "player_count_max",
    "play_time_min",
    "play_time_max",
    "age_rating",
    "weight",
    "release_date",
    "website_url",
  ];
  const fields = [];
  const values = [];
  let idx = 1;

  for (const key of updatable) {
    if (key in data) {
      fields.push(`${key} = $${idx++}`);
      values.push(data[key] ?? null);
    }
  }

  // Se o nome mudou, regenera o slug
  let effectiveSlug = slug;
  if (data.name) {
    const newSlug = await generateSlug(data.name.trim());
    if (newSlug !== slug) {
      effectiveSlug = newSlug;
      fields.push(`slug = $${idx++}`);
      values.push(newSlug);
    }
  }

  if (fields.length > 0) {
    values.push(boardgameId);
    await database.query({
      text: `UPDATE boardgames SET ${fields.join(", ")}, updated_at = now() WHERE id = $${idx}`,
      values,
    });
  }

  if (Array.isArray(data.mechanics)) {
    await database.query({
      text: `DELETE FROM boardgame_mechanics WHERE boardgame_id = $1`,
      values: [boardgameId],
    });
    if (data.mechanics.length > 0) {
      const mechValues = data.mechanics.map((m) => `('${boardgameId}', '${m.replaceAll("'", "''")}')`).join(",");
      await database.query({
        text: `INSERT INTO boardgame_mechanics (boardgame_id, mechanic) VALUES ${mechValues} ON CONFLICT DO NOTHING`,
      });
    }
  }

  return findBySlug(effectiveSlug);
}

async function canEdit(boardgameId, user) {
  if (user.features.includes("update:boardgame:others")) return true;
  const result = await database.query({
    text: `SELECT owner_id, owner_org_id FROM boardgames WHERE id = $1`,
    values: [boardgameId],
  });
  if (!result.rows[0]) return false;
  const { owner_id, owner_org_id } = result.rows[0];
  if (owner_id === user.id) return true;
  if (owner_org_id) {
    const membership = await database.query({
      text: `SELECT 1 FROM org_members WHERE org_id = $1 AND member_id = $2 AND status = 'active'`,
      values: [owner_org_id, user.id],
    });
    return membership.rows.length > 0;
  }
  return false;
}

/* =========================================================
 * Exclusão
 * ========================================================= */

/**
 * Remove objetos do Cloudinary e as linhas correspondentes em `uploaded_images`.
 *
 * Mesmo contrato de `game.destroyUploadedImages`: a remoção do objeto é
 * *best-effort*, mas a linha sai de qualquer forma — objeto sem linha continua
 * sendo cobrado e não há mais registro de que ele existe.
 */
async function destroyUploadedImages(imageIds) {
  const ids = imageIds.filter(Boolean);
  if (ids.length === 0) return;

  const imageResult = await database.query({
    text: `SELECT id, public_id, resource_type FROM uploaded_images WHERE id = ANY($1)`,
    values: [ids],
  });

  for (const image of imageResult.rows) {
    try {
      if (image.resource_type === "raw") {
        await uploadFile.destroyPdfFile(image.public_id);
      } else {
        await uploadFile.destroyFile(image.public_id);
      }
    } catch {
      // Objeto já ausente não pode travar a exclusão.
    }
  }

  await database.query({ text: `DELETE FROM uploaded_images WHERE id = ANY($1)`, values: [ids] });
}

/**
 * Exclui o jogo de mesa e o que ele deixa fora do banco.
 *
 * `DELETE FROM boardgames` sozinho já remove os filhos por `ON DELETE CASCADE`
 * (mecânicas, seguidores, mídias, avaliações, curtidas, comentários e os
 * eventos de lançamento que apontam para ele). O que a cascata **não** alcança
 * são três coisas — e é por isso que esta função não é uma linha só:
 *
 * 1. **Capa e banner.** `boardgames.cover_image_id`/`banner_image_id` apontam
 *    para `uploaded_images` com `ON DELETE SET NULL`: apagar o jogo deixaria a
 *    linha desvinculada e o objeto no Cloudinary seguiria sendo cobrado (mesmo
 *    tratamento de `game.deleteGame` e `book.deleteBook`).
 * 2. **Denúncias e moderação.** `target_id` é texto, sem FK: sem apagar as
 *    linhas de `target_type = 'boardgame'`, a fila de moderação apontaria para
 *    um jogo que não existe mais.
 * 3. **Análises.** `content_reviews.content_id` é polimórfico (`content_type` +
 *    UUID) e também não tem FK: a análise continuaria publicada em
 *    `/analises/<slug>` falando de um jogo ausente, com a capa dela ainda no
 *    Cloudinary. As linhas saem **antes** das capas, porque
 *    `cover_image_id` referencia `uploaded_images` sem cascata.
 *
 * As mídias (`boardgame_media`) são URLs externas — vídeo do YouTube, imagem
 * hospedada fora —, então a cascata resolve a linha e não há objeto nosso a
 * apagar.
 */
async function deleteBoardgame(slug) {
  const boardgameResult = await database.query({
    text: `SELECT id, cover_image_id, banner_image_id FROM boardgames WHERE slug = $1`,
    values: [slug],
  });

  if (!boardgameResult.rowCount) {
    throw new NotFoundError({ message: `Jogo de mesa "${slug}" não encontrado.` });
  }

  const { id: boardgameId, cover_image_id, banner_image_id } = boardgameResult.rows[0];

  // 1. Capa e banner: remove do Cloudinary e depois a linha em `uploaded_images`.
  await destroyUploadedImages([cover_image_id, banner_image_id]);

  // 2. Denúncias e ações de moderação: `target_id` é texto, sem FK.
  await database.query({ text: `DELETE FROM reports WHERE target_type = 'boardgame' AND target_id = $1::text`, values: [boardgameId] });
  await database.query({
    text: `DELETE FROM moderation_actions WHERE target_type = 'boardgame' AND target_id = $1::text`,
    values: [boardgameId],
  });

  // 3. Análises do jogo de mesa (e as capas delas).
  const reviewsResult = await database.query({
    text: `SELECT cover_image_id FROM content_reviews WHERE content_type = 'boardgame' AND content_id = $1`,
    values: [boardgameId],
  });

  if (reviewsResult.rowCount > 0) {
    await database.query({
      text: `DELETE FROM content_reviews WHERE content_type = 'boardgame' AND content_id = $1`,
      values: [boardgameId],
    });
    await destroyUploadedImages(reviewsResult.rows.map((review) => review.cover_image_id));
  }

  // 4. A linha do jogo de mesa. Filhos saem por cascata.
  await database.query({ text: `DELETE FROM boardgames WHERE id = $1`, values: [boardgameId] });
}

// eslint-disable-next-line import/no-anonymous-default-export
export default {
  findAll,
  findAllForSitemap,
  findFollowedBy,
  findByOrg,
  findBySlug,
  followBoardgame,
  unfollowBoardgame,
  isFollowing,
  create,
  update,
  canEdit,
  deleteBoardgame,
  generateSlug,
  saveCover,
  saveBanner,
  findMedia,
  addMedia,
  removeMedia,
  createReview,
  updateReview,
  getReviews,
  getUserReview,
  setLikes,
  isLiked,
  getLikesCount,
  createComment,
  getComments,
  getCommentById,
  deleteComment,
  getCommentsCount,
};
