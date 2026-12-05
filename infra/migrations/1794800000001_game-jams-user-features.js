/**
 * Migration: features das game jams
 *
 * Mesmo par de eventos e estúdios: `read:game_jam` fica na lista anônima
 * (`infra/controller.js`), então o visitante lê a lista e a página da jam; as
 * demais são de membro ativo. Novos usuários recebem na ativação
 * (`models/activation.js`), e as duas listas precisam continuar iguais.
 *
 * `read:game_jam:all` existe pelo mesmo motivo que `read:game:all`: é a leitura
 * de lista (feed) e a de um nó (ficha) são checagens separadas no projeto.
 *
 * Inscrever e votar são features distintas de propósito: quem pode votar é
 * qualquer membro; quem pode inscrever precisa administrar o jogo, e essa
 * segunda parte é checagem de model, não de feature.
 */
exports.up = (pgm) => {
  pgm.sql(`
    UPDATE users
    SET features = ARRAY(
      SELECT DISTINCT UNNEST(
        features || ARRAY[
          'read:game_jam',
          'read:game_jam:all',
          'create:game_jam',
          'update:game_jam',
          'create:game_jam:entry',
          'create:game_jam:vote'
        ]
      )
    )
    WHERE 'create:session' = ANY(features);
  `);
};

exports.down = false;
