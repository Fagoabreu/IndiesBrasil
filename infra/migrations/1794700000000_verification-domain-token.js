/**
 * Migration: token do desafio do selo de domínio (`verifications.token`)
 *
 * O selo `site_domain` precisa de duas coisas que `evidence` não consegue
 * guardar ao mesmo tempo: **o domínio conferido** e **a prova publicada**. A
 * prova é um registro `TXT` em `_jogosocial.<domínio>` cujo valor carrega um
 * token aleatório; o token é o que só quem controla o DNS consegue publicar.
 *
 * ## Por que `evidence` não absorve o token
 *
 * `evidence` é o que a leitura ativa compara com o dado **atual** do alvo (o
 * CNPJ hoje, o domínio agora). Enfiar o token ali quebraria essa comparação em
 * silêncio: trocar o site do estúdio deixaria de derrubar o selo, e o selo
 * passaria a valer para um domínio que ninguém conferiu.
 *
 * ## Por que coluna e não HMAC
 *
 * Um token derivado (`hmac(id, domínio, segredo)`) evitaria a coluna, mas
 * exigiria um segredo de aplicação que hoje não existe, e trocar o segredo
 * invalidaria todos os desafios em aberto. 32 bytes aleatórios são mais simples
 * de explicar e de revogar: gerar outro token é só pedir de novo.
 *
 * O token **não é um segredo do estúdio**: ele precisa ser publicado em DNS
 * público para ser lido. Vazá-lo não permite verificar nada — para publicar o
 * registro é preciso controlar a zona.
 */
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE verifications ADD COLUMN token varchar(64);

    COMMENT ON COLUMN verifications.token IS
      'Desafio do selo de domínio: valor que o estúdio publica no TXT de _jogosocial.<evidence>. Nulo no selo de CNPJ.';
  `);
};

exports.down = false;
