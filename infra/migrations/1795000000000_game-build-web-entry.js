/**
 * Migration: pacote `web` extraído (`entry_path` e `web_files_count`)
 *
 * O build `web` é o único que o site **serve arquivo por arquivo** em vez de
 * entregar o binário: para jogar no navegador, `index.html`, o `.js` do motor e
 * o `.wasm` precisam de URL cada um. Na confirmação do envio o zip é aberto e
 * distribuído em objetos menores; estas duas colunas são o que sobra dessa
 * operação no banco.
 *
 * - `entry_path` é o arquivo que o `iframe` carrega (`index.html`, na prática).
 *   Nulo significa "não há pacote extraído" — build de desktop nunca tem, e um
 *   build web recusado na extração também não. É a coluna que responde "este
 *   arquivo pode ser jogado?" sem consultar o manifesto no bucket.
 * - `web_files_count` é diagnóstico, não regra: se um dia o player servir um
 *   jogo pela metade, a primeira pergunta é se a extração gravou o que o
 *   manifesto listava. O `CHECK` amarra a coluna à plataforma, para linha de
 *   desktop não carregar entrada de player por engano.
 *
 * O manifesto em si (`manifest.json`) fica no bucket, ao lado dos arquivos: ele
 * pode ter milhares de entradas e não muda nenhuma consulta do banco.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE game_builds
      ADD COLUMN entry_path       varchar(512),
      ADD COLUMN web_files_count  integer NOT NULL DEFAULT 0;

    -- Só build web tem entrada de player: em desktop o objeto é o instalador.
    ALTER TABLE game_builds
      ADD CONSTRAINT game_builds_entry_web_only
      CHECK (entry_path IS NULL OR platform = 'web');

    ALTER TABLE game_builds
      ADD CONSTRAINT game_builds_web_files_check
      CHECK (web_files_count >= 0);

    COMMENT ON COLUMN game_builds.entry_path IS
      'Página que o player carrega (index.html), preenchida na extração do pacote web; nula = não jogável no navegador.';
    COMMENT ON COLUMN game_builds.web_files_count IS
      'Quantos arquivos a extração gravou no bucket. Diagnóstico: o manifesto é a fonte de verdade.';
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE game_builds DROP CONSTRAINT IF EXISTS game_builds_web_files_check;
    ALTER TABLE game_builds DROP CONSTRAINT IF EXISTS game_builds_entry_web_only;
    ALTER TABLE game_builds
      DROP COLUMN IF EXISTS web_files_count,
      DROP COLUMN IF EXISTS entry_path;
  `);
};
