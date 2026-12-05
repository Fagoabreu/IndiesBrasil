/**
 * Migration: arquivos de jogo (`game_builds`) e licenças (`game_entitlements`)
 *
 * O primeiro item da fase que **depende** da decisão de armazenamento — e a
 * decisão está tomada: Cloudflare R2, sem taxa de egress. O binário fica no
 * bucket (`infra/storage/r2.js`); aqui ficam só os metadados: qual jogo, qual
 * plataforma, qual nome, qual chave, quanto pesa e quem pode baixar.
 *
 * ## Por que a linha nasce `pending`
 *
 * O navegador envia direto para o bucket por URL pré-assinada, então **o
 * servidor não vê o conteúdo**. Uma linha criada já como `ready` seria uma
 * promessa que ninguém cumpriu: o download levaria a um objeto que talvez não
 * exista. O ciclo é: `POST` cria `pending` com a chave → o PUT acontece fora
 * do app → o `POST .../confirm` chama `headObject` e só então vira `ready`,
 * gravando o tamanho **real**. O `CHECK` abaixo amarra os dois campos: `ready`
 * sem `ready_at` é estado inválido, e o banco recusa.
 *
 * `pending` velho (envio que morreu no meio) é apagado na próxima tentativa do
 * mesmo jogo, depois de `PENDING_BUILD_TTL_HOURS` (`lib/gameBuilds.js`) — sem
 * cron, do mesmo jeito que a fase da jam é derivada do relógio.
 *
 * ## Por que a licença é uma tabela, e não o status do pedido
 *
 * `store_orders.status = 'paid'` diz que o pagamento aconteceu; não diz **o
 * que** foi comprado nem **de quem**. Ligar o download ao status do pedido
 * faria o direito de baixar depender do preço atual do produto e do histórico
 * de uma venda que pode ser física. `game_entitlements` guarda o fato: *esta
 * pessoa pode baixar este jogo*, com `source` dizendo de onde veio (pedido
 * pago ou concessão manual do estúdio) e `revoked_at` permitindo retirar sem
 * apagar o registro — a linha continua contando a história.
 *
 * `UNIQUE (game_id, user_id)` porque licença é sim/não: conceder duas vezes é
 * `ON CONFLICT DO UPDATE`, nunca duas linhas que alguém precisaria somar.
 *
 * ## Por que `store_products.game_id`
 *
 * Sem esse vínculo, um pedido pago não teria como dizer qual jogo liberar: o
 * produto da loja é nome, preço e imagem, e nunca apontou para a obra. Nulo é
 * o caso comum (produto físico, camiseta, chave de jogo de outra loja) e
 * simplesmente não concede licença nenhuma.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE game_builds (
      id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      game_id          uuid          NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      platform         varchar(20)   NOT NULL,
      file_name        varchar(160)  NOT NULL,
      storage_key      varchar(512)  NOT NULL UNIQUE,
      size_bytes       bigint        NOT NULL,
      access           varchar(20)   NOT NULL DEFAULT 'open',
      status           varchar(20)   NOT NULL DEFAULT 'pending',
      downloads_count  integer       NOT NULL DEFAULT 0,
      created_by       uuid          REFERENCES users(id) ON DELETE SET NULL,
      ready_at         timestamptz,
      created_at       timestamptz   NOT NULL DEFAULT now(),
      updated_at       timestamptz   NOT NULL DEFAULT now(),
      CONSTRAINT game_builds_platform_check CHECK (platform IN ('windows', 'macos', 'linux', 'android', 'web')),
      CONSTRAINT game_builds_access_check   CHECK (access IN ('open', 'entitled')),
      CONSTRAINT game_builds_status_check   CHECK (status IN ('pending', 'ready')),
      CONSTRAINT game_builds_size_check     CHECK (size_bytes > 0),
      -- 'ready' só existe com o objeto conferido no bucket.
      CONSTRAINT game_builds_ready_coherent CHECK ((status = 'ready') = (ready_at IS NOT NULL))
    );

    COMMENT ON TABLE game_builds IS
      'Arquivo de jogo: metadados do objeto no bucket (R2). A linha nasce pending e vira ready só depois do headObject.';
    COMMENT ON COLUMN game_builds.storage_key IS
      'Chave do objeto no bucket (games/<jogo>/<build>/<nome>), montada por lib/gameBuilds.js.';
    COMMENT ON COLUMN game_builds.access IS
      'open = download livre; entitled = exige licença em game_entitlements.';
    COMMENT ON COLUMN game_builds.size_bytes IS
      'Tamanho real, gravado na confirmação; o tamanho anunciado no envio é só validação.';

    CREATE INDEX game_builds_game_idx ON game_builds (game_id, created_at DESC);

    CREATE TABLE game_entitlements (
      id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      game_id         uuid        NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      user_id         uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source          varchar(20) NOT NULL DEFAULT 'manual',
      store_order_id  uuid        REFERENCES store_orders(id) ON DELETE SET NULL,
      revoked_at      timestamptz,
      created_at      timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT game_entitlements_one_per_member UNIQUE (game_id, user_id),
      CONSTRAINT game_entitlements_source_check CHECK (source IN ('order', 'manual'))
    );

    COMMENT ON TABLE game_entitlements IS
      'Licença de download de um jogo. Uma linha por pessoa e jogo; revogar preenche revoked_at em vez de apagar.';
    COMMENT ON COLUMN game_entitlements.store_order_id IS
      'Pedido pago que originou a licença; nulo quando concedida à mão pelo estúdio.';

    CREATE INDEX game_entitlements_user_idx ON game_entitlements (user_id);

    -- Produto digital que representa um jogo do catálogo: é o que permite o
    -- pedido pago conceder a licença sozinho.
    ALTER TABLE store_products
      ADD COLUMN game_id uuid REFERENCES games(id) ON DELETE SET NULL;

    COMMENT ON COLUMN store_products.game_id IS
      'Jogo liberado quando este produto é pago. Nulo em produto físico ou sem build no site.';

    CREATE INDEX store_products_game_idx ON store_products (game_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE store_products DROP COLUMN IF EXISTS game_id;
    DROP TABLE IF EXISTS game_entitlements;
    DROP TABLE IF EXISTS game_builds;
  `);
};
