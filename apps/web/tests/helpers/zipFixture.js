import { deflateRawSync } from "node:zlib";

/**
 * Monta um ZIP de verdade, em memória, para os testes do pacote web.
 *
 * O caminho testado é o **real**: o zip vai pelo PUT assinado para o storage
 * local, a confirmação o abre com `lib/zipArchive.js` e o player serve os
 * arquivos. Um mock de `listZipEntries` provaria que o teste chama a função, não
 * que um zip de empacotador de jogo é lido — e é justamente aí que mora o risco
 * (nome com acento, `__MACOSX/`, `.DS_Store`, `C:\...` dentro do arquivo).
 *
 * Grava as entradas com os cabeçalhos mínimos que o leitor usa: local header,
 * diretório central e EOCD. Sem ZIP64, `extra` ou comentário — nada disso existe
 * num pacote de build web, e o leitor recusa ZIP64 explicitamente.
 */

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_DIRECTORY_ENTRY_SIZE = 46;
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const CRC_TABLE = (() => {
  const table = new Int32Array(256);

  for (let index = 0; index < 256; index += 1) {
    let value = index;

    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }

    table[index] = value;
  }

  return table;
})();

function crc32(buffer) {
  let crc = -1;

  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ -1) >>> 0;
}

/**
 * @param {Array<{path: string, data?: string|Buffer, stored?: boolean}>} files
 * @returns {Buffer}
 */
export function buildZip(files) {
  const chunks = [];
  const directory = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data ?? ""), "utf8");
    const stored = file.stored === true;
    const compressed = stored ? data : deflateRawSync(data);
    const checksum = crc32(data);
    const method = stored ? METHOD_STORED : METHOD_DEFLATE;

    const local = Buffer.alloc(LOCAL_HEADER_SIZE + name.length);
    local.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, LOCAL_HEADER_SIZE);

    const central = Buffer.alloc(CENTRAL_DIRECTORY_ENTRY_SIZE + name.length);
    central.writeUInt32LE(CENTRAL_DIRECTORY_SIGNATURE, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, CENTRAL_DIRECTORY_ENTRY_SIZE);

    chunks.push(local, compressed);
    directory.push(central);
    offset += local.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(directory);
  const end = Buffer.alloc(END_OF_CENTRAL_DIRECTORY_SIZE);

  end.writeUInt32LE(END_OF_CENTRAL_DIRECTORY_SIGNATURE, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralDirectory, end]);
}

/**
 * Pacote web mínimo e jogável: `index.html` na raiz, um script ao lado e um
 * asset numa subpasta — o suficiente para provar que caminho relativo e
 * subdiretório funcionam no player.
 */
export function buildWebPackage() {
  return buildZip([
    { path: "index.html", data: '<!doctype html><html><body><script src="game.js"></script>jogo</body></html>' },
    { path: "game.js", data: "console.log('jogo');" },
    { path: "assets/logo.svg", data: "<svg xmlns='http://www.w3.org/2000/svg'></svg>" },
  ]);
}
