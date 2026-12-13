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

async function findAll({ page = 1, limit = 20, search = "", book_type = "", stage = "", contentRating = "", aiLevel = "", sort = "rating" } = {}) {
  const offset = (page - 1) * limit;
  const filters = [];
  const values = [limit, offset, search, book_type, stage];

  // Ver `game.findAll`: `"none"` é o não classificado; o resto já chega
  // validado por `lib/productFilters.js`.
  if (contentRating === FILTER_NONE) {
    filters.push(`b.content_rating IS NULL`);
  } else if (contentRating) {
    values.push(contentRating);
    filters.push(`b.content_rating = $${values.length}`);
  }

  if (aiLevel === FILTER_NONE) {
    filters.push(`b.ai_level IS NULL`);
  } else if (aiLevel) {
    values.push(Number(aiLevel));
    filters.push(`b.ai_level = $${values.length}`);
  }

  const filterSql = filters.length ? `AND ${filters.join("\n        AND ")}` : "";

  // Ver `game.findAll`: ordem do catálogo (avaliação → completude → seguidores)
  // e `recent` para a leitura antiga. Campos básicos de um livro/quadrinho:
  // capa (enviada ou externa), título, classificação, tipo, uso de IA e resumo.
  const completeness = `(
          (CASE WHEN COALESCE(ui.secure_url, b.cover_url_external) IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN b.title IS NOT NULL AND b.title <> '' THEN 1 ELSE 0 END)
        + (CASE WHEN b.content_rating IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN b.book_type IS NOT NULL AND b.book_type <> '' THEN 1 ELSE 0 END)
        + (CASE WHEN b.ai_level IS NOT NULL THEN 1 ELSE 0 END)
        + (CASE WHEN b.short_description IS NOT NULL OR b.description IS NOT NULL THEN 1 ELSE 0 END)
      )`;

  const orderBy =
    sort === "recent"
      ? "b.created_at DESC, b.id DESC"
      : `avg_rating DESC NULLS LAST, ${completeness} DESC, follower_count DESC, b.created_at DESC, b.id DESC`;

  const result = await database.query({
    text: `
            SELECT
        b.id, b.slug, b.title, b.subtitle, b.short_description,
        b.book_type, b.stage, b.release_date, b.created_at,
        b.isbn, b.publisher, b.edition, b.pages, b.language,
        b.website_url, b.buy_url, b.content_rating, b.ai_level,
        COALESCE(ui.secure_url, b.cover_url_external) AS cover_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        ui_logo.secure_url   AS studio_logo_url,
        COUNT(DISTINCT bf.follower_id) AS follower_count,
        ROUND(AVG(br.rating), 1)       AS avg_rating,
        COUNT(DISTINCT br.id)          AS review_count
      FROM books b
      LEFT JOIN uploaded_images ui      ON ui.id = b.cover_image_id
      LEFT JOIN organizations o         ON o.id = b.owner_org_id
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN book_followers bf       ON bf.book_id = b.id
      LEFT JOIN book_reviews br         ON br.book_id = b.id
      WHERE ($3 = '' OR b.title ILIKE '%' || $3 || '%' OR b.short_description ILIKE '%' || $3 || '%')
        AND ($4 = '' OR b.book_type = $4)
        AND ($5 = '' OR b.stage = $5)
        ${filterSql}
        AND NOT EXISTS (
          SELECT 1
          FROM moderation_actions ma
          WHERE ma.revoked_at IS NULL
            AND (ma.expires_at IS NULL OR ma.expires_at > now())
            AND (
              (ma.target_type = 'book' AND ma.target_id = b.id::text)
              OR (ma.target_type = 'studio' AND ma.target_id = b.owner_org_id::text)
            )
        )
      GROUP BY b.id, ui.secure_url, o.name, o.slug, ui_logo.secure_url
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
 * moderação é repetido aqui para publicação bloqueada — ou de estúdio
 * bloqueado — não virar endereço no sitemap.
 */
async function findAllForSitemap() {
  const result = await database.query({
    text: `
      SELECT b.slug, b.updated_at
      FROM books b
      WHERE NOT EXISTS (
        SELECT 1
        FROM moderation_actions ma
        WHERE ma.revoked_at IS NULL
          AND (ma.expires_at IS NULL OR ma.expires_at > now())
          AND (
            (ma.target_type = 'book' AND ma.target_id = b.id::text)
            OR (ma.target_type = 'studio' AND ma.target_id = b.owner_org_id::text)
          )
      )
      ORDER BY b.updated_at DESC
    `,
  });
  return result.rows;
}

async function findFollowedBy(userId) {
  const result = await database.query({
    text: `
            SELECT
        b.id, b.slug, b.title, b.subtitle, b.short_description,
        b.book_type, b.stage, b.release_date, b.created_at,
        b.isbn, b.publisher, b.edition, b.content_rating, b.ai_level,
        COALESCE(ui.secure_url, b.cover_url_external) AS cover_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        ui_logo.secure_url   AS studio_logo_url,
        COUNT(DISTINCT bf.follower_id) AS follower_count,
        ROUND(AVG(br.rating), 1)       AS avg_rating,
        COUNT(DISTINCT br.id)          AS review_count
      FROM book_followers ubf
      JOIN books b                      ON b.id = ubf.book_id
      LEFT JOIN uploaded_images ui      ON ui.id = b.cover_image_id
      LEFT JOIN organizations o         ON o.id = b.owner_org_id
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN book_followers bf       ON bf.book_id = b.id
      LEFT JOIN book_reviews br         ON br.book_id = b.id
      WHERE ubf.follower_id = $1
      GROUP BY b.id, ui.secure_url, o.name, o.slug, ui_logo.secure_url
      ORDER BY b.created_at DESC
    `,
    values: [userId],
  });
  return result.rows;
}

async function findBySlug(slug) {
  const result = await database.query({
    text: `
            SELECT
        b.*,
        COALESCE(ui.secure_url, b.cover_url_external) AS cover_url,
        COALESCE(ui_pdf.secure_url, b.pdf_url) AS pdf_file_url,
        o.name               AS studio_name,
        o.slug               AS studio_slug,
        o.pitch              AS studio_pitch,
        ui_logo.secure_url   AS studio_logo_url,
        u.username           AS owner_username,
        COUNT(DISTINCT bf.follower_id) AS follower_count,
        ROUND(AVG(br.rating), 1)       AS avg_rating,
        COUNT(DISTINCT br.id)          AS review_count
      FROM books b
      LEFT JOIN uploaded_images ui      ON ui.id = b.cover_image_id
      LEFT JOIN uploaded_images ui_pdf  ON ui_pdf.id = b.pdf_image_id
      LEFT JOIN organizations o         ON o.id = b.owner_org_id
      LEFT JOIN uploaded_images ui_logo ON ui_logo.id = o.img
      LEFT JOIN users u                 ON u.id = b.owner_id
      LEFT JOIN book_followers bf       ON bf.book_id = b.id
      LEFT JOIN book_reviews br         ON br.book_id = b.id
      WHERE b.slug = $1
      GROUP BY b.id, ui.secure_url, ui_pdf.secure_url, o.name, o.slug, o.pitch, ui_logo.secure_url, u.username
    `,
    values: [slug],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({
      message: `Livro/quadrinho "${slug}" não encontrado.`,
    });
  }

  const bookData = result.rows[0];

  const studioBlocked = bookData.owner_org_id ? await moderation.isBlocked("studio", bookData.owner_org_id) : false;
  if ((await moderation.isBlocked("book", bookData.id)) || studioBlocked) {
    throw new NotFoundError({
      message: `Livro/quadrinho "${slug}" não encontrado.`,
    });
  }

  const storePages = await findStorePages(bookData.id);
  return { ...bookData, store_pages: storePages };
}

async function findByOrg(orgId) {
  const result = await database.query({
    text: `
            SELECT
        b.id, b.slug, b.title, b.subtitle, b.short_description,
        b.book_type, b.stage, b.release_date, b.created_at,
        b.isbn, b.publisher, b.edition, b.website_url, b.buy_url, b.pdf_url, b.content_rating,
        b.ai_level, b.ai_level_notes,
        COALESCE(ui.secure_url, b.cover_url_external) AS cover_url,
        COALESCE(ui_pdf.secure_url, b.pdf_url) AS pdf_file_url,
        COUNT(DISTINCT bf.follower_id) AS follower_count,
        ROUND(AVG(br.rating), 1)       AS avg_rating,
        COUNT(DISTINCT br.id)          AS review_count
      FROM books b
      LEFT JOIN uploaded_images ui  ON ui.id = b.cover_image_id
      LEFT JOIN uploaded_images ui_pdf ON ui_pdf.id = b.pdf_image_id
      LEFT JOIN book_followers bf   ON bf.book_id = b.id
      LEFT JOIN book_reviews br     ON br.book_id = b.id
      WHERE b.owner_org_id = $1
      GROUP BY b.id, ui.secure_url, ui_pdf.secure_url
      ORDER BY b.created_at DESC
    `,
    values: [orgId],
  });
  return result.rows;
}

/* =========================================================
 * Create / Update
 * ========================================================= */

async function create(userId, orgId, { title, book_type = "book", stage = "concept" }) {
  if (!title?.trim()) {
    throw new ValidationError({ message: "O título é obrigatório." });
  }
  const slug = await generateSlug(title.trim());

  const result = await database.query({
    text: `
      INSERT INTO books (slug, title, book_type, stage, owner_id, owner_org_id)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `,
    values: [slug, title.trim(), book_type, stage, userId, orgId],
  });

  const book = result.rows[0];

  // Pontuação de reputação (best-effort: não bloqueia a publicação do livro).
  try {
    await reputation.award({
      userId,
      action: "book_created",
      referenceId: book.id,
    });
  } catch (error) {
    console.error("Falha ao pontuar criação de livro", error);
  }

  return book;
}

async function update(slug, body) {
  const allowed = [
    "title",
    "subtitle",
    "short_description",
    "description",
    "book_type",
    "stage",
    "isbn",
    "publisher",
    "edition",
    "pages",
    "language",
    "release_date",
    "website_url",
    "buy_url",
    "cover_url_external",
    "pdf_url",
  ];

  const fields = [];
  const values = [];
  let idx = 1;

  for (const key of allowed) {
    if (key in body) {
      fields.push(`${key} = $${idx++}`);
      values.push(body[key] === "" ? null : body[key]);
    }
  }

  if (fields.length === 0) {
    return findBySlug(slug);
  }

  // Handle slug regeneration if title changed
  let effectiveSlug = slug;
  if (body.title) {
    const newSlug = await generateSlug(body.title.trim(), slug);
    if (newSlug !== slug) {
      effectiveSlug = newSlug;
      fields.push(`slug = $${idx++}`);
      values.push(newSlug);
    }
  }

  fields.push(`updated_at = now()`);
  values.push(slug);

  const result = await database.query({
    text: `UPDATE books SET ${fields.join(", ")} WHERE slug = $${idx} RETURNING *`,
    values,
  });

  if (!result.rows[0]) throw new NotFoundError({ message: "Livro não encontrado." });

  // Atualizar store_pages se fornecido no body (não apenas se array vazio)
  if (Array.isArray(body.store_pages) && body.store_pages.length >= 0) {
    await updateStorePages(result.rows[0].id, body.store_pages);
  }

  return findBySlug(effectiveSlug);
}

/* =========================================================
 * Cover image (uploaded)
 * ========================================================= */

async function saveCover(slug, imageId) {
  await database.query({
    text: `UPDATE books SET cover_image_id = $1, updated_at = now() WHERE slug = $2`,
    values: [imageId, slug],
  });
}

/* =========================================================
 * PDF (uploaded)
 * ========================================================= */

async function savePdf(slug, imageId) {
  await database.query({
    text: `UPDATE books SET pdf_image_id = $1, updated_at = now() WHERE slug = $2`,
    values: [imageId, slug],
  });
}

async function clearPdf(slug) {
  await database.query({
    text: `UPDATE books SET pdf_image_id = NULL, updated_at = now() WHERE slug = $1`,
    values: [slug],
  });
}

/* =========================================================
 * Store Pages
 * ========================================================= */

async function findStoreTypes() {
  const result = await database.query({
    text: `SELECT id, name FROM book_store ORDER BY id`,
  });
  return result.rows;
}

async function findStorePages(bookId) {
  const result = await database.query({
    text: `
      SELECT bsp.id, bsp.page_url, bsp.price, bs.name AS store_name, bsp.store_type_id
      FROM book_store_page bsp
      LEFT JOIN book_store bs ON bs.id = bsp.store_type_id
      WHERE bsp.book_id = $1
      ORDER BY bsp.id
    `,
    values: [bookId],
  });
  return result.rows;
}

async function updateStorePages(bookId, storePages) {
  await database.query({
    text: `DELETE FROM book_store_page WHERE book_id = $1`,
    values: [bookId],
  });

  for (const sp of storePages) {
    if (!sp.store_type_id || !sp.page_url?.trim()) continue;
    await database.query({
      text: `INSERT INTO book_store_page (book_id, store_type_id, page_url, price) VALUES ($1, $2, $3, $4)`,
      values: [bookId, Number(sp.store_type_id), sp.page_url.trim(), sp.price ?? null],
    });
  }
}

/* =========================================================
 * Follow / Unfollow
 * ========================================================= */

async function followBook(bookId, userId) {
  await database.query({
    text: `INSERT INTO book_followers (book_id, follower_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    values: [bookId, userId],
  });
}

async function unfollowBook(bookId, userId) {
  await database.query({
    text: `DELETE FROM book_followers WHERE book_id = $1 AND follower_id = $2`,
    values: [bookId, userId],
  });
}

async function isFollowing(bookId, userId) {
  const result = await database.query({
    text: `SELECT 1 FROM book_followers WHERE book_id = $1 AND follower_id = $2`,
    values: [bookId, userId],
  });
  return result.rows.length > 0;
}

/* =========================================================
 * Permissions
 * ========================================================= */

async function canEdit(bookId, requestUser) {
  if (!requestUser?.id) return false;
  if (requestUser.features?.includes("read:admin")) return true;

  const result = await database.query({
    text: `
            SELECT 1
      FROM books b
      LEFT JOIN org_members om ON om.org_id = b.owner_org_id AND om.member_id = $2 AND om.status = 'active'
      WHERE b.id = $1
        AND (b.owner_id = $2 OR om.member_id IS NOT NULL)
    `,
    values: [bookId, requestUser.id],
  });
  return result.rows.length > 0;
}

/* =========================================================
 * Slug
 * ========================================================= */

async function generateSlug(name, currentSlug = null) {
  return generateUniqueSlug(name, "books", "slug", currentSlug);
}

/* =========================================================
 * Reviews
 * ========================================================= */

async function createReview(bookId, userId, { rating, content = null }) {
  rating = Number(rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new ValidationError({
      message: "A nota deve ser um número inteiro entre 1 e 5.",
    });
  }

  const existing = await database.query({
    text: `SELECT id FROM book_reviews WHERE book_id = $1 AND reviewer_id = $2`,
    values: [bookId, userId],
  });

  if (existing.rows.length > 0) {
    throw new ValidationError({
      message: "Você já avaliou este livro/quadrinho. Use PATCH para editar.",
    });
  }

  const result = await database.query({
    text: `
      INSERT INTO book_reviews (book_id, reviewer_id, rating, content)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    `,
    values: [bookId, userId, rating, content],
  });

  await notifyOrgReview(bookId, userId);

  return result.rows[0];

  async function notifyOrgReview(bookId, userId) {
    const book = await database.query({
      text: `SELECT owner_org_id, title, slug FROM books WHERE id = $1`,
      values: [bookId],
    });
    const bookRow = book.rows[0];
    if (!bookRow?.owner_org_id) return;

    await notification.createOrgNotification({
      org_id: bookRow.owner_org_id,
      type: "org_book_reviewed",
      source_user_id: userId,
      resource_type: "book",
      resource_id: bookRow.slug,
      subject_title: bookRow.title,
    });
  }
}

async function updateReview(reviewId, userId, { rating, content }) {
  const existing = await database.query({
    text: `SELECT * FROM book_reviews WHERE id = $1`,
    values: [reviewId],
  });

  if (existing.rows.length === 0) {
    throw new NotFoundError({ message: "Avaliação não encontrada." });
  }

  if (existing.rows[0].reviewer_id !== userId) {
    throw new ForbiddenError({
      message: "Você não pode editar a avaliação de outro usuário.",
    });
  }

  const fields = [];
  const values = [];
  let idx = 1;

  if (rating != null) {
    const r = Number(rating);
    if (!Number.isInteger(r) || r < 1 || r > 5) {
      throw new ValidationError({
        message: "A nota deve ser um número inteiro entre 1 e 5.",
      });
    }
    fields.push(`rating = $${idx++}`);
    values.push(r);
  }

  if (content !== undefined) {
    fields.push(`content = $${idx++}`);
    values.push(content);
  }

  if (fields.length === 0) {
    return existing.rows[0];
  }

  fields.push(`updated_at = now()`);
  values.push(reviewId);

  const result = await database.query({
    text: `UPDATE book_reviews SET ${fields.join(", ")} WHERE id = $${idx} RETURNING *`,
    values,
  });
  return result.rows[0];
}

async function getReviews(bookId, { page = 1, limit = 10 } = {}) {
  const offset = (page - 1) * limit;
  const result = await database.query({
    text: `
      SELECT
        br.id, br.rating, br.content, br.created_at, br.updated_at,
        u.username,
        u.resumo AS display_name,
        ui.secure_url AS avatar_url
      FROM book_reviews br
      JOIN users u ON u.id = br.reviewer_id
      LEFT JOIN uploaded_images ui ON ui.id = u.avatar_image
      WHERE br.book_id = $1
      ORDER BY br.created_at DESC
      LIMIT $2 OFFSET $3
    `,
    values: [bookId, limit, offset],
  });
  return result.rows;
}

async function getUserReview(bookId, userId) {
  const result = await database.query({
    text: `SELECT * FROM book_reviews WHERE book_id = $1 AND reviewer_id = $2`,
    values: [bookId, userId],
  });
  return result.rows[0] || null;
}

/* =========================================================
 * Curtidas
 * ========================================================= */

async function setLikes(bookId, userId, liked) {
  const book = await database.query({
    text: `SELECT owner_org_id, title, slug FROM books WHERE id = $1`,
    values: [bookId],
  });
  if (!book.rows[0]) throw new NotFoundError({ message: "Livro/quadrinho não encontrado." });
  const bookRow = book.rows[0];

  const { rowCount } = await database.query({
    text: `SELECT 1 FROM book_likes WHERE book_id = $1 AND user_id = $2`,
    values: [bookId, userId],
  });

  const alreadyLiked = rowCount > 0;
  const shouldLike = liked === undefined ? !alreadyLiked : liked;

  if (shouldLike && !alreadyLiked) {
    await database.query({
      text: `INSERT INTO book_likes (book_id, user_id) VALUES ($1, $2)`,
      values: [bookId, userId],
    });

    if (bookRow.owner_org_id) {
      await notification.createOrgNotification({
        org_id: bookRow.owner_org_id,
        type: "org_book_liked",
        source_user_id: userId,
        resource_type: "book",
        resource_id: bookRow.slug,
        subject_title: bookRow.title,
      });
    }

    return { liked: true, action: "created" };
  }

  if (!shouldLike && alreadyLiked) {
    await database.query({
      text: `DELETE FROM book_likes WHERE book_id = $1 AND user_id = $2`,
      values: [bookId, userId],
    });
    return { liked: false, action: "removed" };
  }

  return { liked: alreadyLiked, action: "noop" };
}

async function isLiked(bookId, userId) {
  if (!userId) return false;
  const result = await database.query({
    text: `SELECT 1 FROM book_likes WHERE book_id = $1 AND user_id = $2`,
    values: [bookId, userId],
  });
  return result.rowCount > 0;
}

async function getLikesCount(bookId) {
  const result = await database.query({
    text: `SELECT COUNT(*)::int AS count FROM book_likes WHERE book_id = $1`,
    values: [bookId],
  });
  return result.rows[0].count;
}

/* =========================================================
 * Comentários
 * ========================================================= */

async function createComment(bookId, userId, content) {
  const book = await database.query({
    text: `SELECT owner_org_id, title, slug FROM books WHERE id = $1`,
    values: [bookId],
  });
  if (!book.rows[0]) throw new NotFoundError({ message: "Livro/quadrinho não encontrado." });
  const bookRow = book.rows[0];

  const result = await database.query({
    text: `INSERT INTO book_comments (book_id, author_id, content) VALUES ($1, $2, $3) RETURNING *`,
    values: [bookId, userId, content],
  });

  if (bookRow.owner_org_id) {
    await notification.createOrgNotification({
      org_id: bookRow.owner_org_id,
      type: "org_book_commented",
      source_user_id: userId,
      resource_type: "book",
      resource_id: bookRow.slug,
      subject_title: bookRow.title,
    });
  }

  return result.rows[0];
}

async function getComments(bookId, userId) {
  const result = await database.query({
    text: `
      SELECT
        c.id,
        c.book_id,
        c.created_at,
        c.content,
        u.username AS author_username,
        uui.secure_url AS author_avatar_image,
        (c.author_id = $2) AS is_current_user
      FROM book_comments c
      INNER JOIN users u ON u.id = c.author_id
      LEFT JOIN uploaded_images uui ON uui.id = u.avatar_image
      WHERE c.book_id = $1
      ORDER BY c.created_at DESC
    `,
    values: [bookId, userId || null],
  });
  return result.rows;
}

async function getCommentById(commentId, userId) {
  const result = await database.query({
    text: `
      SELECT
        c.id,
        c.book_id,
        c.created_at,
        c.content,
        u.username AS author_username,
        uui.secure_url AS author_avatar_image,
        (c.author_id = $2) AS is_current_user
      FROM book_comments c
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
    text: `DELETE FROM book_comments WHERE id = $1`,
    values: [commentId],
  });
}

async function getCommentsCount(bookId) {
  const result = await database.query({
    text: `SELECT COUNT(*)::int AS count FROM book_comments WHERE book_id = $1`,
    values: [bookId],
  });
  return result.rows[0].count;
}

/* =========================================================
 * Delete
 * ========================================================= */

async function deleteBook(slug) {
  // Busca o livro e suas imagens associadas
  const bookResult = await database.query({
    text: `
      SELECT id, cover_image_id, pdf_image_id
      FROM books
      WHERE slug = $1
    `,
    values: [slug],
  });

  if (!bookResult.rowCount) {
    throw new NotFoundError({
      message: "Livro/quadrinho não encontrado.",
    });
  }

  const { id: bookId, cover_image_id, pdf_image_id } = bookResult.rows[0];

  // Busca public_id e resource_type das imagens para deletar do Cloudinary
  const imageIds = [cover_image_id, pdf_image_id].filter(Boolean);
  let imageRecords = [];
  if (imageIds.length > 0) {
    const imgResult = await database.query({
      text: `SELECT id, public_id, resource_type FROM uploaded_images WHERE id = ANY($1)`,
      values: [imageIds],
    });
    imageRecords = imgResult.rows;
  }

  // Deleta imagens do Cloudinary (respeita resource_type)
  for (const img of imageRecords) {
    try {
      if (img.resource_type === "raw") {
        await uploadFile.destroyPdfFile(img.public_id);
      } else {
        await uploadFile.destroyFile(img.public_id);
      }
    } catch {
      // Ignora falha de deleção no Cloudinary (arquivo pode já não existir)
    }
  }

  // Deleta registros de uploaded_images
  for (const imgId of imageIds) {
    await database.query({
      text: `DELETE FROM uploaded_images WHERE id = $1`,
      values: [imgId],
    });
  }

  // Deleta dados relacionados
  await database.query({ text: `DELETE FROM book_store_page WHERE book_id = $1`, values: [bookId] });
  await database.query({ text: `DELETE FROM book_followers WHERE book_id = $1`, values: [bookId] });
  await database.query({ text: `DELETE FROM book_reviews WHERE book_id = $1`, values: [bookId] });

  // Deleta o livro
  await database.query({
    text: `DELETE FROM books WHERE id = $1`,
    values: [bookId],
  });
}

const book = {
  findAll,
  findAllForSitemap,
  findFollowedBy,
  findBySlug,
  findByOrg,
  create,
  update,
  saveCover,
  savePdf,
  clearPdf,
  findStoreTypes,
  followBook,
  unfollowBook,
  isFollowing,
  canEdit,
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
  deleteBook,
};

export default book;
