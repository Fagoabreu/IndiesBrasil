import { ValidationError } from "@/infra/errors";
import { InvalidZipError, listZipEntries, normalizeZipEntryPath } from "./zipArchive";

/**
 * Build web: quais arquivos do pacote viram página, e como eles são servidos.
 *
 * O pacote `web` de um jogo chega como zip e é reaproveitado do mesmo objeto que
 * o download entrega — não existe um segundo upload. Na confirmação do envio ele
 * é **aberto e distribuído em objetos menores** (`models/gameBuild.js`), e esta
 * rota serve um objeto por URL: a página do jogo e os arquivos que ela referencia
 * (JS, WASM, atlas, áudio) precisam de endereço próprio, e um zip não tem.
 *
 * ## O manifesto é a lista branca
 *
 * O que a rota serve sai do manifesto gravado na extração, nunca do caminho que
 * o navegador pediu. É por isso que `../` não é um caso especial a tratar: um
 * caminho que não está no manifesto simplesmente não existe. A alternativa —
 * montar a chave do objeto a partir da URL — transformaria a rota num leitor do
 * bucket, com `isSafeStorageKey` como única defesa.
 *
 * ## Tudo aqui é função pura
 *
 * Sem banco, sem storage, sem rede: os limites e as recusas rodam no teste sem
 * Docker e sem credencial de nuvem.
 */

/** Arquivo de entrada aceito, na ordem de preferência. */
export const WEB_ENTRY_FILES = Object.freeze(["index.html", "index.htm"]);

/** Nome do objeto que descreve o pacote extraído, ao lado dos arquivos. */
export const WEB_MANIFEST_FILE = "manifest.json";

/** Versão do manifesto — releitura de um pacote extraído por uma versão antiga. */
export const WEB_MANIFEST_VERSION = 1;

/** Teto de arquivos num pacote: acima disso o jogo não abre num navegador. */
export const MAX_WEB_FILES = 4000;

/**
 * Teto do conteúdo descomprimido.
 *
 * O pacote comprimido é limitado a 100 MB (`MAX_WEB_BUILD_BYTES`), mas zip é
 * compressível a 100:1 e um arquivo de 1 MB pode virar 100 MB na memória do
 * servidor — o mesmo motivo pelo qual o teto do pacote **não** é o teto da
 * extração. 400 MB é folgado para um jogo HTML5 e pequeno o bastante para não
 * derrubar o processo que está servindo o site.
 */
export const MAX_WEB_UNPACKED_BYTES = 400 * 1024 ** 2;

/** Teto por arquivo descomprimido: um `.pck`/`.data` grande é o caso legítimo. */
export const MAX_WEB_UNPACKED_FILE_BYTES = 200 * 1024 ** 2;

/** Prefixo dos objetos do pacote web — irmão do zip, dentro do mesmo build. */
export function webFilesPrefix({ gameId, buildId }) {
  return `games/${gameId}/${buildId}/web`;
}

/** Chave que descreve o pacote extraído (entrada, arquivos, tamanhos). */
export function webManifestKey(prefix) {
  return `${prefix}/${WEB_MANIFEST_FILE}`;
}

/**
 * Chave de um arquivo do pacote.
 *
 * `f<índice>` e não o caminho original: nome de arquivo de build traz espaço,
 * acento e `#`, que `isSafeStorageKey` recusa — e reescrever o nome para caber
 * criaria colisão (`A B.png` e `a-b.png` virariam o mesmo objeto). O índice é
 * único por construção, e o manifesto ao lado é quem diz qual caminho ele serve.
 */
export function webFileStorageKey({ prefix, index }) {
  return `${prefix}/f${index}`;
}

/** A página de entrada do pacote, ou `null` quando não há nenhuma na raiz. */
export function resolveWebEntryPath(paths) {
  const list = (paths || []).filter(Boolean);

  for (const candidate of WEB_ENTRY_FILES) {
    const found = list.find((path) => path.toLowerCase() === candidate);
    if (found) return found;
  }

  return null;
}

/** A linha (vinda do banco) pode ser jogada no navegador? */
export function isPlayableBuild(build) {
  return Boolean(build) && build.platform === "web" && build.status === "ready" && Boolean(build.entry_path);
}

/**
 * Caminho pedido pela rota, normalizado — ou `null` quando é inválido.
 *
 * Reaproveita a normalização do ZIP porque a regra é a mesma: caminho relativo,
 * sem `..`, sem barra inicial, sem caractere de controle.
 */
