import { buildWebPackage, buildZip } from "tests/helpers/zipFixture";
import { InvalidZipError, isZipBuffer, listZipEntries, normalizeZipEntryPath, readZipEntry } from "@/lib/zipArchive";

/**
 * Leitor de ZIP do pacote web.
 *
 * O caso que justifica os testes não é o zip feliz: é o **zip de verdade** que
 * sai de um empacotador — com acento no nome, `__MACOSX/` do Finder, `.DS_Store`
 * e, no Windows, o caminho absoluto que o "compactar como zip" às vezes grava.
 * Cada um desses já quebrou uma extração na vida real.
 */

function findEntry(entries, path) {
  return entries.find((entry) => entry.path === path);
}

describe("Leitura do diretório central", () => {
  test("Lista as entradas com tamanho e método", () => {
    const archive = buildZip([
      { path: "index.html", data: "<html></html>" },
      { path: "assets/game.js", data: "console.log(1)" },
    ]);

    const entries = listZipEntries(archive);

    expect(entries).toHaveLength(2);
    expect(findEntry(entries, "index.html").method).toBe(8);
    expect(findEntry(entries, "assets/game.js").compressedSize).toBeGreaterThan(0);
    expect(findEntry(entries, "index.html").isDirectory).toBe(false);
  });

  test("Recusa buffer que não é zip", () => {
    expect(isZipBuffer(Buffer.from("conteudo-de-build"))).toBe(false);
    expect(() => listZipEntries(Buffer.from("conteudo-de-build"))).toThrow(InvalidZipError);
  });

  test("Recusa zip truncado em vez de devolver diretório pela metade", () => {
    const archive = buildZip([{ path: "index.html", data: "x".repeat(2048) }]);
    const truncated = archive.subarray(0, archive.length - 10);

    expect(() => listZipEntries(truncated)).toThrow(InvalidZipError);
  });
});

describe("Conteúdo das entradas", () => {
  test("Descomprime entrada `deflate` e entrega entrada `stored` igual ao original", () => {
    const archive = buildZip([
      { path: "index.html", data: "deflate-payload" },
      { path: "raw.bin", data: "stored-payload", stored: true },
    ]);

    const entries = listZipEntries(archive);

    expect(readZipEntry(archive, findEntry(entries, "index.html")).toString()).toBe("deflate-payload");
    expect(readZipEntry(archive, findEntry(entries, "raw.bin")).toString()).toBe("stored-payload");
  });

  test("Recusa método de compressão que não seja stored ou deflate", () => {
    const archive = buildZip([{ path: "index.html", data: "x" }]);
    const [entry] = listZipEntries(archive);

    expect(() => readZipEntry(archive, { ...entry, method: 12 })).toThrow(InvalidZipError);
  });

  test("Mantém o nome em UTF-8 — o build do estúdio brasileiro tem acento", () => {
    const archive = buildZip([{ path: "imagens/coração.png", data: "png" }]);

    expect(listZipEntries(archive)[0].path).toBe("imagens/coração.png");
  });
});

describe("Normalização de caminho", () => {
  test("Aceita caminho relativo e normaliza a barra do Windows", () => {
    expect(normalizeZipEntryPath("assets\\game.js")).toBe("assets/game.js");
    expect(normalizeZipEntryPath("./index.html")).toBe("index.html");
  });

  test("Recusa o que sairia da raiz", () => {
    expect(normalizeZipEntryPath("../segredo.txt")).toBeNull();
    expect(normalizeZipEntryPath("/etc/passwd")).toBeNull();
    expect(normalizeZipEntryPath("C:\\Users\\dev\\index.html")).toBeNull();
    expect(normalizeZipEntryPath("assets/../../index.html")).toBeNull();
  });

  test("Ignora diretório e cache de sistema operacional", () => {
    expect(normalizeZipEntryPath("assets/")).toBeNull();
    expect(normalizeZipEntryPath("__MACOSX/._index.html")).toBeNull();
    expect(normalizeZipEntryPath(".DS_Store")).toBeNull();
    expect(normalizeZipEntryPath("Thumbs.db")).toBeNull();
  });
});

describe("Pacote web de exemplo", () => {
  test("Tem index.html na raiz e é lido inteiro", () => {
    const archive = buildWebPackage();
    const entries = listZipEntries(archive);
    const paths = entries.map((entry) => entry.path);

    expect(isZipBuffer(archive)).toBe(true);
    expect(paths).toEqual(["index.html", "game.js", "assets/logo.svg"]);
    expect(readZipEntry(archive, findEntry(entries, "game.js")).toString()).toContain("console.log");
  });
});
