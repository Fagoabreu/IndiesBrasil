/**
 * Migration: `game_jams.results_post_id` — resultado da jam anunciado no feed
 *
 * O ranking já existia (fase `results`, derivada do prazo de votação), mas só
 * quem abrisse a página da jam via o resultado. A comunidade não tem motivo para
 * abrir uma jam que já terminou: o anúncio precisa ir onde ela está, que é o
 * feed.
 *
 * ## Por que uma coluna e não um post "solto"
 *
 * O post precisa ser **do resultado desta jam**: sem o vínculo, publicar de novo
 * geraria um segundo anúncio com a mesma lista, e o organizador perderia o
 * rastro de qual post é o oficial. Com a coluna, a página da jam sabe se já
 * publicou e aponta para o que publicou.
 *
 * `ON DELETE SET NULL` porque o post é apagável (o autor apaga, a moderação
 * apaga, a exclusão de conta leva os posts junto): a jam continua existindo e
 * volta a poder publicar. Um `CASCADE` aqui apagaria a jam — e as inscrições e
 * os votos com ela — por causa de um post.
 *
 * ## Por que índice único parcial
 *
 * `results_post_id` único impede que duas jams apontem para o mesmo anúncio.
 * Parcial (`WHERE ... IS NOT NULL`) porque a maioria das jams — e todas antes do
 * resultado — tem `NULL`, e `NULL` não colide num índice único de qualquer
 * forma, mas o índice parcial fica menor.
 *
 * O `UPDATE` que publica é condicional (`WHERE results_post_id IS NULL`): é o
 * índice que garante, no banco, o que dois cliques simultâneos tentariam fazer
 * duas vezes.
 *
 * `integer`, e não `uuid`: `posts` é a tabela mais antiga do projeto e a chave
 * dela é `serial`. Um `uuid` aqui não compila — o Postgres recusa a FK por
 * incompatibilidade de tipo.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE game_jams
      ADD COLUMN results_post_id integer REFERENCES posts(id) ON DELETE SET NULL;

    COMMENT ON COLUMN game_jams.results_post_id IS
      'Post que anuncia o resultado no feed. Nulo = ainda não publicado; volta a nulo se o post for apagado.';

    CREATE UNIQUE INDEX game_jams_results_post_idx
      ON game_jams (results_post_id)
      WHERE results_post_id IS NOT NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS game_jams_results_post_idx;
    ALTER TABLE game_jams DROP COLUMN IF EXISTS results_post_id;
  `);
};
