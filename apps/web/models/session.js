import database from "infra/database";
import { UnauthorizedError } from "infra/errors";
import crypto from "node:crypto";
const EXPIRATION_IN_MILLISECONDS = 1000 * 60 * 60 * 24 * 30; // 30 Days
const DESKTOP_EXPIRATION_IN_MILLISECONDS = 1000 * 60 * 60 * 8; // 8 Hours
const ABSOLUTE_MAX_SESSION_MS = 1000 * 60 * 60 * 24 * 90; // 90 Days absolute max

/**
 * SHA-256 em hexadecimal do token de sessão.
 *
 * ## Por que o banco guarda o hash, e não o token
 *
 * O token era gravado literalmente em `sessions.token`. Quem obtivesse um dump
 * do banco (backup vazado, acesso ao volume `postgres-data`) tinha **sessões
 * prontas para usar** — o bcrypt da senha não protege nada disso, porque a
 * sessão já está autenticada. Guardando o hash, o dump não permite autenticar:
 * o valor que o cliente precisa apresentar não está lá.
 *
 * Aqui o hash **não** precisa de sal nem de custo alto (diferente de senha):
 * o token tem 384 bits de aleatoriedade, então não há dicionário a atacar. O que
 * importa é ser determinístico — é a chave de busca, e por isso o índice único
 * em `token` continua funcionando igual.
 */
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Busca a sessão pelo token apresentado pelo cliente.
 *
 * Aceita **duas** formas de propósito: o hash (sessões novas) e o valor cru
 * (sessões criadas antes desta mudança). Sem isso, subir o código deslogaria
 * todo mundo de uma vez. Quando o token cru é encontrado, a linha é **convertida
 * na hora** (upgrade on read), então a janela de compatibilidade se fecha
 * sozinha conforme cada sessão é usada — em no máximo 30 dias não sobra nenhuma
 * em texto plano.
 *
 * As duas formas não se confundem: o token cru tem 96 caracteres hexadecimais
 * (48 bytes) e o hash tem 64, então um valor nunca casa a coluna do outro por
 * acidente.
 */
async function findOneValidByToken(sessionToken, client = "web") {
  const hashedToken = hashToken(sessionToken);
  const sessionFound = await runSelectQuery(sessionToken, hashedToken);

  // `token` devolvido é o que o cliente apresentou: o do banco pode ser o hash,
  // e quem chama esta função usa o valor para reescrever o cookie.
  if (sessionFound.token !== hashedToken) {
    await runUpgradeQuery(sessionFound.id, hashedToken);
  }

  return { ...sessionFound, token: sessionToken };

  async function runSelectQuery(sessionToken, hashedToken) {
    const results = await database.query({
      text: `
      select *
      from
        sessions
      where
        (token = $1 or ($3 = 'web' and token = $2))
        and client = $3
        and expires_at > now()
        and created_at > now() - interval '90 days'
      limit
        1;`,
      values: [hashedToken, sessionToken, client],
    });

    if (results.rowCount === 0) {
      throw new UnauthorizedError({
        message: "Usuario não possui sessão ativa.",
        action: "Verifique se o usuário está logado e tente novamente.",
      });
    }

    return results.rows[0];
  }

  /** Converte uma sessão legada (token cru) para a forma com hash. */
  async function runUpgradeQuery(sessionId, hashedToken) {
    await database.query({
      text: `
        update sessions
        set token = $2,
            updated_at = now()
        where id = $1
      `,
      values: [sessionId, hashedToken],
    });
  }
}

/**
 * Cria a sessão de um usuário.
 *
 * `client` é explícito mesmo quando o banco tem `default 'web'`: o `INSERT` que
 * depende de `default` esconde a decisão de qual cliente está entrando. Com o
 * valor na consulta, quem lê o código vê que existe mais de um tipo de sessão —
 * e as duas não se misturam na hora de autenticar.
 *
 * @param {string} userId
 * @param {"web"|"desktop"} [client]
 */
async function create(userId, client = "web") {
  const token = crypto.randomBytes(48).toString("hex");
  const expiresAt = getExpitationDate(client);
  const newSession = await runInsertQuery(hashToken(token), userId, expiresAt, client);

  // O token cru existe só aqui e no cookie do cliente: é o único momento em que
  // ele é conhecido pelo servidor.
  return { ...newSession, token };

  async function runInsertQuery(hashedToken, userId, expiresAt, client) {
    const results = await database.query({
      text: `
        Insert into
          sessions(token,user_id,expires_at,client)
        values
          ($1,$2,$3,$4)
        returning
          *
      ;`,
      values: [hashedToken, userId, expiresAt, client],
    });
    return results.rows[0];
  }
}

