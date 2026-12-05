import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Assinatura das URLs de storage no driver local.
 *
 * Em produção o arquivo mora no Cloudflare R2 e quem assina é o próprio R2
 * (`infra/storage/r2.js`, SigV4). Em desenvolvimento — e nos testes — não há
 * conta na nuvem, então `infra/storage/local.js` grava em disco e precisa da
 * mesma garantia: **a URL que o navegador recebe não pode ser forjável**. Sem
 * assinatura, qualquer pessoa montaria `PUT /api/v1/storage/<chave>` e
 * sobrescreveria o instalador de outro estúdio.
 *
 * O desenho é o mínimo que o R2 já faz e que o teste consegue fixar:
 *
 *     payload = MÉTODO \n chave \n expira_em \n nome_do_download
 *
 * É `HMAC-SHA256` com o segredo `STORAGE_LOCAL_SECRET`. Comparar com
 * `timingSafeEqual` evita que o tempo de resposta revele quantos bytes do
 * hash estavam certos — o mesmo cuidado das sessões.
 *
 * O `filename` entra no payload porque o download é servido com
 * `Content-Disposition`: sem assiná-lo, a URL válida de um arquivo baixaria
 * outro nome, o que é exatamente o tipo de detalhe que passa despercebido.
 */

/** Validade da URL de envio: quem abriu o formulário tem 10 minutos para subir. */
export const STORAGE_UPLOAD_TTL_SECONDS = 10 * 60;

/**
 * Validade da URL de download: curta de propósito (5 min). Ela é gerada no
 * clique e vale para uma transferência — não é link para compartilhar, e é o
 * que impede alguém de colar o endereço num fórum e virar CDN de terceiro.
 */
export const STORAGE_DOWNLOAD_TTL_SECONDS = 5 * 60;

const MAX_KEY_LENGTH = 512;
const KEY_CHARS = /^[A-Za-z0-9._\-/]+$/;
const MAX_FILE_NAME_LENGTH = 160;

/**
 * Uma chave de storage é um caminho relativo, sem `..` e sem barra inicial.
 *
 * A checagem existe nos dois lados (o model monta a chave, a rota local a
 * verifica antes de tocar no disco) porque a rota é pública: quem tem uma
 * assinatura válida não deveria poder transformá-la em leitura de
 * `../../.env.development`.
 */
export function isSafeStorageKey(key) {
  if (typeof key !== "string") return false;
  if (!key || key.length > MAX_KEY_LENGTH) return false;
  if (key.startsWith("/") || key.includes("//")) return false;
  if (!KEY_CHARS.test(key)) return false;

  return key.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

/** Nome de download aceitável numa URL: sem caminho, sem controle, tamanho limitado. */
export function isSafeDownloadName(name) {
  if (name === undefined || name === null || name === "") return true;
  if (typeof name !== "string" || name.length > MAX_FILE_NAME_LENGTH) return false;

  // eslint-disable-next-line no-control-regex -- o objetivo é justamente recusar caracteres de controle
  if (/[\u0000-\u001f\u007f]/.test(name)) return false;

  return !name.includes("/") && !name.includes("\\");
}

/** Texto exato que a assinatura cobre. Exportado para o teste fixar o formato. */
export function storageSignaturePayload({ key, method, expiresAt, fileName = "" }) {
  return [String(method || "GET").toUpperCase(), key, String(expiresAt), fileName || ""].join("\n");
}

function digest(payload, secret) {
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

/**
 * Devolve a query string assinada (`expires=…&signature=…`).
 *
 * `expiresAt` em milissegundos, como `Date.now()`: comparar instante com
 * instante é o que dispensa fuso na checagem.
 */
export function signStorageUrl({ key, method = "GET", expiresAt, fileName = "", secret }) {
  if (!secret) {
    throw new Error("STORAGE_LOCAL_SECRET não configurado: sem segredo não há como assinar a URL local.");
  }
  if (!isSafeStorageKey(key)) {
    throw new Error(`Chave de storage inválida: ${key}`);
  }

  const signature = digest(storageSignaturePayload({ key, method, expiresAt, fileName }), secret);
  const params = new URLSearchParams({ expires: String(expiresAt), signature });

  if (fileName) params.set("filename", fileName);

  return params.toString();
}

/**
 * A URL assinada ainda vale para esta chave, método e nome de arquivo?
 *
 * Recusa quando falta qualquer peça em vez de tratar ausência como "sem
 * assinatura a conferir": é o caminho óbvio para um `PUT` sem assinatura.
 */
export function verifyStorageUrl({ key, method = "GET", expires, signature, fileName = "", secret, now = Date.now() }) {
  if (!secret) return false;
  if (!signature || !expires) return false;
  if (!isSafeStorageKey(key)) return false;
  if (!isSafeDownloadName(fileName)) return false;

  const expiresAt = Number(expires);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;

  const expected = digest(storageSignaturePayload({ key, method, expiresAt, fileName }), secret);
  const received = Buffer.from(String(signature), "utf8");
  const wanted = Buffer.from(expected, "utf8");

  if (received.length !== wanted.length) return false;

  return timingSafeEqual(received, wanted);
}
