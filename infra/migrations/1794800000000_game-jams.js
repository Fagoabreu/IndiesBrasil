/**
 * Migration: game jams (`game_jams`, `game_jam_entries`, `game_jam_votes`)
 *
 * Primeiro item da fase 3 que **não** depende de decidir onde o arquivo do jogo
 * mora: a jam não hospeda binário nenhum. Ela inscreve um jogo que já existe no
 * catálogo, recebe votos da comunidade e publica o ranking. Armazenamento,
 * entitlement e crowdfunding continuam parados na decisão de custo.
 *
 * ## Por que a jam pende de um evento
 *
 * O _tipo de evento_ `game_jam` já existia na agenda e já tinha banner, data,
 * local e organização. Uma jam é a mesma coisa com prazo de inscrição e votação;
 * criar uma tabela paralela com título, datas e dono próprios seria duplicar o
 * que a agenda já guarda e deixaria dois calendários para o mesmo evento.
 *
 * `event_id` é `NOT NULL` e tem índice único: **uma jam por evento**. O `ON
 * DELETE CASCADE` acompanha o evento apagado, para não sobrar jam órfã de uma
 * data que ninguém mais vê.
 *
 * ## Por que não existe coluna `status`
 *
 * A fase (`scheduled`/`submissions`/`voting`/`results`) é derivada dos três
 * prazos + `cancelled_at` em `lib/gameJam.js`. Uma coluna de status exigiria
 * alguém — job, cron ou clique — para virá-la, e até lá a tela diria "recebendo
 * jogos" com o prazo vencido. O `CHECK` garante o que o relógio não garante: os
 * prazos são estritamente crescentes.
 *
 * ## Por que os votos têm chave composta
 *
 * `(jam_id, user_id)` único é a regra de produto: **um voto por pessoa por
 * jam**, e trocar o voto é `UPDATE` na mesma linha. Sem essa restrição um
 * membro poderia empilhar votos e o ranking deixaria de ser da comunidade.
 *
 * A FK `(entry_id, jam_id)` → `(id, jam_id)` existe para impedir o estado
 * inválido que uma FK simples deixaria passar: votar numa entrada de *outra*
 * jam. O banco recusa, em vez de a contagem de uma jam incluir voto de outra.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE game_jams (
      id                    uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      slug                  varchar(140)  NOT NULL UNIQUE,
      event_id              uuid          NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      organization_id       uuid          REFERENCES organizations(id) ON DELETE SET NULL,
      created_by            uuid          REFERENCES users(id) ON DELETE SET NULL,
      theme                 varchar(160)  NOT NULL,
      description           text,
      rules                 text,
      submissions_open_at   timestamptz   NOT NULL,
      submissions_close_at  timestamptz   NOT NULL,
      voting_close_at       timestamptz   NOT NULL,
      cancelled_at          timestamptz,
      created_at            timestamptz   NOT NULL DEFAULT now(),
      updated_at            timestamptz   NOT NULL DEFAULT now(),
      CONSTRAINT game_jams_windows_check CHECK (
        submissions_close_at > submissions_open_at
        AND voting_close_at  > submissions_close_at
      )
    );

    COMMENT ON TABLE game_jams IS
      'Sistema de jam de um evento do tipo game_jam: prazos, tema e regras. A fase é derivada dos prazos.';
    COMMENT ON COLUMN game_jams.organization_id IS
      'Estúdio organizador quando o evento é de estúdio; nulo em jam da plataforma.';
    COMMENT ON COLUMN game_jams.cancelled_at IS
      'Cancelamento vence os prazos: jam cancelada não recebe inscrição nem voto.';

    -- Uma jam por evento: o evento é a identidade pública da jam.
    CREATE UNIQUE INDEX game_jams_event_idx ON game_jams (event_id);
    CREATE INDEX game_jams_org_idx ON game_jams (organization_id);

    CREATE TABLE game_jam_entries (
      id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      jam_id        uuid        NOT NULL REFERENCES game_jams(id) ON DELETE CASCADE,
      game_id       uuid        NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      submitted_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
      created_at    timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT game_jam_entries_unique UNIQUE (jam_id, game_id),
      -- Par (id, jam_id) para a FK composta dos votos: é o que impede votar
      -- numa entrada de outra jam.
      CONSTRAINT game_jam_entries_id_jam_key UNIQUE (id, jam_id)
    );

    CREATE INDEX game_jam_entries_jam_idx ON game_jam_entries (jam_id, created_at);

    CREATE TABLE game_jam_votes (
      id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      jam_id      uuid        NOT NULL REFERENCES game_jams(id) ON DELETE CASCADE,
      entry_id    uuid        NOT NULL,
      user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT game_jam_votes_one_per_member UNIQUE (jam_id, user_id),
      CONSTRAINT game_jam_votes_entry_fkey
        FOREIGN KEY (entry_id, jam_id)
        REFERENCES game_jam_entries (id, jam_id) ON DELETE CASCADE
    );

    CREATE INDEX game_jam_votes_entry_idx ON game_jam_votes (entry_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS game_jam_votes;
    DROP TABLE IF EXISTS game_jam_entries;
    DROP TABLE IF EXISTS game_jams;
  `);
};
