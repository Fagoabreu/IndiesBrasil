/**
 * Dispositivos do aplicativo e tokens de renovação.
 *
 * ## `desktop_devices`
 *
 * A sessão do aplicativo nasce de um `code` trocado no fim do fluxo do
 * navegador, e até aqui ela não sabia **em que máquina** foi aberta. Sem isso não
 * há como responder à pergunta que a pessoa faz quando desconfia de um acesso
 * ("onde este aplicativo está logado?") nem como encerrar um dispositivo
 * específico sem derrubar os outros.
 *
 * O vínculo é uma coluna em `sessions`, não uma tabela separada: a sessão já é a
 * unidade que expira e que a autenticação consulta, então pendurar o device nela
 * custa uma coluna em vez de uma junção em todo `select` do caminho quente.
 * `device_id` aceita nulo porque as sessões da web não têm dispositivo — e
 * porque as sessões de aplicativo criadas antes desta migration continuam
 * válidas até expirarem.
 *
 * `revoked_at` em vez de `DELETE`: revogar um dispositivo precisa deixar rastro
 * de **quando** ele deixou de valer — é a mesma razão de `sessions.expires_at`
 * não apagar linha. Sem a data, um relato de "fui deslogado do nada" não tem
 * resposta.
 *
 * ## `desktop_refresh_tokens`
 *
 * O token de acesso do aplicativo fica no cofre do sistema (Credential Manager
 * no Windows) e é lido por qualquer processo do usuário. Encurtar a vida dele é
 * o que limita o estrago de uma cópia, e é por isso que existe o token de
 * renovação: sem uma forma de trocar o token curto por outro, encurtá-lo viraria
 * "o aplicativo pede login de hora em hora".
 *
 * `used_at` marca consumo, e a linha **não** é apagada na rotação: é justamente
 * o histórico que permite detectar **reuso** — apresentar um token já trocado
 * significa que duas cópias existem, e a resposta é revogar o dispositivo
 * inteiro, não só recusar aquele pedido.
 */
exports.up = (pgm) => {
  pgm.createTable("desktop_devices", {
    id: {
      type: "uuid",
      primaryKey: true,
      default: pgm.func("gen_random_uuid()"),
    },
    user_id: {
      type: "uuid",
      notNull: true,
      references: "users(id)",
      onDelete: "CASCADE",
    },
    // Nome livre, escolhido pelo aplicativo ("Jogos Social Desktop") e limitado
    // no model: é texto que vai aparecer numa futura tela de dispositivos.
    name: {
      type: "text",
      notNull: true,
    },
    platform: {
      type: "text",
      notNull: true,
    },
    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("timezone('utc',now())"),
    },
    last_seen_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("timezone('utc',now())"),
    },
    revoked_at: {
      type: "timestamptz",
    },
  });
  pgm.createIndex("desktop_devices", ["user_id", "revoked_at"]);

  pgm.addColumn("sessions", {
    device_id: {
      type: "uuid",
      references: "desktop_devices(id)",
      onDelete: "CASCADE",
    },
    // Duas datas, não uma: `expires_at` continua sendo o **fim da sessão** (8h,
    // ou o que a revogação antecipar) e `access_expires_at` é o vencimento do
    // token de acesso que está no disco (1h). Com uma coluna só, um token de
    // acesso vencido seria indistinguível de uma sessão revogada — e a renovação
    // silenciosa não teria como saber se ainda pode ressuscitar a sessão.
    //
    // Nula nas sessões da web: o cookie `httpOnly` é renovado a cada acesso pelo
    // `renew`, então lá o token e a sessão vencem juntos.
    access_expires_at: {
      type: "timestamptz",
    },
  });
  pgm.createIndex("sessions", "device_id");

  pgm.createTable("desktop_refresh_tokens", {
    // Hash, como `sessions.token`: um dump do banco não entrega token utilizável.
    token_hash: {
      type: "text",
      primaryKey: true,
    },
    session_id: {
      type: "uuid",
      notNull: true,
      references: "sessions(id)",
      onDelete: "CASCADE",
    },
    used_at: {
      type: "timestamptz",
    },
    expires_at: {
      type: "timestamptz",
      notNull: true,
    },
    created_at: {
      type: "timestamptz",
      notNull: true,
      default: pgm.func("timezone('utc',now())"),
    },
  });
  pgm.createIndex("desktop_refresh_tokens", "session_id");
  pgm.createIndex("desktop_refresh_tokens", "expires_at");
};

exports.down = (pgm) => {
  pgm.dropTable("desktop_refresh_tokens");
  pgm.dropIndex("sessions", "device_id");
  pgm.dropColumn("sessions", "device_id");
  pgm.dropTable("desktop_devices");
};
