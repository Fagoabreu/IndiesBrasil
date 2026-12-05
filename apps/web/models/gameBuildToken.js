import database from "infra/database";
import { ForbiddenError, UnauthorizedError } from "infra/errors";
import { createBuildTokenValue, hashBuildToken } from "lib/buildToken";
import game from "./game.js";

/**
 * Token de build: o segredo que deixa uma esteira publicar arquivo do jogo.
 *
 * ## Quem emite, quem usa
 *
 * Emitir exige **administrar o jogo** (`game.canEdit`), a mesma regra de
 * publicar pela tela — emitir é publicar com outro teclado. Usar não exige
 * sessão nenhuma: o token *é* a credencial.
 *
 * **Um token ativo por jogo.** Emitir rotaciona: o anterior é revogado na mesma
 * chamada. Não há motivo para dois segredos vivos — se um vazou, não há como
 * saber qual dos dois, e a resposta certa é trocar o único que existe.
 *
 * ## O token herda a permissão de quem o criou
 *
 * `authenticate` reconfere `game.canEdit(game_id, created_by)` a cada uso. Sem
 * isso, um token emitido por alguém que depois saiu do estúdio continuaria
 * publicando para sempre — e o estúdio não teria como saber, porque a tela só
 * mostra um "token ativo". O efeito colateral é o desejado: tirar o acesso da
 * pessoa derruba o segredo dela, sem ninguém precisar lembrar de revogar.
 *
 * ## O que o token **não** faz
 *
 * Não apaga arquivo (`removeBuild` continua exigindo sessão) e não emite outro
 * token. Um segredo de esteira vazado publica; não destrói o histórico do jogo
 * nem se renova sozinho.
 */

/** Rótulo inicial do token; a tela mostra esse texto junto do prefixo. */
const DEFAULT_LABEL = "GitHub Actions";

/** Campos que a tela vê. `token_hash` nunca sai daqui. */
function toPublic(row) {
  return {
    prefix: row.token_prefix,
    label: row.label,
    created_at: row.created_at,
    last_used_at: row.last_used_at,
  };
}

/**
 * Administra o jogo? Mesma recusa de publicar arquivo, com a ação certa.
 *
 * 403 e não 404: quem chegou aqui veio da tela do próprio jogo e é membro do
 * estúdio, no pior caso sem ser admin — esconder o token não protege nada.
 */
async function assertCanManage(slug, userId) {
  const gameRow = await game.findBySlug(slug);

  if (!(await game.canEdit(gameRow, userId))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode gerar o token de build.",
      action: "Peça a um administrador do estúdio para criar ou revogar o token.",
    });
  }

  return gameRow;
}

/**
 * Estado do token do jogo (para a tela), nunca o valor.
 *
 * O segredo em claro aparece **uma vez**, na resposta da emissão. Depois disso o
 * banco só tem o hash, e não há como mostrar de novo — é por isso que a tela
 * insiste para copiar na hora.
 */
async function findForGame(slug, userId) {
  const gameRow = await game.findBySlug(slug);
  const canManage = await game.canEdit(gameRow, userId);

  if (!canManage) return { can_manage: false, token: null };

  const result = await database.query({
    text: `
      SELECT token_prefix, label, created_at, last_used_at
      FROM game_build_tokens
      WHERE game_id = $1 AND revoked_at IS NULL
    `,
    values: [gameRow.id],
  });

  return { can_manage: true, token: result.rows[0] ? toPublic(result.rows[0]) : null };
}

/**
 * Emite (ou rotaciona) o token do jogo.
 *
 * A revogação do anterior e o `INSERT` rodam em sequência, e o índice único
 * parcial é o que garante o invariante: se outra aba emitir no meio, uma das
 * duas transações falha no banco em vez de deixar dois tokens ativos.
 *
 * O valor em claro só existe nesta resposta.
 */
async function issue(slug, userId, { label = DEFAULT_LABEL } = {}) {
  const gameRow = await assertCanManage(slug, userId);

  const { token, prefix } = createBuildTokenValue();

  await database.query({
    text: `UPDATE game_build_tokens SET revoked_at = now() WHERE game_id = $1 AND revoked_at IS NULL`,
    values: [gameRow.id],
  });

  const inserted = await database.query({
    text: `
      INSERT INTO game_build_tokens (game_id, label, token_prefix, token_hash, created_by)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING token_prefix, label, created_at, last_used_at
    `,
    values: [gameRow.id, String(label ?? DEFAULT_LABEL).slice(0, 80), prefix, hashBuildToken(token), userId],
  });

  return { token, ...toPublic(inserted.rows[0]) };
}

/**
 * Revoga o token ativo, se houver.
 *
 * Idempotente: revogar duas vezes devolve `revoked: false` na segunda, sem erro
 * — a tela pode repetir a chamada depois de um timeout sem medo.
 */
async function revoke(slug, userId) {
  const gameRow = await assertCanManage(slug, userId);

  const result = await database.query({
    text: `
      UPDATE game_build_tokens
      SET revoked_at = now()
      WHERE game_id = $1 AND revoked_at IS NULL
      RETURNING id
    `,
    values: [gameRow.id],
  });

  return { revoked: result.rowCount > 0 };
}

/**
 * Traduz o token do header na autorização de publicação.
 *
 * Devolve `{ id, game_id }`; o actor que a rota usa sai daqui. Recusa com 401
 * (credencial inválida) e não 403: quem chegou com um token revogado ou forjado
 * não é "alguém sem permissão", é alguém sem credencial válida.
 *
 * `last_used_at` é gravado **antes** de o envio acontecer: é diagnóstico de "a
 * esteira ainda fala com a gente", e a data não pode depender de o upload ter
 * terminado bem.
 */
async function authenticate(token) {
  const result = await database.query({
    text: `
      SELECT id, game_id, created_by
      FROM game_build_tokens
      WHERE token_hash = $1 AND revoked_at IS NULL
    `,
    values: [hashBuildToken(token)],
  });

  const row = result.rows[0];

  if (!row) {
    throw new UnauthorizedError({
      message: "Token de build inválido ou revogado.",
      action: "Gere um token novo na aba de arquivos do jogo e atualize o segredo no CI.",
    });
  }

  // O token vale enquanto quem o emitiu ainda administra o jogo. `created_by`
  // nulo (usuário apagado) cai aqui também: `canEdit` recusa sem id.
  const gameRow = await game.findById(row.game_id);

  if (!(await game.canEdit(gameRow, row.created_by))) {
    throw new UnauthorizedError({
      message: "O token de build não vale mais.",
      action: "Peça a um administrador do jogo para gerar um token novo.",
    });
  }

  await database.query({ text: `UPDATE game_build_tokens SET last_used_at = now() WHERE id = $1`, values: [row.id] });

  return { id: row.id, game_id: row.game_id };
}

const gameBuildToken = {
  DEFAULT_LABEL,
  authenticate,
  findForGame,
  issue,
  revoke,
};

export default gameBuildToken;
