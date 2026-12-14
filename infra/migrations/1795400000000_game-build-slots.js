/**
 * Migration: slots de build (um arquivo por plataforma + um de demo)
 *
 * ## O problema
 *
 * `game_builds` nasceu como uma lista: até 4 arquivos por jogo, sem relação
 * entre plataforma e arquivo. Na prática o estúdio quer **uma** versão por
 * plataforma — reenviar um Windows novo tem que substituir o anterior, não
 * conviver com ele. Somar arquivos também torna o custo imprevisível: cada envio
 * novo é mais GB/mês pagos para sempre.
 *
 * ## O desenho
 *
 * `build_kind` separa a **versão completa** (`full`, uma por plataforma) da
 * **demo** (`demo`, uma por jogo). O índice único é **parcial em `ready`** de
 * propósito: `pending` é promessa de envio e pode coexistir com o arquivo que
 * está no ar. É isso que permite o envio novo substituir o anterior **só depois**
 * de confirmado — um upload que falha no meio não derruba o build publicado
 * (`models/gameBuild.js`, `confirmUpload`).
 *
 * ## Dedupe antes do índice
 *
 * O banco de desenvolvimento pode ter mais de um `ready` na mesma plataforma
 * (o modelo antigo permitia). O índice único recusaria a migration, então as
 * linhas repetidas saem aqui, mantendo a mais recente por slot. O objeto das
 * removidas vira lixo no bucket — migration não fala com o storage —, o que é
 * aceitável no único ambiente onde essa duplicata pode existir.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE game_builds
      ADD COLUMN build_kind varchar(10) NOT NULL DEFAULT 'full';

    ALTER TABLE game_builds
      ADD CONSTRAINT game_builds_kind_check CHECK (build_kind IN ('full', 'demo'));

    COMMENT ON COLUMN game_builds.build_kind IS
      'full = versão completa de uma plataforma (um slot por plataforma); demo = demo do jogo (um slot por jogo).';

    -- Mantém, por slot, só o build pronto mais recente.
    DELETE FROM game_builds b
    USING (
      SELECT id, row_number() OVER (
        PARTITION BY game_id, platform
        ORDER BY ready_at DESC NULLS LAST, created_at DESC
      ) AS position
      FROM game_builds
      WHERE status = 'ready'
    ) ranked
    WHERE b.id = ranked.id AND ranked.position > 1;

    -- Um slot guarda um arquivo publicado. Parcial em 'ready': 'pending' é
    -- envio em curso e precisa poder coexistir com o que já está no ar.
    CREATE UNIQUE INDEX game_builds_full_slot_ready_idx
      ON game_builds (game_id, platform)
      WHERE build_kind = 'full' AND status = 'ready';

    CREATE UNIQUE INDEX game_builds_demo_slot_ready_idx
      ON game_builds (game_id)
      WHERE build_kind = 'demo' AND status = 'ready';
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS game_builds_demo_slot_ready_idx;
    DROP INDEX IF EXISTS game_builds_full_slot_ready_idx;
    ALTER TABLE game_builds DROP CONSTRAINT IF EXISTS game_builds_kind_check;
    ALTER TABLE game_builds DROP COLUMN IF EXISTS build_kind;
  `);
};
