import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { signStorageUrl, isSafeStorageKey, STORAGE_DOWNLOAD_TTL_SECONDS, STORAGE_UPLOAD_TTL_SECONDS } from "lib/storageUrl";

/**
 * Driver **local** de storage — desenvolvimento e testes.
 *
 * Produção usa Cloudflare R2 (`./r2.js`). Aqui o arquivo vai para disco, em
 * `STORAGE_LOCAL_DIR` (padrão `.storage/`, fora do git), e a "URL assinada" é
 * uma rota interna (`/api/v1/storage/<chave>`) com o mesmo `expires` +
 * `signature` do R2. Existe para que `npm run dev` e a suíte de integração
 * rodem o fluxo inteiro — enviar, confirmar, baixar — **sem conta na nuvem e
 * sem credencial**.
 *
 * O que ele **não** é: um storage de produção. Não tem réplica, CDN, nem
 * versionamento, e a rota local recusa servir quando o driver ativo é o R2
 * (ver `pages/api/v1/storage/[...key].js`), para ninguém achar que existe um
 * caminho alternativo para o bucket.
 */

function storageRoot() {
  return path.resolve(process.cwd(), process.env.STORAGE_LOCAL_DIR || ".storage");
}

/**
 * Caminho no disco para uma chave.
 *
 * A checagem de prefixo é o que impede `games/../../.env.development` de virar
 * leitura de arquivo de configuração: `path.resolve` normaliza os `..`, e o
 * resultado tem de continuar abaixo da raiz.
 */
function resolveObjectPath(key) {
  if (!isSafeStorageKey(key)) {
    throw new Error(`Chave de storage inválida: ${key}`);
  }

  const root = storageRoot();
  const target = path.resolve(root, key);

  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`Chave de storage fora da raiz: ${key}`);
  }

  return target;
}

function localSecret() {
  const secret = process.env.STORAGE_LOCAL_SECRET;

  if (secret) return secret;

  if (process.env.NODE_ENV === "production") {
    throw new Error("STORAGE_LOCAL_SECRET é obrigatório para assinar URLs do storage local.");
  }

  // Valor fixo de desenvolvimento: o arquivo local é descartável e o segredo
  // não protege nada de produção. Fora de produção, exigir configuração só
  // faria o `npm run dev` falhar numa máquina recém-clonada.
  return "jogos-social-storage-local-dev";
}

/**
 * Segredo com que o driver local assina — a rota de transporte precisa do
 * **mesmo** valor para conferir. Exportado para não haver duas cópias da regra
 * ("usa a variável, ou o padrão de desenvolvimento fora de produção").
 */
export function getLocalStorageSecret() {
  return localSecret();
}

/** Caminho público que o navegador usa (a rota que o app serve). */
function publicObjectPath(key) {
  return `/api/v1/storage/${key}`;
}

function signedUrl({ key, method, fileName = "", ttlSeconds }) {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const query = signStorageUrl({ key, method, expiresAt, fileName, secret: localSecret() });

  return `${publicObjectPath(key)}?${query}`;
}

async function createUploadUrl({ key }) {
  return signedUrl({ key, method: "PUT", ttlSeconds: STORAGE_UPLOAD_TTL_SECONDS });
}

async function createDownloadUrl({ key, fileName = "" }) {
  return signedUrl({ key, method: "GET", fileName, ttlSeconds: STORAGE_DOWNLOAD_TTL_SECONDS });
}

/** `null` quando o objeto não existe — é o que distingue "não enviado" de erro. */
async function headObject(key) {
  try {
    const info = await stat(resolveObjectPath(key));
    return { size: info.size };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function deleteObject(key) {
  await rm(resolveObjectPath(key), { force: true });
}

/**
 * Grava um envio vindo da rota local.
 *
 * Escreve em `<chave>.<aleatório>.part` e renomeia no fim: um envio
 * interrompido no meio não deixa o arquivo com tamanho parcial **passando por
 * completo** — e é exatamente esse estado que a confirmação lê para dizer se o
 * upload terminou.
 *
 * @param {string} key
 * @param {import("node:stream").Readable} stream corpo da requisição
 * @param {{maxBytes: number}} options
 * @returns {Promise<{size: number}>}
 */
async function writeObjectFromStream(key, stream, { maxBytes }) {
  const target = resolveObjectPath(key);
  const temporary = `${target}.${process.pid}-${Date.now()}.part`;

  await mkdir(path.dirname(target), { recursive: true });

  const handle = await open(temporary, "w");
  let size = 0;

  try {
    for await (const chunk of stream) {
      size += chunk.length;

      if (size > maxBytes) {
        const error = new Error("Arquivo maior que o limite permitido.");
        error.code = "TOO_LARGE";
        throw error;
      }

      await handle.write(chunk);
    }
  } catch (error) {
    await handle.close();
    await rm(temporary, { force: true });
    throw error;
  }

  await handle.close();
  await rename(temporary, target);

  return { size };
}

/** Leitura para a rota local. `null` quando o objeto não existe. */
async function readObject(key) {
  const target = resolveObjectPath(key);

  try {
    const info = await stat(target);
    return { stream: createReadStream(target), size: info.size };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Grava um objeto inteiro em memória.
 *
 * Existe para o pacote web: na confirmação do envio o zip é aberto e cada
 * arquivo do jogo vira um objeto (`models/gameBuild.js`). São arquivos de
 * alguns KB a alguns MB, e o teto do pacote (`MAX_WEB_BUILD_BYTES`) é quem
 * garante que a soma cabe na memória do processo.
 */
async function putObject(key, data) {
  const target = resolveObjectPath(key);
  const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");

  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, body);

  return { size: body.length };
}

/** Remove tudo abaixo de um prefixo — o inverso de gravar N arquivos. */
async function deletePrefix(prefix) {
  await rm(resolveObjectPath(prefix), { recursive: true, force: true });
}

const local = {
  name: "local",
  createUploadUrl,
  createDownloadUrl,
  headObject,
  deleteObject,
  deletePrefix,
  writeObjectFromStream,
  readObject,
  getObject: readObject,
  putObject,
};

export default local;
