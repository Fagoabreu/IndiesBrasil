import database from "infra/database";

/**
 * Licenças de download de um jogo.
 *
 * `game_entitlements` é a tabela que responde "esta pessoa pode baixar este
 * jogo?" sem olhar preço, pedido ou data. Ela existe separada de
 * `store_orders` porque as duas perguntas são diferentes: o pedido conta a
 * **venda** (valor, frete, status), a licença conta o **direito**. Um pedido
 * pago de camiseta não libera jogo; um jogo liberado por convite do estúdio
 * não tem pedido.
 *
 * Consequência prática que vale registrar: mudar o preço do produto, dar
 * desconto ou despublicar o item da loja **não mexe** em quem já tem licença.
 * É o oposto do que aconteceria se o download perguntasse "o preço é zero?".
 */

/** A pessoa tem licença ativa para o jogo? */
async function hasAccess(gameId, userId) {
  if (!gameId || !userId) return false;

  const result = await database.query({
    text: `
      SELECT 1
      FROM game_entitlements
      WHERE game_id = $1
        AND user_id = $2
        AND revoked_at IS NULL
    `,
    values: [gameId, userId],
  });

  return result.rowCount > 0;
}

/**
 * Concede a licença (idempotente).
 *
 * `ON CONFLICT DO UPDATE` no par `(game_id, user_id)`: conceder duas vezes —
 * dois pedidos do mesmo jogo, um pedido e um convite — é reescrever a mesma
 * linha e **limpar `revoked_at`**, que é o que faz "comprei de novo" devolver o
 * acesso. Duas linhas exigiriam `SUM` em toda leitura e alguém esqueceria.
 */
async function grant({ gameId, userId, source = "manual", orderId = null }, executor = database) {
  const result = await executor.query({
    text: `
      INSERT INTO game_entitlements (game_id, user_id, source, store_order_id)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (game_id, user_id) DO UPDATE
      SET revoked_at = NULL,
          source = EXCLUDED.source,
          store_order_id = COALESCE(EXCLUDED.store_order_id, game_entitlements.store_order_id)
      RETURNING id, game_id, user_id, source, store_order_id, revoked_at, created_at
    `,
    values: [gameId, userId, source, orderId],
  });

  return result.rows[0];
}

/** Retira o direito sem apagar o registro (`revoked_at` conta a história). */
async function revoke(gameId, userId) {
  const result = await database.query({
    text: `
      UPDATE game_entitlements
      SET revoked_at = now()
      WHERE game_id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING id
    `,
    values: [gameId, userId],
  });

  return result.rowCount > 0;
}

/**
 * Concede a licença de um pedido pago.
 *
 * Roda **dentro da transação** que muda o status do pedido (`models/store.js`),
 * para não existir o estado "pagamento registrado, licença não": se a licença
 * falhar, o status volta atrás junto.
 *
 * Devolve `null` quando o produto não aponta para um jogo — que é o caso comum
 * (produto físico, chave de outra loja) e não é erro.
 */
async function grantForPaidOrder(order, executor = database) {
  if (!order?.product_id || !order?.buyer_id) return null;

  const product = await executor.query({
    text: `SELECT game_id FROM store_products WHERE id = $1`,
    values: [order.product_id],
  });

  const gameId = product.rows[0]?.game_id;

  if (!gameId) return null;

  return grant({ gameId, userId: order.buyer_id, source: "order", orderId: order.id }, executor);
}

/** Jogos com licença ativa desta pessoa (usado pela área do comprador). */
async function findGamesForUser(userId) {
  const result = await database.query({
    text: `
      SELECT g.id, g.slug, g.name
      FROM game_entitlements e
      JOIN games g ON g.id = e.game_id
      WHERE e.user_id = $1
        AND e.revoked_at IS NULL
      ORDER BY g.name
    `,
    values: [userId],
  });

  return result.rows;
}

const gameEntitlement = {
  hasAccess,
  grant,
  revoke,
  grantForPaidOrder,
  findGamesForUser,
};

export default gameEntitlement;
