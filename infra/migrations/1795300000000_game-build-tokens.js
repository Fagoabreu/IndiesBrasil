/**
 * Migration: token de build (CI publica sem sessão) e procedência do arquivo
 *
 * ## O problema
 *
 * Publicar um arquivo hoje é uma sessão de navegador: `POST .../builds`, `PUT`
 * no bucket, `confirm`. Isso funciona para quem arrasta um zip na tela e **não
 * funciona para uma esteira**: o runner do GitHub Actions não tem cookie, e
 * pedir que alguém faça o upload à mão a cada release é o mesmo que não ter
 * integração nenhuma. A saída óbvia — o servidor baixar o artefato da release —
 * é justamente o que o desenho evita: o binário não passa pelo app.
 *
 * O token resolve sem mover bytes: o CI recebe um segredo **daquele jogo**,
 * chama as mesmas três rotas com `Authorization: Bearer`, e o arquivo continua
 * indo do runner direto para o bucket pela URL pré-assinada.
 *
 * ## Por que uma tabela, e não uma coluna em `games`
 *
 * A coluna guardaria um valor só; aqui o que importa é o **ciclo de vida**: quem
 * criou, quando, quando foi usado pela última vez e quando foi revogado. Um
 * segredo de esteira que ninguém sabe se ainda vale é um segredo que ninguém
 * revoga. Revogar preenche `revoked_at` em vez de apagar — o registro continua
 * contando a história, do mesmo jeito que `game_entitlements`.
 *
 * O índice único parcial garante **um token ativo por jogo**: rotacionar é
 * revogar e emitir na mesma transação lógica, e duas linhas ativas não podem
 * existir nem por corrida. Emitir é rotacionar — não há "vários tokens" porque
 * não há como dizer qual deles um vazamento comprometeu.
 *
 * `token_hash` é SHA-256, não bcrypt: o token é 256 bits sorteados, não uma
 * senha escolhida por gente. Não existe dicionário a atrasar, e o hash está ali
 * para que um dump do banco não entregue a esteira de ninguém. Guardamos também
 * `token_prefix` (os primeiros caracteres) porque a tela precisa **reconhecer**
 * o token para mostrar "este é o que está no seu CI" — o sufixo nunca sai.
 *
 * ## Por que a procedência fica em `game_builds`
 *
 * "Push → build publicado" só é verificável se o arquivo disser de onde veio.
 * `source_tag` (a tag da release, `v1.2.0`) e `source_commit` (o SHA) são
 * metadados de exibição: quem preenche é a esteira, e o servidor não tenta
 * confirmar isso contra o GitHub — a única prova que a plataforma dá é o token.
 * Nulo é o caso comum (upload pela tela) e a lista simplesmente não mostra.
 */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE game_build_tokens (
      id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      game_id       uuid        NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      label         varchar(80) NOT NULL DEFAULT 'GitHub Actions',
      token_prefix  varchar(16) NOT NULL,
      token_hash    varchar(64) NOT NULL UNIQUE,
      created_by    uuid        REFERENCES users(id) ON DELETE SET NULL,
      created_at    timestamptz NOT NULL DEFAULT now(),
      last_used_at  timestamptz,
      revoked_at    timestamptz
    );

    COMMENT ON TABLE game_build_tokens IS
      'Segredo de CI que publica arquivo de um jogo sem sessão. Um token ativo por jogo; revogar preenche revoked_at.';
    COMMENT ON COLUMN game_build_tokens.token_hash IS
      'SHA-256 do token. O valor em claro aparece uma vez, na emissão, e nunca é gravado.';
    COMMENT ON COLUMN game_build_tokens.token_prefix IS
      'Primeiros caracteres do token, só para a tela reconhecer qual segredo está no CI.';
    COMMENT ON COLUMN game_build_tokens.created_by IS
      'Quem emitiu. O token herda a permissão dessa pessoa: se ela deixar de administrar o jogo, o token para de valer.';

    CREATE UNIQUE INDEX game_build_tokens_game_active_idx
      ON game_build_tokens (game_id)
      WHERE revoked_at IS NULL;

    ALTER TABLE game_builds
      ADD COLUMN source_tag    varchar(120),
      ADD COLUMN source_commit varchar(64);

    COMMENT ON COLUMN game_builds.source_tag IS
      'Tag ou versão informada por quem publicou (v1.2.0). Exibição: o servidor não confere contra o Git.';
    COMMENT ON COLUMN game_builds.source_commit IS
      'SHA do commit que gerou o arquivo, quando veio de CI.';
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE game_builds
      DROP COLUMN IF EXISTS source_commit,
      DROP COLUMN IF EXISTS source_tag;

    DROP TABLE IF EXISTS game_build_tokens;
  `);
};
