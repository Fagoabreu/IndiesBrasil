import database from "infra/database";
import { NotFoundError, ValidationError, ForbiddenError } from "infra/errors.js";
import { generateUniqueSlug } from "lib/slug";
import {
  JAM_PHASE,
  jamPhase,
  canSubmitEntry,
  canVote,
  showsResults,
  canEditWindows,
  rankEntries,
  validateJamWindows,
  buildResultsPost,
  JAM_WINDOW_FIELDS,
} from "lib/gameJam";
import event from "./event.js";
import game from "./game.js";
import post from "./post.js";

/**
 * Game jams: sistema de submissão, votação e ranking de um evento `game_jam`.
 *
 * A jam **pende de um evento** (ver a migration): a agenda já guarda título,
 * data, banner e quem organiza. O que este model acrescenta é o prazo de
 * inscrição, o tema, as regras, as inscrições e os votos.
 *
 * Três invariantes que valem para todo caminho de escrita — rota, script ou
 * chamada interna —, porque são aplicadas aqui e não na rota:
 *
 *  1. **quem organiza o evento organiza a jam** (`event.canManageEvent`:
 *     criador ou equipe do estúdio), reusado em vez de recriado;
 *  2. **prazo fechado não recebe inscrição nem voto** — a fase é derivada dos
 *     prazos, nunca lida de uma coluna que alguém precisaria virar;
 *  3. **o próprio jogo não vota em si mesmo**: votar exige *não* poder editar a
 *     entrada, que é o inverso da regra de inscrever.
 */

const SELECT_JAM = `
  SELECT
    j.*,
    o.name AS org_name,
    o.slug AS org_slug,
    e.title AS event_title,
    e.status AS event_status,
    e.visibility AS event_visibility,
    e.created_by AS event_created_by,
    e.organization_id AS event_organization_id,
    e.starts_at AS event_starts_at,
    e.ends_at AS event_ends_at,
    e.location_name AS event_location_name,
    e.is_online AS event_is_online,
    COALESCE(ui.secure_url, e.banner_external_url) AS banner_url,
    (
      SELECT COUNT(*)::int FROM game_jam_entries ge WHERE ge.jam_id = j.id
    ) AS entries_count
  FROM game_jams j
  JOIN events e             ON e.id = j.event_id
  LEFT JOIN organizations o ON o.id = j.organization_id
  LEFT JOIN uploaded_images ui ON ui.id = e.banner_image_id
`;

/* =========================================================
 * Leitura
 * ========================================================= */

/**
 * Jams públicas, mais recentes primeiro.
 *
 * Não pagina de propósito: uma jam é um evento raro (duas ou três por ano, na
 * escala da comunidade) e a lista inteira cabe numa tela. O teto existe para o
 * dia em que isso deixar de ser verdade — e aí a paginação entra com dado real,
 * não com suposição.
 *
 * Só evento publicado e público entra na lista: jam de evento em rascunho ou
 * privado não é assunto de visitante.
 */
async function findAll({ limit = 60 } = {}) {
  const result = await database.query({
    text: `
      ${SELECT_JAM}
      WHERE e.status = 'published'
        AND e.visibility = 'public'
      ORDER BY j.submissions_close_at DESC
      LIMIT $1
    `,
    values: [limit],
  });

  return result.rows.map(withPhase);
}

/**
 * Lista para o sitemap: só o endereço (`slug`) e quando mudou.
 *
 * Mesmo filtro de `findAll` — evento publicado e público —, porque é o mesmo
 * filtro de `findBySlug`: para os demais a página da jam responde 404. Anunciar
 * endereço que responde 404 é o soft 404 que o Search Console cobra.
 *
 * Sem `LIMIT`: o teto de 60 de `findAll` é da tela, não do sitemap. Uma jam fora
 * da lista continuaria existindo, e continuar de fora do sitemap é justamente
 * o defeito que esta função corrige.
 */