/**
 * Renova a validade da sessão.
 *
 * O `token` **não** muda ao renovar (só `expires_at`), então o retorno desta
 * função não deve alimentar o cookie: com o hash no banco, `row.token` é o hash
 * e gravá-lo no cookie invalidaria a sessão no pedido seguinte. Quem reescreve o
 * cookie usa o token que veio dele — ver `pages/api/v1/user/index.js`.
 */
async function renew(sessionId) {
  const expiresAt = getExpitationDate();
  const renewedSessionObject = await runUpdateQuery(sessionId, expiresAt);
  return renewedSessionObject;

  async function runUpdateQuery(sessionId, expiresAt) {
    const results = await database.query({
      text: `
        UPDATE
          sessions
        set
          expires_at = $2,
          updated_at = NOW()
        where
          id = $1
        returning
          *
        `,
      values: [sessionId, expiresAt],
    });
    return results.rows[0];
  }
}

async function expireById(sessionId) {
  const expiredSessionObject = await runUpdateQuery(sessionId);
  return expiredSessionObject;

  async function runUpdateQuery(sessionId) {
    const results = await database.query({
      text: `
      UPDATE
        sessions
      SET
        expires_at = expires_at - interval '1 year',
        updated_at= NOW()
      WHERE
        id = $1
      Returning
        *
      `,
      values: [sessionId],
    });
    return results.rows[0];
  }
}

/**
 * Validade da sessão, por cliente.
 *
 * A sessão do aplicativo é curta de propósito: ela vive fora do navegador, não
 * tem cookie `httpOnly` protegendo o token e não pode ser encerrada a partir de
 * outra aba. Oito horas cobrem um dia de uso e limitam o estrago de um token
 * copiado do disco; a web mantém os 30 dias de sempre.
 */
function getExpitationDate(client = "web") {
  const lifetime = client === "desktop" ? DESKTOP_EXPIRATION_IN_MILLISECONDS : EXPIRATION_IN_MILLISECONDS;
  return new Date(Date.now() + lifetime);
}

/**
 * Encerra as sessões válidas do usuário.
 *
 * ## Por que existir, e por que agora é chamada
 *
 * A função existia desde antes e **não era chamada em lugar nenhum** — nem no
 * reset de senha, nem no `PATCH` do perfil. O cenário que isso deixava aberto é
 * o mais comum de todos: conta invadida → a pessoa usa o "esqueci a senha" →
 * o invasor continua logado com a sessão antiga por até **30 dias**. O reset não
 * resolvia o problema para o qual existe.
 *
 * ## `exceptSessionId`
 *
 * Quando a própria pessoa troca a senha pelo perfil, a sessão que fez a troca é
 * preservada: derrubá-la seria um logout inesperado logo depois de uma ação
 * deliberada. Quem **não** tem sessão (o fluxo de reset por token, onde a pessoa
 * chega deslogada) encerra todas — e é justamente esse o caso que tira o invasor
 * de dentro da conta.
 *
 * @param {string} userId
 * @param {{ exceptSessionId?: string|null }} [options]
 */
async function invalidateAllUserSessions(userId, { exceptSessionId = null } = {}) {
  await database.transaction(async (client) => {
    await lockUserSessions(client, userId);
    await client.query({
      text: `
      UPDATE sessions
      SET expires_at = NOW() - interval '1 year',
          updated_at = NOW()
      WHERE user_id = $1
        AND expires_at > NOW()
        AND ($2::uuid IS NULL OR id <> $2::uuid)`,
      values: [userId, exceptSessionId],
    });
  });
}

/**
 * Id da sessão válida correspondente ao token, ou `null`.
 *
 * Não lança — ao contrário de `findOneValidByToken`, que é o certo para
 * autenticar e o errado para "descobrir qual sessão preservar". Aceita as duas
 * formas de token (hash e texto plano legado), como a leitura principal, e
 * filtra por `client` pelo mesmo motivo: a sessão preservada ao trocar a senha é
 * a do navegador que fez a troca, nunca a do aplicativo.
 *
 * @param {string|undefined} token
 * @param {"web"|"desktop"} [client]
 * @returns {Promise<string|null>}
 */
