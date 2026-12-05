/**
 * Migration: features dos arquivos de jogo
 *
 * Três features, e a divisão é a mesma de sempre:
 *
 *  - `read:game_build` — **pública** (`ANONYMOUS_FEATURES`, `infra/controller.js`).
 *    O visitante precisa ver que existe um download e pedi-lo; a permissão de
 *    baixar cada arquivo (`open`/`entitled`) é decidida no model, não aqui.
 *  - `create:game_build` — publicar (pedir envio + confirmar). Ser membro ativo
 *    é o que a feature prova; **ser dono do jogo** é checagem de model
 *    (`game.canEdit`), exatamente como inscrever um jogo numa jam.
 *  - `delete:game_build` — remover arquivo publicado. Separada de `create`
 *    porque apagar um binário que a comunidade já baixou não é a mesma ação de
 *    publicá-lo.
 *
 * Novos usuários recebem as mesmas três na ativação (`models/activation.js`);
 * as duas listas precisam continuar iguais.
 */
exports.up = (pgm) => {
  pgm.sql(`
    UPDATE users
    SET features = ARRAY(
      SELECT DISTINCT UNNEST(
        features || ARRAY[
          'read:game_build',
          'create:game_build',
          'delete:game_build'
        ]
      )
    )
    WHERE 'create:session' = ANY(features);
  `);
};

exports.down = false;
