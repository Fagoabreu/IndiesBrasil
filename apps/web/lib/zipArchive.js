import { inflateRawSync } from "node:zlib";

/**
 * Leitor de ZIP — o mínimo para servir um build web, sem dependência nova.
 *
 * O pacote `web` de um jogo é um zip de arquivos estáticos (HTML/JS/WASM). Para
 * rodá-lo no navegador é preciso **um arquivo por URL**, e o zip precisa ser
 * aberto em algum lugar. Este módulo abre: lê o diretório central e descomprime
 * uma entrada por vez.
 *
 * ## Por que não uma biblioteca
 *
 * `unzipper`/`adm-zip`/`jszip` resolvem isto com dezenas de dependências
 * transitivas a mais, para ler um formato estável e cujo descompressor o Node já
 * traz (`zlib.inflateRawSync`). O que este leitor **não** faz é o que também não
 * precisa fazer aqui: ZIP64 (arquivo acima de 2 GB — o teto do pacote web é
 * 100 MB), entrada com senha e método de compressão que não seja `stored` ou
 * `deflate`, que é tudo o que um empacotador de HTML5 produz.
 *
 * ## O que este módulo **não** decide
 *
 * Quais arquivos entram, quanto pesa o conjunto e qual é a página de entrada são
 * regras de produto (`lib/gamePlay.js`). Aqui é só formato: nada de rede, disco
 * ou banco — o teste roda com um buffer montado à mão.
 */

const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

/** Tamanho do registro de fim de diretório central (EOCD). */
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;
const CENTRAL_DIRECTORY_ENTRY_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;

/** Comentário do zip é o que vem depois do EOCD; limite do formato, em bytes. */
const MAX_ARCHIVE_COMMENT_LENGTH = 0xffff;

/** Métodos de compressão que existem num pacote web. */
export const ZIP_METHOD = Object.freeze({
  stored: 0,
  deflate: 8,
});

/** O buffer não é um ZIP que este leitor entenda (formato, ZIP64 ou corrompido). */
export class InvalidZipError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidZipError";
  }
}

/**
 * Posição do EOCD, procurando de trás para frente.
 *
 * O EOCD é o único registro que **diz onde está o resto**: sem ele não há
 * diretório central, e sem diretório central não há nome de arquivo. A busca é
 * para trás porque o registro fica no fim, e só o candidato que termina
 * exatamente no fim do buffer vale — o comentário do zip pode conter os mesmos
 * quatro bytes.
 */
function findEndOfCentralDirectory(buffer) {
  const lastPossible = buffer.length - END_OF_CENTRAL_DIRECTORY_SIZE;

  if (lastPossible < 0) return -1;

  const firstPossible = Math.max(0, lastPossible - MAX_ARCHIVE_COMMENT_LENGTH);

  for (let offset = lastPossible; offset >= firstPossible; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== END_OF_CENTRAL_DIRECTORY_SIGNATURE) continue;

    const commentLength = buffer.readUInt16LE(offset + 20);

    if (offset + END_OF_CENTRAL_DIRECTORY_SIZE + commentLength === buffer.length) return offset;
  }

  return -1;
}

/** O buffer é um zip legível por `listZipEntries`? */
export function isZipBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) return false;
  if (buffer.length < END_OF_CENTRAL_DIRECTORY_SIZE) return false;

  return findEndOfCentralDirectory(buffer) >= 0;
}

/**
 * Entradas do arquivo, na ordem do diretório central.
 *
 * Devolve **metadados**, não conteúdo: um pacote web tem centenas de arquivos e
 * o chamador decide o que fazer com eles (`lib/gamePlay.js` recusa o que não
 * pode ser servido) antes de descomprimir qualquer byte.
 *
 * Cada item traz `headerOffset`, o suficiente para `readZipEntry` achar os bytes
 * sem varrer o arquivo de novo.
 *
 * @param {Buffer} buffer
 * @returns {Array<{path: string, method: number, compressedSize: number, uncompressedSize: number, isDirectory: boolean, headerOffset: number}>}
 */
