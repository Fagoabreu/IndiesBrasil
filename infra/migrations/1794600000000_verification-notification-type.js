/**
 * Adiciona 'studio_verification' ao enum `notification_type`.
 *
 * O aviso de decisão do selo entra no feed do estúdio (`org_notifications`), e
 * essa tabela usa o enum — sem o valor, `createOrgNotification` responde 503
 * com `invalid input value for enum` e a decisão do admin falha **depois** de
 * já ter sido gravada. Por isso o valor entra numa migration própria.
 *
 * `noTransaction` e `IF NOT EXISTS` pela mesma razão de
 * `1779580800002_studio-invitation-notification`: o PostgreSQL exige que o novo
 * valor do enum esteja commitado antes de ser usado, e a execução das
 * migrations reutiliza a conexão. O título e a mensagem da notificação ficam no
 * cliente (`CLIENT_NOTIF_DEFS` em `components/Header/NotificationButton.js`),
 * porque um INSERT em `notification_messages` na mesma execução esbarraria no
 * mesmo limite.
 */
exports.noTransaction = true;

exports.up = (pgm) => {
  pgm.sql(`ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'studio_verification';`);
};

exports.down = false;
