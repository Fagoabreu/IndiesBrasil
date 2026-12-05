import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Autorização do player, assinada na URL.
 *
 * O jogo roda num `iframe` com `sandbox` e **sem** `allow-same-origin`: para o
 * navegador, o documento tem origem opaca. É o que impede um build de ler o
 * cookie de sessão de quem está jogando — e é também o que faz toda
 * sub-requisição do jogo (o `.wasm`, o atlas, o áudio) sair sem credencial
 * nenhuma. Autorizar cada arquivo por sessão não funcionaria: a segunda
 * requisição chegaria anônima e o jogo quebraria no meio do carregamento.
 *
 * A saída é a mesma do storage: **a URL carrega a autorização**. O token vai no
 * caminho, e não na query string, porque o `index.html` referencia os outros
 * arquivos por caminho relativo — `game.js` ao lado de `index.html` resolve para
 * o mesmo diretório e herda o token. Na query string, `game.js` perderia a
 * assinatura na primeira linha do HTML.
 *
 * O token não é sessão: ele diz "esta build pode ser servida a quem pediu" e
 * vale por `PLAY_URL_TTL_SECONDS`. Quem pediu foi verificado no momento do
 * pedido (licença, bloqueio, moderação) — depois disso o token é o bilhete.
 */

/** Validade do endereço do player: uma sessão de jogo inteira, e não mais. */
export const PLAY_URL_TTL_SECONDS = 2 * 60 * 60;

/** Token = `expira_em-assinatura` (um único segmento de URL). */
const TOKEN_PATTERN = /^(\d{10,16})-([a-f0-9]{64})$/;

/** Texto exato que a assinatura cobre. Exportado para o teste fixar o formato. */
export function playTokenPayload({ buildId, expiresAt }) {
  return ["play", String(buildId), String(expiresAt)].join("\n");
}

function digest(payload, secret) {
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * Segredo do player.
 *
 * Sem ele, um token forjado com qualquer `build_id` abriria jogo pago e jogo
 * bloqueado pela moderação. Em produção a variável é obrigatória — o mesmo
 * critério de `STORAGE_LOCAL_SECRET`; fora dela, um valor fixo evita que
 * `npm run dev` e a suíte de integração exijam configuração.
 */
function playSecret() {
  const secret = process.env.PLAY_TOKEN_SECRET;

  if (secret) return secret;

  if (process.env.NODE_ENV === "production") {
    throw new Error("PLAY_TOKEN_SECRET é obrigatório para assinar as URLs do player.");
  }

  return "jogos-social-play-dev";
}

/** Cria o token de uma build. `buildId` fica amarrado: o token não serve em outra. */
export function createPlayToken(buildId, { now = Date.now(), secret = playSecret() } = {}) {
  const expiresAt = now + PLAY_URL_TTL_SECONDS * 1000;
  const signature = digest(playTokenPayload({ buildId, expiresAt }), secret);

  return { token: `${expiresAt}-${signature}`, expires_at: new Date(expiresAt).toISOString() };
}

/**
 * O token é desta build e ainda vale?
 *
 * Comparação com `timingSafeEqual` pelo mesmo motivo das sessões: o tempo de
 * resposta não pode dizer quantos bytes da assinatura estavam certos.
 */
export function verifyPlayToken({ buildId, token, secret = playSecret(), now = Date.now() }) {
  const match = TOKEN_PATTERN.exec(String(token || ""));

  if (!match || !buildId) return false;

  const expiresAt = Number(match[1]);

  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;

  const expected = digest(playTokenPayload({ buildId, expiresAt }), secret);
  const received = Buffer.from(match[2], "utf8");
  const wanted = Buffer.from(expected, "utf8");

  if (received.length !== wanted.length) return false;

  return timingSafeEqual(received, wanted);
}