export function playPathFromSegments(segments) {
  const list = Array.isArray(segments) ? segments : segments ? [segments] : [];

  return normalizeZipEntryPath(list.join("/"));
}

/**
 * Lê o diretório do zip e decide o que será publicado no player.
 *
 * **Não descomprime nada**: devolve os metadados que o chamador precisa para
 * gravar um objeto por arquivo, e as recusas acontecem antes da primeira
 * escrita — pacote errado não pode deixar metade dos objetos no bucket.
 *
 * @param {Buffer} buffer zip completo
 * @returns {{entry_path: string, unpacked_bytes: number, files: Array<{path: string, size: number, entry: object}>}}
 */
export function planWebPackage(buffer) {
  let entries;

  try {
    entries = listZipEntries(buffer);
  } catch (error) {
    if (error instanceof InvalidZipError) {
      throw new ValidationError({
        message: error.message,
        action: "Empacote o build em .zip e envie de novo — envie o conteúdo da pasta, não a pasta.",
      });
    }
    throw error;
  }

  const files = [];
  let unpackedBytes = 0;

  for (const entry of entries) {
    if (entry.isDirectory) continue;

    const path = normalizeZipEntryPath(entry.path);

    // Caminho inválido e lixo de empacotador (`.DS_Store`, `__MACOSX/`) saem em
    // silêncio: recusar o pacote inteiro por causa de um arquivo de cache do
    // macOS puniria o estúdio por um detalhe que não é do jogo.
    if (!path) continue;

    if (entry.uncompressedSize > MAX_WEB_UNPACKED_FILE_BYTES) {
      throw new ValidationError({
        message: `O arquivo ${path} tem ${formatMegabytes(entry.uncompressedSize)} descomprimido e o limite por arquivo é ${formatMegabytes(MAX_WEB_UNPACKED_FILE_BYTES)}.`,
        action: "Reduza o arquivo ou divida o conteúdo em mais de um.",
      });
    }

    unpackedBytes += entry.uncompressedSize;

    if (unpackedBytes > MAX_WEB_UNPACKED_BYTES) {
      throw new ValidationError({
        message: `O pacote passa de ${formatMegabytes(MAX_WEB_UNPACKED_BYTES)} depois de descomprimido.`,
        action: "Um build web maior que isso não abre num navegador — otimize os assets antes de publicar.",
      });
    }

    if (files.length >= MAX_WEB_FILES) {
      throw new ValidationError({
        message: `O pacote tem mais de ${MAX_WEB_FILES} arquivos.`,
        action: "Junte os assets em um pacote só (atlas, `.pck`, `.data`) e envie de novo.",
      });
    }

    files.push({ path, size: entry.uncompressedSize, entry });
  }

  if (files.length === 0) {
    throw new ValidationError({
      message: "O pacote não tem nenhum arquivo que possa ser servido.",
      action: "Envie o build em .zip com o conteúdo da pasta do jogo.",
    });
  }

  const entryPath = resolveWebEntryPath(files.map((file) => file.path));

  if (!entryPath) {
    throw new ValidationError({
      message: "O pacote web não tem um index.html na raiz.",
      action: "Compacte o **conteúdo** da pasta do build, não a pasta: o index.html precisa estar no topo do zip.",
    });
  }

  return { entry_path: entryPath, unpacked_bytes: unpackedBytes, files };
}

function formatMegabytes(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * `Content-Type` pelo que o jogo pediu.
 *
 * Importa porque o navegador **executa** o que recebe: servir JS como
 * `application/octet-stream` com `X-Content-Type-Options: nosniff` faz o motor
 * não carregar. A tabela cobre o que empacotadores de Godot, Unity, GameMaker e
 * Construct emitem; o resto cai em binário, que é o padrão seguro.
 */
const CONTENT_TYPES = Object.freeze({
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  svg: "image/svg+xml",
  wasm: "application/wasm",
  data: "application/octet-stream",
  pck: "application/octet-stream",
  mem: "application/octet-stream",
  symbols: "application/octet-stream",
  unityweb: "application/octet-stream",
  bin: "application/octet-stream",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  bmp: "image/bmp",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  ttf: "font/ttf",
  otf: "font/otf",
  woff: "font/woff",
  woff2: "font/woff2",
});

/** Tipo do arquivo servido ao player; desconhecido vira binário. */
export function contentTypeForPlayPath(path) {
  const match = /\.([a-z0-9]+)$/i.exec(String(path || ""));

  if (!match) return "application/octet-stream";

  return CONTENT_TYPES[match[1].toLowerCase()] || "application/octet-stream";
}
