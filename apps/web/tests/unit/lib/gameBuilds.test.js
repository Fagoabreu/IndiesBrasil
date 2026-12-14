import {
  BUILD_ACCESS,
  BUILD_KINDS,
  MAX_BUILD_BYTES,
  MAX_SOURCE_TAG_LENGTH,
  buildFileExtension,
  buildStorageKey,
  isDownloadableBuild,
  sanitizeBuildFileName,
  sanitizeSourceCommit,
  sanitizeSourceTag,
  validateBuildInput,
} from "@/lib/gameBuilds";

/**
 * Regras dos arquivos de jogo.
 *
 * O que a plataforma aceita como build é o primeiro filtro de custo: cada
 * arquivo publicado é armazenamento pago por mês, e o envio é direto ao bucket
 * (o servidor não vê o conteúdo). Estes casos fixam a validação que roda
 * **antes** de qualquer escrita — plataforma, extensão, tamanho e quem baixa.
 */

describe("Validação do envio de build", () => {
  test("Aceita zip de Windows e assume download livre por padrão", () => {
    expect(
      validateBuildInput({
        platform: "windows",
        file_name: "MeuJogo-v1.0.zip",
        size_bytes: 1024,
      }),
    ).toEqual({
      kind: BUILD_KINDS.full,
      platform: "windows",
      file_name: "MeuJogo-v1.0.zip",
      size_bytes: 1024,
      access: BUILD_ACCESS.open,
      // Upload pela tela não informa procedência: os dois campos são nulos, e o
      // teste fixa isso para a esteira não virar requisito do envio manual.
      source_tag: null,
      source_commit: null,
    });
  });

  test("Aceita demo e mantém o tipo informado", () => {
    const result = validateBuildInput({
      kind: BUILD_KINDS.demo,
      platform: "windows",
      file_name: "Demo.zip",
      size_bytes: 1024,
    });

    expect(result.kind).toBe(BUILD_KINDS.demo);
  });

  test("Recusa tipo de arquivo desconhecido", () => {
    expect(() => validateBuildInput({ kind: "patch", platform: "windows", file_name: "jogo.zip", size_bytes: 10 })).toThrow(/Tipo de arquivo/);
  });

  test("Aceita build web em zip com acesso restrito", () => {
    const result = validateBuildInput({
      platform: "web",
      file_name: "jogo-web.zip",
      size_bytes: "2048",
      access: BUILD_ACCESS.entitled,
    });

    expect(result.size_bytes).toBe(2048);
    expect(result.access).toBe(BUILD_ACCESS.entitled);
  });

  test("Recusa plataforma fora do catálogo", () => {
    expect(() => validateBuildInput({ platform: "ps5", file_name: "jogo.zip", size_bytes: 10 })).toThrow(/Escolha a plataforma/);
  });

  test("Recusa extensão que a plataforma não aceita", () => {
    expect(() => validateBuildInput({ platform: "windows", file_name: "jogo.apk", size_bytes: 10 })).toThrow(/Windows/);
    expect(() => validateBuildInput({ platform: "android", file_name: "jogo.dmg", size_bytes: 10 })).toThrow(/Android/);
  });

  test("Recusa arquivo sem extensão", () => {
    expect(() => validateBuildInput({ platform: "linux", file_name: "jogo", size_bytes: 10 })).toThrow(/extensão|precisa ser/);
  });

  test("Recusa tamanho ausente ou acima do teto por arquivo", () => {
    expect(() => validateBuildInput({ platform: "windows", file_name: "jogo.zip" })).toThrow(/tamanho/);
    expect(() => validateBuildInput({ platform: "windows", file_name: "jogo.zip", size_bytes: MAX_BUILD_BYTES + 1 })).toThrow(/limite por slot/);
  });

  test("Recusa opção de acesso desconhecida", () => {
    expect(() => validateBuildInput({ platform: "windows", file_name: "jogo.zip", size_bytes: 10, access: "todo-mundo" })).toThrow(
      /quem pode baixar/,
    );
  });
});

describe("Nome e chave do arquivo", () => {
  test("Descarta o caminho que o navegador manda", () => {
    expect(sanitizeBuildFileName("C:\\fakepath\\MeuJogo.zip")).toBe("MeuJogo.zip");
    expect(sanitizeBuildFileName("/home/dev/MeuJogo.zip")).toBe("MeuJogo.zip");
  });

  test("Remove aspas, que quebrariam o Content-Disposition", () => {
    expect(sanitizeBuildFileName('Meu "Jogo".zip')).toBe("Meu Jogo.zip");
  });

  test("Reconhece extensão composta em minúsculas", () => {
    expect(buildFileExtension("Jogo.TAR.GZ")).toBe(".tar.gz");
    expect(buildFileExtension("Jogo.ZIP")).toBe(".zip");
    expect(buildFileExtension("Jogo")).toBe("");
  });

  test("A chave fica sob o jogo e a build, com o nome normalizado", () => {
    const key = buildStorageKey({
      gameId: "jogo-1",
      buildId: "build-1",
      fileName: "Ação Épica — v1.zip",
    });

    expect(key).toBe("games/jogo-1/build-1/acao-epica-v1.zip");
  });

  test("Duas builds do mesmo arquivo não colidem", () => {
    const first = buildStorageKey({ gameId: "jogo-1", buildId: "build-1", fileName: "jogo.zip" });
    const second = buildStorageKey({ gameId: "jogo-1", buildId: "build-2", fileName: "jogo.zip" });

    expect(first).not.toBe(second);
  });
});

describe("Estado do download", () => {
  test("Só a linha pronta é baixável", () => {
    expect(isDownloadableBuild({ status: "ready" })).toBe(true);
    expect(isDownloadableBuild({ status: "pending" })).toBe(false);
    expect(isDownloadableBuild(null)).toBe(false);
  });
});

/**
 * Procedência: o que a esteira manda junto do arquivo (`source_tag`/`commit`).
 *
 * É metadado de **exibição** — o servidor não confere contra o Git, porque a
 * única prova que a plataforma dá é o token que autenticou o envio. Por isso a
 * regra aqui é "normalize e não derrube a publicação": valor estranho vira
 * nulo, nunca erro.
 */
describe("Procedência do envio", () => {
  test("Guarda tag e commit normalizados", () => {
    const result = validateBuildInput({
      platform: "windows",
      file_name: "jogo.zip",
      size_bytes: 10,
      source_tag: "  v1.2.0  ",
      source_commit: "A1B2C3D4E5F6",
    });

    expect(result.source_tag).toBe("v1.2.0");
    expect(result.source_commit).toBe("a1b2c3d4e5f6");
  });

  test("Tag sem conteúdo vira nula e não é erro", () => {
    expect(sanitizeSourceTag("   ")).toBeNull();
    expect(sanitizeSourceTag(null)).toBeNull();
  });

  test("Commit fora do formato hexadecimal é descartado, sem derrubar o envio", () => {
    expect(sanitizeSourceCommit("release-final")).toBeNull();
    expect(sanitizeSourceCommit("abc")).toBeNull();
    expect(sanitizeSourceCommit(undefined)).toBeNull();
  });

  test("Tag longa é cortada e caractere de controle sai", () => {
    const longTag = "v".repeat(MAX_SOURCE_TAG_LENGTH + 20);

    expect(sanitizeSourceTag(longTag)).toHaveLength(MAX_SOURCE_TAG_LENGTH);
    expect(sanitizeSourceTag("v1\u0000.0")).toBe("v1.0");
  });
});
