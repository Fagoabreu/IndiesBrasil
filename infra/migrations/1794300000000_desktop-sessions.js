exports.up = (pgm) => {
  pgm.addColumn("sessions", {
    client: { type: "text", notNull: true, default: "web", check: "client IN ('web', 'desktop')" },
  });
  pgm.createTable("desktop_authorization_codes", {
    code_hash: { type: "text", primaryKey: true },
    browser_session_id: { type: "uuid", notNull: true, references: "sessions(id)", onDelete: "CASCADE" },
    challenge: { type: "text", notNull: true },
    redirect_uri: { type: "text", notNull: true },
    expires_at: { type: "timestamptz", notNull: true },
  });
  pgm.createIndex("desktop_authorization_codes", "browser_session_id");
  pgm.createIndex("desktop_authorization_codes", "expires_at");
};

exports.down = (pgm) => {
  pgm.dropTable("desktop_authorization_codes");
  pgm.sql("DELETE FROM sessions WHERE client = 'desktop'");
  pgm.dropColumn("sessions", "client");
};
