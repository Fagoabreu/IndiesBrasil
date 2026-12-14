import { ValidationError } from "@/infra/errors";
import { formatBytesPtBr } from "./bytes";

/**
 * Arquivos de jogo (builds), em funções puras.
 *
 * Este módulo é o **registro único** das decisões de armazenamento: quais
 * plataformas existem, quanto cabe num arquivo, quantos arquivos um jogo pode
 * ter e quem pode baixar. A rota, o model e a tela importam daqui — a
 * constante não mora na rota porque a página também a usa, e um `import` de
 * model arrastaria o pool do Postgres para o bundle do cliente.
 *
 * **Nada aqui toca rede, disco ou banco.** Quem fala com o storage é
 * `infra/storage/*`; quem fala com o banco é `models/gameBuild.js`. Assim o
 * teste das regras roda sem Docker, sem credencial de nuvem e sem migration.
 *
 * ## Um slot por plataforma, não uma pilha de arquivos
 *
 * O primeiro risco escrito no roadmap é que **banda cresce com o sucesso**: um
 * jogo de 300 MB baixado mil vezes é 300 GB de egress. Com R2 o custo de saída
 * sai da conta, mas o **armazenamento** continua sendo pago por GB/mês e o
 * arquivo publicado fica lá indefinidamente. Por isso o desenho não é "quantos
 * arquivos couberem": cada plataforma tem **um** slot (`windows`, `macos`,
 * `linux`, `android`, `web`) e o jogo tem **um** slot de demo. Um envio novo
 * substitui o anterior do mesmo slot em vez de somar, e o pior caso por obra
 * fica conhecido — 5 pacotes completos + 1 demo, cada um até `MAX_BUILD_BYTES`
 * (1 GiB). O custo de armazenamento é mostrado ao estúdio em
 * `STORAGE_COST_LABEL`.
 */

/** Plataformas com build, com as extensões que cada uma aceita. */
export const BUILD_PLATFORMS = Object.freeze([
  { id: "windows", label: "Windows", extensions: [".zip", ".7z", ".exe", ".msi"] },
  { id: "macos", label: "macOS", extensions: [".zip", ".7z", ".dmg", ".pkg"] },
  { id: "linux", label: "Linux", extensions: [".zip", ".7z", ".tar.gz", ".tgz", ".appimage", ".deb"] },
  { id: "android", label: "Android", extensions: [".apk", ".zip"] },
  // Build web é um pacote de arquivos estáticos (HTML5/WebGL/WASM) entregue em
  // zip. Diferente das outras plataformas, ele também **roda** no site: na
  // confirmação o zip é aberto e cada arquivo vira um objeto, servido arquivo
  // por arquivo para o `iframe` de `/jogos/[slug]/jogar` (`lib/gamePlay.js`).
  { id: "web", label: "Navegador (pacote web)", extensions: [".zip"] },
]);

/** Ids válidos, na ordem do catálogo. */
export const BUILD_PLATFORM_IDS = Object.freeze(BUILD_PLATFORMS.map((platform) => platform.id));

/**
 * Quem pode baixar.
 *
 * `open` é o padrão: jogo gratuito, demo, jam. `entitled` cobre o jogo pago —
 * e a licença vem de `game_entitlements`, nunca do preço na loja (o preço muda,
 * a licença não).
 */
export const BUILD_ACCESS = Object.freeze({
  open: "open",
  entitled: "entitled",
});

export const BUILD_ACCESS_LABELS = Object.freeze({
  open: "Download livre",
  entitled: "Só para quem comprou",
});

export const BUILD_ACCESS_HINTS = Object.freeze({
  open: "Qualquer visitante baixa o arquivo.",
  entitled: "Exige uma licença do jogo registrada na plataforma.",
});

/** Ciclo de vida de uma linha de `game_builds`. */
export const BUILD_STATUS = Object.freeze({
  pending: "pending",
  ready: "ready",
});

/**
 * Teto por arquivo — e, portanto, por slot: 1 GiB.
 *
 * O limite é do **slot**, não da conta: cada plataforma tem um espaço só, e
 * reenviar substitui o pacote anterior. Assim o pior caso por jogo é previsível
 * (5 pacotes completos + 1 demo) e o número cabe numa frase para o estúdio.
 */
export const MAX_BUILD_BYTES = 1 * 1024 ** 3;

/**
 * Teto do pacote `web`: 100 MB.
 *
 * Um build web não é um instalador: ele é **baixado de novo** a cada partida, no
 * navegador de quem está jogando, e 300 MB de WASM num 4G é um jogo que ninguém
 * abre. Baixar o teto de 1 GiB para 100 MB aqui é o que impede publicar um pacote
 * que tecnicamente sobe e na prática não roda.
 *
 * O número também protege o servidor: na confirmação do envio o zip é aberto
 * para distribuir os arquivos que o player serve (`models/gameBuild.js`), e essa
 * leitura acontece em memória.
 */
export const MAX_WEB_BUILD_BYTES = 100 * 1024 ** 2;