async function findAllForSitemap() {
  const result = await database.query({
    text: `
      SELECT j.slug, j.updated_at
      FROM game_jams j
      JOIN events e ON e.id = j.event_id
      WHERE e.status = 'published'
        AND e.visibility = 'public'
      ORDER BY j.updated_at DESC
    `,
  });

  return result.rows;
}

/**
 * A jam de um evento, para a página da agenda anunciar (ou oferecer) o sistema.
 *
 * Devolve `null` quando o evento não tem jam: é pergunta de sim/não na página do
 * evento, não um erro.
 */
async function findByEventId(eventId) {
  const result = await database.query({
    text: `
      SELECT j.id, j.slug, j.theme, j.cancelled_at,
             j.submissions_open_at, j.submissions_close_at, j.voting_close_at
      FROM game_jams j
      WHERE j.event_id = $1
    `,
    values: [eventId],
  });

  if (result.rowCount === 0) return null;

  return withPhase(result.rows[0]);
}

/**
 * Página da jam: configuração, inscrições e o voto do visitante.
 *
 * `userId` é opcional (a rota e a página chamam com e sem sessão). O que só
 * existe quando ele vem: `can_manage` e `my_vote_entry_id`.
 */
async function findBySlug(slug, { userId = null } = {}) {
  const jam = await findRowBySlug(slug);
  const isManager = await canManage(jam, userId);

  // Evento em rascunho ou privado esconde a jam de quem não organiza. É a mesma
  // escolha do resto do projeto: negar é 404, não 403 (ver models/conversation).
  if (!isManager && (jam.event_status !== "published" || jam.event_visibility === "private")) {
    throw new NotFoundError({
      message: "Game jam não encontrada.",
      action: "Verifique o endereço ou veja a lista de game jams.",
    });
  }

  const phase = jamPhase(jam);
  const entries = await findEntries(jam.id, { withVotes: showsResults(phase) });

  return {
    ...withPhase(jam),
    can_manage: isManager,
    my_vote_entry_id: await findMyVote(jam.id, userId),
    entries: showsResults(phase) ? rankEntries(entries) : entries,
  };
}

/**
 * Inscrições da jam, com os campos que o card do jogo já sabe desenhar.
 *
 * `withVotes` é o freio do resultado: fora da fase de resultado a contagem de
 * votos nem sai do banco. O `LEFT JOIN LATERAL` evita uma consulta por entrada e
 * devolve a contagem como número, não como string (`COUNT` é `bigint`).
 */
async function findEntries(jamId, { withVotes = false } = {}) {
  const result = await database.query({
    text: `
      SELECT
        en.id,
        en.created_at AS submitted_at,
        g.id          AS game_id,
        g.slug        AS game_slug,
        g.name        AS game_name,
        g.short_description,
        g.stage,
        COALESCE(ui_b.secure_url, ui_c.secure_url) AS image_url,
        u.username    AS submitted_by_username,
        ${withVotes ? "votes.count" : "0"}::int AS vote_count
      FROM game_jam_entries en
      JOIN games g                   ON g.id = en.game_id
      LEFT JOIN uploaded_images ui_b ON ui_b.id = g.banner_image_id
      LEFT JOIN uploaded_images ui_c ON ui_c.id = g.cover_image_id
      LEFT JOIN users u              ON u.id = en.submitted_by
      ${
        withVotes
          ? `LEFT JOIN LATERAL (
               SELECT COUNT(*)::int AS count FROM game_jam_votes v WHERE v.entry_id = en.id
             ) votes ON true`
          : ""
      }
      WHERE en.jam_id = $1
        -- Jogo bloqueado pela moderação some da jam, mas a inscrição continua
        -- gravada: desbloquear devolve o jogo ao lugar dele. Mesmo critério de
        -- game.findAll (alvo no jogo ou no estúdio dono).
        AND NOT EXISTS (
          SELECT 1
          FROM moderation_actions ma
          WHERE ma.revoked_at IS NULL
            AND (ma.expires_at IS NULL OR ma.expires_at > now())
            AND (
              (ma.target_type = 'game' AND ma.target_id = g.id::text)
              OR (ma.target_type = 'studio' AND ma.target_id = g.owner_org_id::text)
            )
        )
      ORDER BY en.created_at ASC, g.name ASC
    `,
    values: [jamId],
  });

  return result.rows;
}

