import {
  BUILD_ACCESS,
  MAX_BUILD_BYTES,
  buildFileExtension,
  buildStorageKey,
  isDownloadableBuild,
  sanitizeBuildFileName,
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
      platform: "windows",
      file_name: "MeuJogo-v1.0.zip",
      size_bytes: 1024,
      access: BUILD_ACCESS.open,
    });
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
    expect(() => validateBuildInput({ platform: "windows", file_name: "jogo.zip", size_bytes: MAX_BUILD_BYTES + 1 })).toThrow(/limite por arquivo/);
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