async function findIdByToken(token, client = "web") {
  if (!token) return null;

  const result = await database.query({
    text: `
      SELECT id
      FROM sessions
      WHERE (token = $1 OR token = $2)
        AND client = $3
        AND expires_at > now()
      LIMIT 1`,
    values: [hashToken(token), token, client],
  });

  return result.rows[0]?.id ?? null;
}

async function lockUserSessions(client, userId) {
  await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
}

async function issueDesktopCode(browserSessionId, { code_challenge, redirect_uri }) {
  const code = crypto.randomBytes(32).toString("base64url");
  const result = await database.query({
    text: `
      WITH cleanup AS (DELETE FROM desktop_authorization_codes WHERE expires_at <= now())
      INSERT INTO desktop_authorization_codes (code_hash, browser_session_id, challenge, redirect_uri, expires_at)
      SELECT $1, id, $3, $4, now() + interval '2 minutes'
      FROM sessions WHERE id = $2 AND client = 'web' AND expires_at > now()
        AND created_at > now() - interval '90 days'
    `,
    values: [hashToken(code), browserSessionId, code_challenge, redirect_uri],
  });
  if (!result.rowCount) throw new UnauthorizedError({ message: "A sessão web expirou. Entre novamente." });
  return code;
}

/**
 * Troca o `code` de uso único por uma sessão de aplicativo.
 *
 * Tudo acontece em uma transação porque duas coisas não podem competir: o mesmo
 * `code` ser trocado duas vezes (o `DELETE ... RETURNING` garante uso único) e a
 * troca escapar de um encerramento global de sessões (`lockUserSessions` usa a
 * mesma trava de `invalidateAllUserSessions`). A validade de 8 horas está em SQL
 * porque o relógio que vale aqui é o do banco, não o do processo Node —
 * `DESKTOP_EXPIRATION_IN_MILLISECONDS` é a mesma duração para quem cria sessão
 * fora desta consulta.
 */
async function exchangeDesktopCode(code, verifier, redirectUri) {
  const codeHash = hashToken(code);
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const token = crypto.randomBytes(48).toString("hex");
  return database.transaction(async (client) => {
    const {
      rows: [owner],
    } = await client.query(
      `SELECT s.user_id FROM desktop_authorization_codes c JOIN sessions s ON s.id = c.browser_session_id
       WHERE c.code_hash = $1 AND c.challenge = $2 AND c.redirect_uri = $3 AND c.expires_at > now()`,
      [codeHash, challenge, redirectUri],
    );
    const unauthorized = () => new UnauthorizedError({ message: "Código inválido, usado ou expirado." });
    if (!owner) throw unauthorized();
    // Serializa a troca com o encerramento global de sessões ao trocar a senha.
    await lockUserSessions(client, owner.user_id);
    const {
      rows: [created],
    } = await client.query(
      `WITH consumed AS (
         DELETE FROM desktop_authorization_codes c USING sessions s
         WHERE c.code_hash = $1 AND c.challenge = $2 AND c.redirect_uri = $3 AND c.expires_at > clock_timestamp()
           AND s.id = c.browser_session_id AND s.client = 'web' AND s.expires_at > clock_timestamp()
           AND s.created_at > clock_timestamp() - interval '90 days'
         RETURNING s.user_id
       )
       INSERT INTO sessions (token, user_id, expires_at, client)
       SELECT $4, user_id, now() + interval '8 hours', 'desktop' FROM consumed
       RETURNING expires_at`,
      [codeHash, challenge, redirectUri, hashToken(token)],
    );
    if (!created) throw unauthorized();
    return { ...created, token };
  });
}

async function revokeDesktopSession(token) {
  await database.query({
    text: "UPDATE sessions SET expires_at = now(), updated_at = now() WHERE token = $1 AND client = 'desktop' AND expires_at > now()",
    values: [hashToken(token)],
  });
}

const session = {
  issueDesktopCode,
  exchangeDesktopCode,
  revokeDesktopSession,
  create,
  findOneValidByToken,
  findIdByToken,
  renew,
  expireById,
  invalidateAllUserSessions,
  EXPIRATION_IN_MILLISECONDS,
  DESKTOP_EXPIRATION_IN_MILLISECONDS,
  ABSOLUTE_MAX_SESSION_MS,
};

export default session;