/**
 * Tipos de arquivo: a **versão completa** de uma plataforma ou a **demo**.
 *
 * A demo ocupa um slot próprio, separado das cinco plataformas: um jogo pode ter
 * a demo e o jogo completo ao mesmo tempo, e reenviar a demo não toca nos
 * pacotes completos.
 */
export const BUILD_KINDS = Object.freeze({
  full: "full",
  demo: "demo",
});

export const BUILD_KIND_LABELS = Object.freeze({
  full: "Versão completa",
  demo: "Demo",
});

/**
 * Custo de referência do armazenamento, por GB e por mês.
 *
 * É o número do R2 e existe para o estúdio **ver o preço** do espaço que ocupa,
 * em vez de descobrir depois. A tela mostra `STORAGE_COST_LABEL`; a constante
 * numérica fica para quem um dia for calcular a conta por jogo.
 */
export const STORAGE_COST_PER_GB_MONTH_USD = 0.0185;

export const STORAGE_COST_LABEL = "US$ 0,0185 por GB/mês";

/**
 * Envio que nunca foi confirmado vira lixo no bucket. A linha `pending` é
 * apagada (com o objeto) depois deste prazo, na próxima tentativa de envio do
 * mesmo jogo — sem cron, do mesmo jeito que a fase da jam é derivada do relógio.
 */
export const PENDING_BUILD_TTL_HOURS = 24;

const MAX_FILE_NAME_LENGTH = 160;

/**
 * Limite da tag de versão informada por quem publica (`v1.2.0`).
 *
 * Procedência é metadado de exibição: o servidor **não confere** contra o Git
 * — a única prova que a plataforma dá é o token que autenticou o envio. O teto
 * existe para o campo não virar depósito de texto.
 */
export const MAX_SOURCE_TAG_LENGTH = 120;

/** Limite do SHA do commit (`github.sha` tem 40; abre espaço para sha256). */
export const MAX_SOURCE_COMMIT_LENGTH = 64;

/** A plataforma informada é uma do catálogo? */
export function isBuildPlatform(value) {
  return BUILD_PLATFORM_IDS.includes(String(value));
}

export function getBuildPlatform(value) {
  return BUILD_PLATFORMS.find((platform) => platform.id === value) || null;
}

/** Rótulo legível da plataforma; devolve o id cru quando desconhecido. */
export function buildPlatformLabel(value) {
  return getBuildPlatform(value)?.label || String(value || "");
}

/** O tipo informado é `full` ou `demo`? */
export function isBuildKind(value) {
  return Object.values(BUILD_KINDS).includes(String(value));
}

/**
 * Teto do arquivo para a plataforma informada.
 *
 * O pacote `web` tem teto próprio, menor: ele é aberto em memória na confirmação
 * e baixado de novo a cada partida (`MAX_WEB_BUILD_BYTES`). Todo o resto — demo
 * inclusive — usa o teto do slot.
 */
export function maxBuildBytesFor(platform) {
  return platform === "web" ? MAX_WEB_BUILD_BYTES : MAX_BUILD_BYTES;
}

/**
 * Nome de arquivo pronto para exibir e para gravar.
 *
 * Só o **último segmento** sobrevive: o navegador manda `C:\fakepath\jogo.zip`
 * em alguns casos, e aceitar a barra criaria caminho dentro da chave do bucket.
 * Aspas e caracteres de controle saem porque o nome vai para
 * `Content-Disposition` no download.
 *
 * @param {string} name
 * @returns {string}
 */
export function sanitizeBuildFileName(name) {
  const base = String(name ?? "")
    .split(/[\\/]/)
    .pop()
    .trim();

  // eslint-disable-next-line no-control-regex -- recusar caractere de controle é o objetivo
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim();

  return cleaned.slice(0, MAX_FILE_NAME_LENGTH);
}

/** Extensão reconhecida do nome, em minúsculas (`".tar.gz"` vem antes de `".gz"`). */
export function buildFileExtension(name) {
  const match = /\.(tar\.gz|[a-z0-9]+)$/.exec(String(name || "").toLowerCase());
  return match ? `.${match[1]}` : "";
}

/**
 * Chave do objeto no storage.
 *
 * `games/<jogo>/<build>/<nome>` e não `<nome>` solto: a chave é o único lugar
 * onde o objeto se explica sozinho se alguém precisar olhar o bucket. O id da
 * build no meio é o que permite dois arquivos de mesmo nome no mesmo jogo sem
 * sobrescrever um ao outro.
 */
export function buildStorageKey({ gameId, buildId, fileName }) {
  const safeName = sanitizeBuildFileName(fileName);
  const extension = buildFileExtension(safeName);
  const stem = slugifyFileNameSegment(safeName.slice(0, safeName.length - extension.length)) || "arquivo";

  return `games/${gameId}/${buildId}/${stem}${extension}`;
}

