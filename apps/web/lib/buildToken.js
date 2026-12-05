import { createHash, randomBytes } from "node:crypto";

/**
 * Token de build: o segredo que deixa a esteira publicar sem sessão.
 *
 * O ciclo de publicação (`POST` → `PUT` assinado → `confirm`) nasceu para um
 * navegador com cookie. Um runner de CI não tem cookie — e a alternativa óbvia,
 * o servidor baixar o artefato da release, é exatamente o que o desenho evita:
 * **o binário não passa pelo app**. O token fecha a conta sem mover bytes: o CI
 * autentica como o jogo, e o arquivo continua indo do runner direto ao bucket.
 *
 * ## O token é um segredo de máquina, não uma senha
 *
 * São 256 bits sorteados (`randomBytes`), não algo que alguém digitou. Por isso
 * o hash é **SHA-256 e não bcrypt**: não existe dicionário a atrasar, e o custo
 * de um KDF em cada requisição de publicação seria pago sem ganho nenhum. O
 * hash serve para uma coisa só — um dump do banco não entrega a esteira de
 * ninguém.
 *
 * O prefixo `jb_` (jogos build) existe para o token ser reconhecível a olho nu
 * num log e para o servidor distinguir "veio um Bearer de build" de qualquer
 * outro `Authorization` que apareça no caminho.
 *
 * **Nada aqui toca rede, disco ou banco** — o mesmo critério de
 * `lib/playToken.js`, para o teste das regras rodar sem Docker.
 */

/** Prefixo que identifica o token como credencial de build. */
export const BUILD_TOKEN_PREFIX = "jb_";

/** Bytes sorteados: 256 bits, o mesmo tamanho de uma chave de sessão séria. */
const TOKEN_BYTES = 32;

/** Quantos caracteres o servidor guarda para a tela reconhecer o token. */
export const BUILD_TOKEN_PREFIX_LENGTH = 11;

/** `jb_` + base64url de 32 bytes. Formato fixo: 43 caracteres depois do prefixo. */
const TOKEN_VALUE_PATTERN = /^jb_[A-Za-z0-9_-]{43}$/;

/** Sorteia um token novo. O valor em claro existe só aqui e na resposta da emissão. */
export function createBuildTokenValue({ bytes = TOKEN_BYTES } = {}) {
  const token = `${BUILD_TOKEN_PREFIX}${randomBytes(bytes).toString("base64url")}`;

  return { token, prefix: token.slice(0, BUILD_TOKEN_PREFIX_LENGTH) };
}

/** O texto tem cara de token de build? (Não prova nada: só evita hashear lixo.) */
export function isBuildToken(value) {
  return TOKEN_VALUE_PATTERN.test(String(value ?? ""));
}

/**
 * Hash gravado em `game_build_tokens.token_hash`.
 *
 * Hex minúsculo de 64 caracteres, para caber em `varchar(64)` e para o índice
 * único comparar sem normalização.
 *
 * O hash também é a **chave de busca** (`WHERE token_hash = $1`), e isso é
 * seguro de propósito: o valor é aleatório de 256 bits, então não há "quase
 * certo" a descobrir por tempo de resposta — quem não tem o token não chega a
 * um hash parecido. Comparar em JS com `timingSafeEqual` só faria sentido se o
 * valor viesse do cliente em claro para ser conferido contra a linha.
 */
export function hashBuildToken(token) {
  return createHash("sha256")
    .update(String(token ?? ""), "utf8")
    .digest("hex");
}

/**
 * Extrai o token do header `Authorization`.
 *
 * Devolve `null` quando o header não é um token de build — inclusive para
 * `Basic …`, para um Bearer que não começa com `jb_` e para header ausente. O
 * chamador usa isso para decidir se a requisição é da esteira ou de uma sessão;
 * transformar header estranho em erro 401 aqui faria a rota de sessão recusar
 * quem só mandou um header a mais.
 */
export function buildTokenFromHeader(value) {
  const match = /^Bearer\s+(.+)$/i.exec(String(value ?? "").trim());

  if (!match) return null;

  const token = match[1].trim();

  return isBuildToken(token) ? token : null;
}