/** A entrada em que a pessoa votou (ou `null`). */
async function findMyVote(jamId, userId) {
  if (!userId) return null;

  const result = await database.query({
    text: `SELECT entry_id FROM game_jam_votes WHERE jam_id = $1 AND user_id = $2`,
    values: [jamId, userId],
  });

  return result.rows[0]?.entry_id ?? null;
}

function withPhase(jam) {
  return { ...jam, phase: jamPhase(jam) };
}

/* =========================================================
 * Permissões
 * ========================================================= */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Quem organiza a jam é quem organiza o evento.
 *
 * Reusa `event.canManageEvent` de propósito: criador do evento **ou** equipe do
 * estúdio organizador (dono, admin e membro ativo). Uma segunda cópia da regra
 * divergiria na primeira vez que a permissão de evento mudasse — e o sintoma
 * seria alguém que consegue editar o evento mas não a jam que pende dele.
 */
async function canManage(jam, userId) {
  if (!userId) return false;

  return event.canManageEvent({ created_by: jam.event_created_by, organization_id: jam.event_organization_id }, userId);
}

async function assertCanManage(jam, userId) {
  if (!(await canManage(jam, userId))) {
    throw new ForbiddenError({
      message: "Apenas quem organiza o evento pode mexer na game jam.",
      action: "Peça a quem criou o evento ou à equipe do estúdio organizador.",
    });
  }
}