export function listZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new InvalidZipError("O arquivo enviado não é um pacote binário.");
  }

  const endOfCentralDirectory = findEndOfCentralDirectory(buffer);

  if (endOfCentralDirectory < 0) {
    throw new InvalidZipError("O arquivo enviado não é um ZIP válido.");
  }

  const total = buffer.readUInt16LE(endOfCentralDirectory + 10);
  const directoryOffset = buffer.readUInt32LE(endOfCentralDirectory + 16);

  // ZIP64 é o caminho do formato para arquivos acima de 4 GB. O teto do pacote
  // web é 100 MB: recusar aqui é mais honesto do que ler o campo baixo e servir
  // um pacote pela metade.
  if (total === 0xffff || directoryOffset === 0xffffffff) {
    throw new InvalidZipError("O pacote usa ZIP64, que não é aceito em build web.");
  }

  let offset = directoryOffset;
  const entries = [];

  for (let index = 0; index < total; index += 1) {
    if (offset + CENTRAL_DIRECTORY_ENTRY_SIZE > buffer.length) {
      throw new InvalidZipError("O diretório do ZIP termina fora do arquivo enviado.");
    }

    if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new InvalidZipError("O diretório do ZIP está corrompido.");
    }

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const headerOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + CENTRAL_DIRECTORY_ENTRY_SIZE;

    if (nameStart + nameLength > buffer.length) {
      throw new InvalidZipError("O nome de uma entrada do ZIP termina fora do arquivo enviado.");
    }

    const path = buffer.toString("utf8", nameStart, nameStart + nameLength);

    entries.push({
      path,
      method,
      compressedSize,
      uncompressedSize,
      isDirectory: path.endsWith("/"),
      headerOffset,
    });

    offset = nameStart + nameLength + extraLength + commentLength;
  }

  return entries;
}

/**
 * Conteúdo de uma entrada, já descomprimido.
 *
 * O tamanho é conferido contra o que o diretório central declarou: um zip
 * truncado no meio descomprime *alguma coisa*, e essa coisa não pode ser
 * servida como se fosse o arquivo do jogo.
 *
 * @param {Buffer} buffer
 * @param {{method: number, compressedSize: number, uncompressedSize: number, headerOffset: number}} entry
 * @returns {Buffer}
 */
export function readZipEntry(buffer, entry) {
  const headerOffset = entry.headerOffset;

  if (headerOffset + LOCAL_HEADER_SIZE > buffer.length) {
    throw new InvalidZipError("Uma entrada do ZIP aponta para fora do arquivo enviado.");
  }

  if (buffer.readUInt32LE(headerOffset) !== LOCAL_HEADER_SIGNATURE) {
    throw new InvalidZipError("O cabeçalho local de uma entrada do ZIP está corrompido.");
  }

  // O cabeçalho local repete nome e extra com tamanhos próprios: usar os do
  // diretório central daria o endereço errado dos dados quando o empacotador
  // gravou extras diferentes nos dois lugares.
  const nameLength = buffer.readUInt16LE(headerOffset + 26);
  const extraLength = buffer.readUInt16LE(headerOffset + 28);
  const dataStart = headerOffset + LOCAL_HEADER_SIZE + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataEnd > buffer.length) {
    throw new InvalidZipError("Os dados de uma entrada do ZIP terminam fora do arquivo enviado.");
  }

  const compressed = buffer.subarray(dataStart, dataEnd);
  let data;

  if (entry.method === ZIP_METHOD.stored) {
    data = Buffer.from(compressed);
  } else if (entry.method === ZIP_METHOD.deflate) {
    data = inflateRawSync(compressed);
  } else {
    throw new InvalidZipError(`Método de compressão ${entry.method} não é aceito em build web.`);
  }

  if (data.length !== entry.uncompressedSize) {
    throw new InvalidZipError("Uma entrada do ZIP foi descomprimida com tamanho diferente do anunciado.");
  }

  return data;
}

/**
 * Caminho relativo normalizado, ou `null` quando a entrada não deve virar arquivo.
 *
 * `null` cobre diretório, lixo de empacotador (`__MACOSX/`, `.DS_Store`,
 * `Thumbs.db`) e qualquer caminho que tentaria sair da raiz — inclusive
 * `C:\...`, que é o que o Explorador do Windows grava quando alguém "compacta
 * como zip" uma pasta.
 *
 * @param {string} rawPath
 * @returns {string|null}
 */
export function normalizeZipEntryPath(rawPath) {
  const unified = String(rawPath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");

  if (!unified || unified.endsWith("/")) return null;
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) return null;
  if (unified.includes("\u0000")) return null;

  const segments = unified.split("/");

  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return null;
  if (segments[0] === "__MACOSX") return null;

  const base = segments[segments.length - 1];

  if (base === ".DS_Store" || base === "Thumbs.db") return null;

  return segments.join("/");
}