/** Slug local (não usa `lib/slug.js`, que importa o pool do Postgres). */
function slugifyFileNameSegment(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * Normaliza a tag de versão informada no envio (`v1.2.0`, `beta-3`).
 *
 * Devolve `null` quando não há nada aproveitável — a tag é opcional, e um envio
 * pela tela nunca a informa. Caracteres de controle saem porque o valor vai para
 * a lista de arquivos na tela; o resto passa como veio, incluindo acento, porque
 * tag de jogo também é texto de gente.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function sanitizeSourceTag(value) {
  const raw = String(value ?? "");

  // eslint-disable-next-line no-control-regex -- recusar caractere de controle é o objetivo
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();

  return cleaned ? cleaned.slice(0, MAX_SOURCE_TAG_LENGTH) : null;
}

/**
 * Normaliza o SHA do commit.
 *
 * Formato fora do esperado vira `null` em vez de erro: a procedência é enfeite
 * de exibição, e derrubar a publicação de uma release inteira porque a esteira
 * mandou um identificador estranho seria pior do que publicar sem ele. O que
 * não passa é conteúdo arbitrário — só hexadecimal entra.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function sanitizeSourceCommit(value) {
  const cleaned = String(value ?? "")
    .trim()
    .toLowerCase();

  return /^[0-9a-f]{4,64}$/.test(cleaned) ? cleaned.slice(0, MAX_SOURCE_COMMIT_LENGTH) : null;
}

/**
 * Normaliza e valida o pedido de envio.
 *
 * A validação roda **antes** de qualquer escrita: recusar depois do INSERT
 * deixaria um `pending` órfão para cada formulário errado.
 *
 * @param {{kind?: string, platform?: string, file_name?: string, size_bytes?: number|string, access?: string, source_tag?: string, source_commit?: string}} input
 * @returns {{kind: string, platform: string, file_name: string, size_bytes: number, access: string, source_tag: string|null, source_commit: string|null}}
 */
export function validateBuildInput(input = {}) {
  const kind = String(input.kind ?? BUILD_KINDS.full).trim() || BUILD_KINDS.full;

  if (!isBuildKind(kind)) {
    throw new ValidationError({
      message: "Tipo de arquivo inválido.",
      action: `Tipos aceitos: ${Object.values(BUILD_KIND_LABELS).join(" ou ")}.`,
    });
  }

  const platform = String(input.platform ?? "").trim();

  if (!isBuildPlatform(platform)) {
    throw new ValidationError({
      message: "Escolha a plataforma do arquivo.",
      action: `Plataformas aceitas: ${BUILD_PLATFORMS.map((item) => item.label).join(", ")}.`,
    });
  }

  const fileName = sanitizeBuildFileName(input.file_name);

  if (!fileName) {
    throw new ValidationError({
      message: "Informe o nome do arquivo.",
      action: "Envie o arquivo pelo seletor do formulário e tente novamente.",
    });
  }

  const extension = buildFileExtension(fileName);
  const accepted = getBuildPlatform(platform).extensions;

  if (!extension || !accepted.includes(extension)) {
    throw new ValidationError({
      message: `Para ${buildPlatformLabel(platform)}, o arquivo precisa ser ${accepted.join(", ")}.`,
      action: "Empacote o jogo em um dos formatos aceitos e envie de novo.",
    });
  }

  const sizeBytes = Number(input.size_bytes);

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new ValidationError({
      message: "O tamanho do arquivo não foi informado.",
      action: "Recarregue a página e envie o arquivo novamente.",
    });
  }

  const maxBytes = maxBuildBytesFor(platform);

  if (sizeBytes > MAX_BUILD_BYTES) {
    throw new ValidationError({
      message: `O arquivo tem ${formatBytesPtBr(sizeBytes)} e o limite por slot é ${formatBytesPtBr(MAX_BUILD_BYTES)}.`,
      action: "Divida o pacote ou envie uma versão menor.",
    });
  }

  // Pacote web tem teto próprio, e menor: ele é baixado a cada partida e aberto
  // no servidor na confirmação (`MAX_WEB_BUILD_BYTES`).
  if (sizeBytes > maxBytes) {
    throw new ValidationError({
      message: `O pacote web tem ${formatBytesPtBr(sizeBytes)} e o limite para jogar no navegador é ${formatBytesPtBr(MAX_WEB_BUILD_BYTES)}.`,
      action: "Publique o build otimizado, ou envie a versão de desktop na plataforma certa.",
    });
  }

  const access = String(input.access ?? BUILD_ACCESS.open).trim() || BUILD_ACCESS.open;

  if (!Object.values(BUILD_ACCESS).includes(access)) {
    throw new ValidationError({
      message: "Escolha quem pode baixar o arquivo.",
      action: `Opções: ${Object.values(BUILD_ACCESS_LABELS).join(" ou ")}.`,
    });
  }

  return {
    kind,
    platform,
    file_name: fileName,
    size_bytes: Math.trunc(sizeBytes),
    access,
    // Procedência é opcional e não participa de nenhuma recusa: só a esteira a
    // informa, e um upload pela tela chega com os dois campos nulos.
    source_tag: sanitizeSourceTag(input.source_tag),
    source_commit: sanitizeSourceCommit(input.source_commit),
  };
}

/** A linha (vinda do banco) já pode ser baixada? `pending` não pode. */
export function isDownloadableBuild(build) {
  return Boolean(build) && build.status === BUILD_STATUS.ready;
}