async function findRowBySlug(slug) {
  const result = await database.query({
    text: `${SELECT_JAM} WHERE j.slug = $1`,
    values: [slug],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({
      message: "Game jam não encontrada.",
      action: "Verifique o endereço ou veja a lista de game jams.",
    });
  }

  return result.rows[0];
}

/* =========================================================
 * Escrita — configuração da jam
 * ========================================================= */

/**
 * O evento que vai sediar a jam.
 *
 * A recusa por tipo é a que impede a jam de nascer num evento qualquer: sem ela
 * o organizador de um lançamento poderia criar uma jam dentro dele e a agenda
 * mostraria dois tipos de coisa no mesmo cartão.
 */
async function loadEventForJam(eventId) {
  if (!UUID_PATTERN.test(String(eventId ?? ""))) {
    throw new ValidationError({
      message: "Informe o evento que vai sediar a jam.",
      action: "Escolha um evento do tipo Game Jam da agenda.",
    });
  }

  const result = await database.query({
    text: `
      SELECT id, title, slug, event_type, status, visibility, created_by, organization_id
      FROM events
      WHERE id = $1
    `,
    values: [eventId],
  });

  const row = result.rows[0];

  if (!row) {
    throw new NotFoundError({
      message: "Evento não encontrado.",
      action: "Verifique a agenda antes de ativar a jam.",
    });
  }

  if (row.event_type !== "game_jam") {
    throw new ValidationError({
      message: "Só um evento do tipo Game Jam pode receber o sistema de jam.",
      action: "Edite o evento e mude o tipo para Game Jam antes de ativar a jam.",
    });
  }

  if (row.status === "cancelled") {
    throw new ValidationError({
      message: "Um evento cancelado não pode receber uma game jam.",
      action: "Reative o evento na agenda antes de ativar a jam.",
    });
  }

  return row;
}

function normalizeTheme(value) {
  const theme = String(value ?? "").trim();

  if (!theme) {
    throw new ValidationError({
      message: "Informe o tema da jam.",
      action: "O tema é o que os participantes leem primeiro — é a proposta da jam.",
    });
  }

  if (theme.length > 160) {
    throw new ValidationError({
      message: "O tema pode ter no máximo 160 caracteres.",
    });
  }

  return theme;
}

function textOrNull(value) {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

/**
 * Ativa o sistema de jam num evento existente.
 *
 * Uma jam por evento (índice único): a segunda tentativa recebe 400 dizendo onde
 * está a jam que já existe, em vez de estourar violação de unicidade em 500.
 */
async function create(userId, data = {}) {
  const eventRow = await loadEventForJam(data.event_id);

  if (!(await event.canManageEvent(eventRow, userId))) {
    throw new ForbiddenError({
      message: "Apenas quem organiza o evento pode ativar a game jam.",
      action: "Peça a quem criou o evento ou à equipe do estúdio organizador.",
    });
  }

  const taken = await database.query({
    text: `SELECT slug FROM game_jams WHERE event_id = $1`,
    values: [eventRow.id],
  });

  if (taken.rowCount > 0) {
    throw new ValidationError({
      message: "Este evento já tem uma game jam.",
      action: `A jam existente está em /game-jams/${taken.rows[0].slug}.`,
    });
  }

  const theme = normalizeTheme(data.theme);
  const windows = validateJamWindows(data);
  const slug = await generateUniqueSlug(`${eventRow.title} ${theme}`, "game_jams", "slug", null, 120);

  const result = await database.query({
    text: `
      INSERT INTO game_jams
        (slug, event_id, organization_id, created_by, theme, description, rules,
         submissions_open_at, submissions_close_at, voting_close_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `,
    values: [
      slug,
      eventRow.id,
      eventRow.organization_id,
      userId,
      theme,
      textOrNull(data.description),
      textOrNull(data.rules),
      windows.submissions_open_at,
      windows.submissions_close_at,
      windows.voting_close_at,
    ],
  });

  return withPhase(result.rows[0]);
}

/**
 * Edita tema, descrição, regras e prazos.
 *
 * Prazos param de mudar quando as inscrições fecham: mexer neles depois disso
 * mudaria a regra no meio do jogo — quem não inscreveu já perdeu a chance. Tema
 * e regras continuam editáveis (até o cancelamento), porque corrigir um texto
 * errado não muda o resultado de ninguém.
 */
async function update(slug, userId, data = {}) {
  const jam = await findRowBySlug(slug);
  await assertCanManage(jam, userId);

  const phase = jamPhase(jam);

  if (phase === "cancelled") {
    throw new ValidationError({
      message: "Uma jam cancelada não pode ser editada.",
      action: "Se a jam voltou atrás, crie outra para o mesmo evento.",
    });
  }

  const sets = [];
  const values = [];

  function push(column, value) {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  }

  if ("theme" in data) push("theme", normalizeTheme(data.theme));
  if ("description" in data) push("description", textOrNull(data.description));
  if ("rules" in data) push("rules", textOrNull(data.rules));

  const wantsWindows = JAM_WINDOW_FIELDS.some((field) => field in data);

  if (wantsWindows) {
    if (!canEditWindows(phase)) {
      throw new ValidationError({
        message: "Os prazos não podem mais ser alterados: as inscrições já fecharam.",
        action: "Prazos só mudam até o fecho das inscrições, para não mudar a regra no meio da jam.",
      });
    }

    const windows = validateJamWindows({ ...jam, ...data });

    for (const field of JAM_WINDOW_FIELDS) push(field, windows[field]);
  }

  if (sets.length === 0) {
    throw new ValidationError({
      message: "Nada para atualizar.",
      action: "Envie tema, descrição, regras ou os três prazos.",
    });
  }

  values.push(jam.id);

  const result = await database.query({
    text: `
      UPDATE game_jams
      SET ${sets.join(", ")}, updated_at = now()
      WHERE id = $${values.length}
      RETURNING *
    `,
    values,
  });

  return withPhase(result.rows[0]);
}

/**
 * Cancela a jam sem apagar nada.
 *
 * As inscrições e os votos continuam gravados (`cancelled_at` só muda a fase):
 * apagar o histórico de quem participou não desfaz a jam, só esconde o que
 * aconteceu. O ranking desaparece junto, porque resultado de jam cancelada não
 * é resultado.
 */
async function cancel(slug, userId) {
  const jam = await findRowBySlug(slug);
  await assertCanManage(jam, userId);

  if (jam.cancelled_at) return withPhase(jam);

  if (jamPhase(jam) === "results") {
    throw new ValidationError({
      message: "A jam já terminou e o resultado está publicado.",
      action: "Cancelar apagaria o ranking. Corrija o tema e as regras se a informação estiver errada.",
    });
  }

  const result = await database.query({
    text: `UPDATE game_jams SET cancelled_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
    values: [jam.id],
  });

  return withPhase(result.rows[0]);
}

/* =========================================================
 * Escrita — inscrições
 * ========================================================= */

/**
 * Jogo que pode ser inscrito: existe e não está bloqueado pela moderação.
 *
 * Jogo bloqueado responde 404, e não 403: negar dizendo "existe, mas está
 * bloqueado" é a informação que a moderação quis esconder (mesmo critério de
 * `game.findAll`, que some com ele da listagem).
 */
async function findGameForEntry(gameSlug) {
  const result = await database.query({
    text: `
      SELECT g.id, g.slug, g.name, g.owner_id, g.owner_org_id
      FROM games g
      WHERE g.slug = $1
        AND NOT EXISTS (
          SELECT 1
          FROM moderation_actions ma
          WHERE ma.revoked_at IS NULL
            AND (ma.expires_at IS NULL OR ma.expires_at > now())
            AND (
              (ma.target_type = 'game' AND ma.target_id = g.id::text)
              OR (ma.target_type = 'studio' AND ma.target_id = g.owner_org_id::text)
            )
        )
    `,
    values: [gameSlug],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({
      message: "Jogo não encontrado.",
      action: "Verifique se o jogo está publicado e sem bloqueio de moderação.",
    });
  }

  return result.rows[0];
}

/**
 * Inscreve um jogo na jam.
 *
 * Inscrever é ato de quem **administra** o jogo (`game.canEdit`: criador ou
 * admin do estúdio dono), não de qualquer membro: colocar a obra de outro na jam
 * em nome dele seria decidir por ele.
 */
async function submitEntry(slug, userId, gameSlug) {
  const jam = await findRowBySlug(slug);
  const phase = jamPhase(jam);

  if (!canSubmitEntry(phase)) {
    throw new ValidationError({
      message: phase === "scheduled" ? "As inscrições ainda não abriram." : "As inscrições estão fechadas.",
      action: phase === "scheduled" ? "A data de abertura está na página da jam." : "Só é possível inscrever um jogo durante o prazo de submissão.",
    });
  }

  const gameRow = await findGameForEntry(gameSlug);

  if (!(await game.canEdit(gameRow, userId))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode inscrevê-lo.",
      action: "Peça a inscrição a quem criou o jogo ou à equipe do estúdio dono.",
    });
  }

  const result = await database.query({
    text: `
      INSERT INTO game_jam_entries (jam_id, game_id, submitted_by)
      VALUES ($1, $2, $3)
      ON CONFLICT (jam_id, game_id) DO NOTHING
      RETURNING id, jam_id, game_id, submitted_by, created_at
    `,
    values: [jam.id, gameRow.id, userId],
  });

  if (result.rowCount === 0) {
    throw new ValidationError({
      message: "Este jogo já está inscrito nesta jam.",
      action: "Cada jogo entra uma vez só.",
    });
  }

  return result.rows[0];
}

/**
 * Retira a inscrição.
 *
 * Só durante o prazo de submissão: depois do fecho, a entrada já faz parte da
 * votação e sair dela mudaria o conjunto que as pessoas estão avaliando.
 */
async function withdrawEntry(slug, userId, gameSlug) {
  const jam = await findRowBySlug(slug);

  if (!canSubmitEntry(jamPhase(jam))) {
    throw new ValidationError({
      message: "Só é possível retirar a inscrição durante o prazo de submissão.",
      action: "Depois do fecho das inscrições, a entrada faz parte da votação.",
    });
  }

  const gameRow = await findGameForEntry(gameSlug);

  if (!(await game.canEdit(gameRow, userId))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode retirá-lo da jam.",
    });
  }

  const result = await database.query({
    text: `DELETE FROM game_jam_entries WHERE jam_id = $1 AND game_id = $2 RETURNING id`,
    values: [jam.id, gameRow.id],
  });

  if (result.rowCount === 0) {
    throw new NotFoundError({ message: "Este jogo não está inscrito nesta jam." });
  }
}

/**
 * Jogos que a pessoa pode inscrever nesta jam.
 *
 * Espelha `game.canEdit` **em SQL** (criador do jogo ou admin ativo do estúdio
 * dono) porque o formulário precisa da lista antes de existir um pedido de
 * inscrição. A garantia continua sendo a checagem de `submitEntry`, que usa a
 * função do model de jogo: divergir aqui só esconderia um jogo da lista, nunca
 * abriria uma inscrição indevida.
 */
async function findSubmittableGames(slug, userId) {
  const jam = await findRowBySlug(slug);

  if (!canSubmitEntry(jamPhase(jam))) return [];

  const result = await database.query({
    text: `
      SELECT g.slug, g.name
      FROM games g
      WHERE NOT EXISTS (
          SELECT 1 FROM game_jam_entries en
          WHERE en.jam_id = $1 AND en.game_id = g.id
        )
        AND (
          g.owner_id = $2
          OR EXISTS (
            SELECT 1
            FROM org_roles r
            JOIN org_members m
              ON m.org_id = r.org_id
             AND m.member_id = r.member_id
             AND m.status = 'active'
            WHERE r.org_id = g.owner_org_id
              AND r.member_id = $2
              AND r.role = 'admin'
          )
        )
      ORDER BY g.name
    `,
    values: [jam.id, userId],
  });

  return result.rows;
}

/* =========================================================
 * Escrita — votos
 * ========================================================= */

async function findEntryByGameSlug(jamId, gameSlug) {
  const result = await database.query({
    text: `
      SELECT en.id, g.owner_id, g.owner_org_id
      FROM game_jam_entries en
      JOIN games g ON g.id = en.game_id
      WHERE en.jam_id = $1 AND g.slug = $2
    `,
    values: [jamId, gameSlug],
  });

  return result.rows[0] ?? null;
}

/**
 * Vota num jogo (ou troca o voto).
 *
 * Um voto por pessoa por jam — o `ON CONFLICT` reescreve a mesma linha, então
 * "trocar o voto" não acumula. O voto no próprio jogo é recusado: com um voto
 * por pessoa, auto-voto seria o único jeito de inflar o resultado sem ajuda.
 */
async function castVote(slug, userId, gameSlug) {
  const jam = await findRowBySlug(slug);

  if (!canVote(jamPhase(jam))) {
    throw new ValidationError({
      message: "A votação não está aberta.",
      action: "Votos entram entre o fecho das inscrições e o fecho da votação.",
    });
  }

  const entry = await findEntryByGameSlug(jam.id, gameSlug);

  if (!entry) {
    throw new NotFoundError({
      message: "Este jogo não está inscrito nesta jam.",
      action: "Veja as entradas na página da jam.",
    });
  }

  if (await game.canEdit({ owner_id: entry.owner_id, owner_org_id: entry.owner_org_id }, userId)) {
    throw new ForbiddenError({
      message: "Não é possível votar no próprio jogo.",
      action: "Escolha outra entrada da jam.",
    });
  }

  const result = await database.query({
    text: `
      INSERT INTO game_jam_votes (jam_id, entry_id, user_id)
      VALUES ($1, $2, $3)
      ON CONFLICT (jam_id, user_id) DO UPDATE
        SET entry_id = EXCLUDED.entry_id, updated_at = now()
      RETURNING entry_id
    `,
    values: [jam.id, entry.id, userId],
  });

  return { entry_id: result.rows[0].entry_id };
}

/** Desfaz o voto. Só durante a votação, pela mesma razão de `castVote`. */
async function clearVote(slug, userId) {
  const jam = await findRowBySlug(slug);

  if (!canVote(jamPhase(jam))) {
    throw new ValidationError({
      message: "A votação não está aberta.",
      action: "O voto só pode ser retirado enquanto a votação estiver aberta.",
    });
  }

  await database.query({
    text: `DELETE FROM game_jam_votes WHERE jam_id = $1 AND user_id = $2`,
    values: [jam.id, userId],
  });
}

/* =========================================================
 * Escrita — anúncio do resultado no feed
 * ========================================================= */

/**
 * Publica o resultado da jam como post no feed.
 *
 * Quem organiza decide *quando* anunciar, e não o relógio: a fase `results`
 * começa sozinha quando a votação fecha, mas o anúncio é ato de comunicação —
 * pode esperar a apuração de um empate, uma premiação ao vivo ou o texto do
 * organizador. Um post automático no minuto do fecho seria notícia velha por
 * definição.
 *
 * As recusas, na ordem em que importam:
 *
 *  - **cancelada** não tem resultado (o ranking já sumiu da página);
 *  - **votação aberta** não anuncia parcial: a jam esconde a contagem durante a
 *    votação de propósito (`showsResults`), e o post faria o contrário;
 *  - **sem inscrição** não tem ranking — `buildResultsPost` recusa por último,
 *    para a regra do texto morar num lugar só.
 *
 * Publicar de novo **não duplica**: se já existe post, devolve o mesmo id com
 * `created: false` (a rota responde 200 em vez de 201). O `UPDATE` condicional é
 * o que sustenta isso com dois cliques simultâneos: quem perde a corrida apaga o
 * post que acabou de criar. A pontuação de reputação desse post perdido não é
 * revertida — é o custo de dois cliques no mesmo segundo, e revertê-la exigiria
 * uma transação em volta de `post.create`, que abre a dele.
 *
 * @returns {Promise<{post_id: string, created: boolean}>}
 */
async function publishResults(slug, userId) {
  const jam = await findRowBySlug(slug);
  await assertCanManage(jam, userId);

  const phase = jamPhase(jam);

  if (phase === JAM_PHASE.cancelled) {
    throw new ValidationError({
      message: "Uma jam cancelada não tem resultado para publicar.",
      action: "As inscrições e os votos ficaram gravados, mas o ranking não é resultado.",
    });
  }

  if (!showsResults(phase)) {
    throw new ValidationError({
      message: "O resultado só pode ser anunciado depois do fim da votação.",
      action: "Enquanto a votação estiver aberta a contagem é parcial — e a jam esconde a parcial de propósito.",
    });
  }

  if (jam.results_post_id) return { post_id: jam.results_post_id, created: false };

  const entries = await findEntries(jam.id, { withVotes: true });
  const content = buildResultsPost({ jam, entries });

  const created = await post.create({
    author_id: userId,
    organization_id: jam.organization_id ?? null,
    event_id: jam.event_id,
    content,
  });

  const claimed = await database.query({
    text: `
      UPDATE game_jams
      SET results_post_id = $1, updated_at = now()
      WHERE id = $2 AND results_post_id IS NULL
      RETURNING results_post_id
    `,
    values: [created.id, jam.id],
  });

  if (claimed.rowCount === 1) return { post_id: created.id, created: true };

  // Outra requisição publicou primeiro: este post seria o segundo anúncio da
  // mesma lista. Sai do feed em vez de ficar como duplicata.
  await post.deleteById(created.id);

  const current = await database.query({
    text: "SELECT results_post_id FROM game_jams WHERE id = $1",
    values: [jam.id],
  });

  return { post_id: current.rows[0]?.results_post_id ?? null, created: false };
}

const gameJam = {
  findAll,
  findAllForSitemap,
  findBySlug,
  findByEventId,
  findSubmittableGames,
  create,
  update,
  cancel,
  submitEntry,
  withdrawEntry,
  castVote,
  clearVote,
  publishResults,
};

export default gameJam;
