import { buildWebPackage, buildZip } from "tests/helpers/zipFixture";
import { MAX_WEB_BUILD_BYTES, validateBuildInput } from "@/lib/gameBuilds";
import {
  MAX_WEB_FILES,
  contentTypeForPlayPath,
  isPlayableBuild,
  planWebPackage,
  playPathFromSegments,
  resolveWebEntryPath,
  webFileStorageKey,
  webFilesPrefix,
  webManifestKey,
} from "@/lib/gamePlay";

/**
 * Regras do pacote web: o que publica, o que é recusado e como cada arquivo é
 * endereçado.
 *
 * A recusa é a parte que importa: o zip é aberto **no servidor**, na confirmação
 * do envio. Um pacote com `index.html` dentro de uma pasta, um zip bomb ou um
 * arquivo gigante não podem virar metade do jogo no bucket.
 */

describe("Entrada do pacote", () => {
  test("Acha o index.html na raiz, em qualquer caixa", () => {
    expect(resolveWebEntryPath(["assets/a.png", "index.html"])).toBe("index.html");
    expect(resolveWebEntryPath(["Index.HTML"])).toBe("Index.HTML");
    expect(resolveWebEntryPath(["index.htm"])).toBe("index.htm");
  });

  test("Não aceita index.html dentro de subpasta", () => {
    expect(resolveWebEntryPath(["build/index.html", "build/game.js"])).toBeNull();
  });
});

describe("Plano de publicação", () => {
  test("Lista os arquivos do pacote e aponta a entrada", () => {
    const plan = planWebPackage(buildWebPackage());

    expect(plan.entry_path).toBe("index.html");
    expect(plan.files.map((file) => file.path)).toEqual(["index.html", "game.js", "assets/logo.svg"]);
    expect(plan.unpacked_bytes).toBeGreaterThan(0);
    expect(plan.files[0].size).toBeGreaterThan(0);
  });

  test("Ignora lixo de empacotador em vez de recusar o pacote", () => {
    const archive = buildZip([
      { path: "index.html", data: "<html></html>" },
      { path: "__MACOSX/._index.html", data: "lixo" },
      { path: ".DS_Store", data: "lixo" },
      { path: "assets/", data: "" },
    ]);

    const plan = planWebPackage(archive);

    expect(plan.files.map((file) => file.path)).toEqual(["index.html"]);
  });

  test("Recusa pacote sem index.html na raiz", () => {
    const archive = buildZip([{ path: "jogo/index.html", data: "<html></html>" }]);

    expect(() => planWebPackage(archive)).toThrow(/index\.html na raiz/);
  });

  test("Recusa zip inválido com mensagem acionável", () => {
    expect(() => planWebPackage(Buffer.from("nao-e-zip"))).toThrow(/ZIP válido/);
  });

  test("Recusa pacote com arquivos demais", () => {
    const files = [{ path: "index.html", data: "<html></html>" }];

    for (let index = 0; index < MAX_WEB_FILES; index += 1) {
      files.push({ path: `assets/${index}.txt`, data: "x" });
    }

    expect(() => planWebPackage(buildZip(files))).toThrow(/arquivos/);
  });
});

describe("Endereçamento dos arquivos", () => {
  test("Prefixo e chaves ficam dentro do build, ao lado do zip", () => {
    const prefix = webFilesPrefix({ gameId: "game-1", buildId: "build-1" });

    expect(prefix).toBe("games/game-1/build-1/web");
    expect(webManifestKey(prefix)).toBe("games/game-1/build-1/web/manifest.json");
    // Índice, não caminho: nome de asset trazer acento/espaço é a regra, e
    // `isSafeStorageKey` recusaria a chave.
    expect(webFileStorageKey({ prefix, index: 0 })).toBe("games/game-1/build-1/web/f0");
  });

  test("Caminho pedido pela URL é normalizado e pode vir em segmentos", () => {
    expect(playPathFromSegments(["assets", "logo.svg"])).toBe("assets/logo.svg");
    expect(playPathFromSegments("index.html")).toBe("index.html");
    expect(playPathFromSegments(["..", "segredo"])).toBeNull();
  });
});

describe("Tipo de conteúdo servido", () => {
  test("Serve o que o motor precisa executar com o tipo certo", () => {
    expect(contentTypeForPlayPath("index.html")).toMatch(/^text\/html/);
    expect(contentTypeForPlayPath("game.js")).toMatch(/^text\/javascript/);
    expect(contentTypeForPlayPath("engine.wasm")).toBe("application/wasm");
    expect(contentTypeForPlayPath("audio/theme.ogg")).toBe("audio/ogg");
  });

  test("Desconhecido vira binário, sem inventar tipo", () => {
    expect(contentTypeForPlayPath("jogo.pck")).toBe("application/octet-stream");
    expect(contentTypeForPlayPath("arquivo.semextensao")).toBe("application/octet-stream");
  });
});

describe("Build jogável", () => {
  test("Só é jogável o build web pronto e extraído", () => {
    expect(isPlayableBuild({ platform: "web", status: "ready", entry_path: "index.html" })).toBe(true);
    expect(isPlayableBuild({ platform: "web", status: "ready", entry_path: null })).toBe(false);
    expect(isPlayableBuild({ platform: "windows", status: "ready", entry_path: "index.html" })).toBe(false);
    expect(isPlayableBuild({ platform: "web", status: "pending", entry_path: "index.html" })).toBe(false);
  });
});

describe("Teto do pacote web", () => {
  test("Recusa pacote web acima do limite próprio, antes de qualquer escrita", () => {
    expect(() =>
      validateBuildInput({
        platform: "web",
        file_name: "jogo-web.zip",
        size_bytes: MAX_WEB_BUILD_BYTES + 1,
      }),
    ).toThrow(/limite para jogar no navegador/);
  });

  test("O mesmo tamanho passa em plataforma de desktop", () => {
    const result = validateBuildInput({
      platform: "windows",
      file_name: "jogo.zip",
      size_bytes: MAX_WEB_BUILD_BYTES + 1,
    });

    expect(result.platform).toBe("windows");
  });
});
