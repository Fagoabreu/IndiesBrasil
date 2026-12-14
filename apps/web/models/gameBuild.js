import { randomUUID } from "node:crypto";
import database from "infra/database";
import storage from "infra/storage";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "infra/errors";
import {
  BUILD_ACCESS,
  BUILD_KINDS,
  BUILD_STATUS,
  PENDING_BUILD_TTL_HOURS,
  buildStorageKey,
  isDownloadableBuild,
  maxBuildBytesFor,
  validateBuildInput,
} from "lib/gameBuilds";
import {
  WEB_MANIFEST_VERSION,
  contentTypeForPlayPath,
  isPlayableBuild,
  planWebPackage,
  webFileStorageKey,
  webFilesPrefix,
  webManifestKey,
} from "lib/gamePlay";
import { createPlayToken, verifyPlayToken } from "lib/playToken";
import { STORAGE_DOWNLOAD_TTL_SECONDS, STORAGE_UPLOAD_TTL_SECONDS } from "lib/storageUrl";
import { InvalidZipError, readZipEntry } from "lib/zipArchive";
import game from "./game.js";
import gameEntitlement from "./gameEntitlement.js";

/**
 * Arquivos de jogo: publicar, confirmar, listar e liberar download.
 *
 * O binário **não passa por aqui** — ele vai do navegador direto para o bucket
 * por URL pré-assinada (`infra/storage`). Este model cuida do que o banco
 * precisa saber e das quatro checagens que nenhuma rota pode pular:
 *
 *  1. **quem publica administra o jogo** (`game.canEdit`, a mesma regra de
 *     inscrever numa jam): a feature `create:game_build` só prova "membro
 *     ativo". A exceção é o **token de build** (`models/gameBuildToken.js`),
 *     que a esteira usa no lugar da sessão: o token já *é* a autorização e vale
 *     só para o jogo a que pertence. As duas provas vivem em
 *     `canManageBuild`, para nenhuma rota poder inventar uma terceira;
 *  2. **`pending` não é download**: a linha só vira `ready` depois que
 *     `headObject` confirma o objeto e o tamanho real;
 *  3. **`entitled` exige licença**: `game_entitlements`, nunca o preço do
 *     produto na loja;
 *  4. **bloqueado pela moderação não é servido**: um `game_build` bloqueado
 *     (takedown) sai da lista pública e o download responde 404, para todo
 *     mundo — inclusive para quem tem licença. O objeto continua no bucket: o
 *     bloqueio é reversível e é ele que registra o motivo.
 *  5. **o pacote `web` é servido arquivo por arquivo**: na confirmação o zip é
 *     aberto e distribuído em objetos (`lib/gamePlay.js`), e o player só serve o
 *     que está no manifesto. O bloqueio é reconferido **a cada arquivo**, porque
 *     o token do `iframe` vale duas horas e um takedown não pode esperar.
 *
 * A `storage_key` não sai em nenhuma resposta pública: quem tem a chave e a
 * credencial do bucket fura a licença. O JSON expõe id, plataforma, nome,
 * tamanho e contagem — o endereço é gerado no clique, com validade curta.
 */

/**
 * Um arquivo bloqueado pela moderação (`moderation_actions` com
 * `target_type = 'game_build'`) para de ser servido: sai da lista pública e o
 * download responde 404. O objeto continua no bucket — apagar é decisão
 * separada, e o bloqueio precisa ser reversível para um recurso fazer sentido.
 *
 * O filtro fica em SQL, e não em JavaScript, porque a lista do jogo não é o
 * único lugar que um dia vai perguntar "este arquivo pode ser servido?": quem
 * montar um sitemap, uma contagem ou um feed reaproveita esta consulta e herda
 * a regra, em vez de esquecê-la.
 */
const NOT_BLOCKED = `
  NOT EXISTS (
    SELECT 1
    FROM moderation_actions ma
    WHERE ma.revoked_at IS NULL
      AND (ma.expires_at IS NULL OR ma.expires_at > now())
      AND ma.target_type = 'game_build'
      AND ma.target_id = b.id::text
  )
`;

// `blocked` é o complemento de NOT_BLOCKED: o predicado existe para ser usado em
// `WHERE` ("esta linha pode ser servida?"), e a coluna derivada é o inverso dele.
const SELECT_BUILD = `
  SELECT b.*, g.slug AS game_slug, g.name AS game_name, NOT (${NOT_BLOCKED}) AS blocked
  FROM game_builds b
  JOIN games g ON g.id = b.game_id
`;

/** Campos que podem sair para o cliente. `storage_key` não está aqui de propósito. */
function toPublic(row) {
  return {
    id: row.id,
    game_slug: row.game_slug,
    // `full` = versão completa de uma plataforma; `demo` = demo do jogo. A
    // distinção é o que a tela usa para escolher o slot do arquivo.
    kind: row.build_kind || BUILD_KINDS.full,
    platform: row.platform,
    file_name: row.file_name,
    size_bytes: Number(row.size_bytes),
    access: row.access,
    status: row.status,
    // Só quem administra o jogo vê uma linha bloqueada — e precisa ver, senão o
    // arquivo simplesmente desaparece do painel sem explicação.
    blocked: Boolean(row.blocked),
    // "Dá para jogar no navegador?" é derivado de `entry_path`, que só existe
    // depois de a extração do pacote web ter dado certo. A página usa isto para
    // decidir se mostra o botão "Jogar" — e não o caminho da entrada, que não
    // interessa a ninguém fora do servidor.
    playable: isPlayableBuild(row),
    downloads_count: Number(row.downloads_count) || 0,
    // Procedência (nula em upload pela tela). Só exibição: quem preenche é a
    // esteira, e o servidor não confere contra o Git.
    source_tag: row.source_tag || null,
    source_commit: row.source_commit || null,
    ready_at: row.ready_at,
    created_at: row.created_at,
  };
}

async function findRowById(buildId) {
  const result = await database.query({
    text: `${SELECT_BUILD} WHERE b.id = $1`,
    values: [buildId],
  });

  if (!result.rows[0]) {
    throw new NotFoundError({
      message: "Arquivo não encontrado.",
      action: "Verifique o endereço ou atualize a página do jogo.",
    });
  }

  return result.rows[0];
}

/**
 * Quem age sobre o arquivo: a sessão de quem administra o jogo, ou o token de
 * build **daquele** jogo.
 *
 * As duas provas são diferentes e o model não finge que são a mesma: a sessão
 * passa por `game.canEdit` (dono ou admin do estúdio); o token já *é* a
 * autorização, e vale só para o jogo a que pertence — um token do jogo A não
 * publica no jogo B nem por engano de slug.
 *
 * O actor chega pronto da rota (`controller.canPublishBuild`):
 * `{ userId }` ou `{ buildTokenGameId }`.
 */
async function canManageBuild(gameRow, actor = {}) {
  if (actor.buildTokenGameId) return actor.buildTokenGameId === gameRow.id;

  return game.canEdit(gameRow, actor.userId ?? null);
}

/**
 * Dono do jogo (ou admin do estúdio) pode publicar e apagar.
 *
 * A recusa é 403 com mensagem de permissão, não 404: o arquivo existe e a
 * pessoa chegou nele pela própria página do jogo — esconder não protege nada e
 * só confunde quem é membro do estúdio sem ser admin.
 */
async function assertCanManage(build, actor) {
  const gameRow = await game.findById(build.game_id);

  if (!(await canManageBuild(gameRow, actor))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode mexer nos arquivos.",
      action: "Peça a um administrador do estúdio para publicar ou remover o arquivo.",
    });
  }

  return gameRow;
}

/**
 * Lê um stream do storage inteiro para a memória.
 *
 * Só o pacote web precisa disso: abrir o zip exige o arquivo completo, porque o
 * diretório central pode estar em qualquer posição. O teto do pacote
 * (`MAX_WEB_BUILD_BYTES`, 100 MB) é o que mantém essa leitura previsível.
 */
async function streamToBuffer(stream) {
  const chunks = [];

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

/** Quanto tempo o manifesto do pacote web fica em memória. */
const MANIFEST_CACHE_TTL_MS = 60 * 1000;

const manifestCache = new Map();

/**
 * Manifesto do pacote web: qual arquivo é a entrada e qual objeto serve cada um.
 *
 * Toda requisição do player precisaria dele para saber o que servir, e um jogo
 * carrega dezenas de arquivos. O cache de um minuto troca "uma ida ao bucket por
 * arquivo" por uma por minuto — curto o bastante para nada ficar velho no uso
 * normal, e `removeBuild` apaga a entrada na mão quando o arquivo sai do ar.
 */
async function loadWebManifest(build) {
  const cached = manifestCache.get(build.id);

  if (cached && cached.expiresAt > Date.now()) return cached.manifest;

  const prefix = webFilesPrefix({ gameId: build.game_id, buildId: build.id });
  const object = await storage.getObject(webManifestKey(prefix));

  if (!object) {
    throw new NotFoundError({
      message: "O pacote deste jogo não está mais disponível.",
      action: "Se você é do estúdio, publique o arquivo de novo.",
    });
  }

  const manifest = JSON.parse((await streamToBuffer(object.stream)).toString("utf8"));

  manifestCache.set(build.id, { manifest, expiresAt: Date.now() + MANIFEST_CACHE_TTL_MS });

  return manifest;
}

/**
 * Abre o zip do pacote web e grava um objeto por arquivo do jogo.
 *
 * Roda na confirmação do envio, e não no primeiro acesso: extrair no clique
 * faria a primeira pessoa a abrir o jogo esperar a extração inteira, e um pacote
 * quebrado só apareceria dias depois de publicado. Aqui o estúdio ainda está na
 * tela e vê o erro.
 *
 * O manifesto é gravado **por último**: ele é o que o player lê para saber o que
 * existe, e um manifesto apontando para arquivos que não chegaram ao bucket
 * seria pior do que não ter pacote nenhum.
 */
async function extractWebPackage(build) {
  const object = await storage.getObject(build.storage_key);

  if (!object) {
    throw new ValidationError({
      message: "O arquivo ainda não chegou ao storage.",
      action: "Envie o pacote de novo e confirme o envio.",
    });
  }

  const archive = await streamToBuffer(object.stream);
  // As recusas de formato, layout e tamanho acontecem **antes** da primeira
  // escrita: pacote errado não pode deixar objetos no bucket.
  const plan = planWebPackage(archive);
  const prefix = webFilesPrefix({ gameId: build.game_id, buildId: build.id });
  const files = [];

  try {
    for (const [index, file] of plan.files.entries()) {
      const data = readZipEntry(archive, file.entry);
      const key = webFileStorageKey({ prefix, index });

      await storage.putObject(key, data, { contentType: contentTypeForPlayPath(file.path) });

      files.push({ path: file.path, key, size: data.length });
    }

    await storage.putObject(webManifestKey(prefix), JSON.stringify({ version: WEB_MANIFEST_VERSION, entry: plan.entry_path, files }), {
      contentType: "application/json; charset=utf-8",
    });
  } catch (error) {
    // Extração pela metade é pior que extração nenhuma: o player encontraria o
    // manifesto e quebraria no arquivo que faltou. O prefixo é o pacote inteiro,
    // então apagá-lo desfaz sem tocar no zip original.
    await storage.deletePrefix(prefix).catch((cleanupError) => {
      console.error("Falha ao limpar pacote web incompleto", cleanupError);
    });

    if (error instanceof InvalidZipError) {
      throw new ValidationError({
        message: error.message,
        action: "Reempacote o build em .zip e envie de novo.",
      });
    }

    throw error;
  }

  return { entry_path: plan.entry_path, web_files_count: files.length };
}

/**
 * Apaga envios que nunca foram confirmados.
 *
 * Sem isso, cada formulário abandonado no meio deixa um objeto no bucket que
 * ninguém baixa e que continua sendo cobrado por GB/mês. Limpar aqui — na
 * próxima tentativa do mesmo jogo — evita cron; o custo é o lixo viver no
 * máximo `PENDING_BUILD_TTL_HOURS`.
 *
 * Linha bloqueada pela moderação não é lixo: o envio não foi confirmado, mas o
 * bloqueio é registro de uma decisão e apagá-lo aqui faria a ação sumir do
 * painel sozinha, dias depois, sem ninguém ter revogado nada.
 */
async function pruneStalePending(gameId) {
  const result = await database.query({
    text: `
      DELETE FROM game_builds b
      WHERE b.game_id = $1
        AND b.status = 'pending'
        AND b.created_at < now() - ($2::int * interval '1 hour')
        AND ${NOT_BLOCKED}
      RETURNING b.id, b.storage_key
    `,
    values: [gameId, PENDING_BUILD_TTL_HOURS],
  });

  await Promise.all(
    result.rows.map((row) =>
      storage.deleteObject(row.storage_key).catch((error) => {
        // Objeto já ausente não impede a limpeza da linha; erro de rede, sim
        // (a linha fica para a próxima tentativa).
        console.error("Falha ao remover build pendente do storage", error);
      }),
    ),
  );

  return result.rowCount;
}

/**
 * Arquivos de um jogo, pelo slug.
 *
 * Visitante vê só `ready` **e não bloqueado**. Quem administra vê também os
 * `pending` e os bloqueados, com `blocked: true` — é o que permite a tela
 * mostrar "enviando…" em vez de fingir que o arquivo sumiu enquanto o PUT está
 * em curso, e mostrar "retirado do ar" em vez de deixar o estúdio achando que
 * perdeu o arquivo.
 */
async function findByGame(slug, { userId = null } = {}) {
  const gameRow = await game.findBySlug(slug);
  const canManage = await game.canEdit(gameRow, userId);

  const result = await database.query({
    text: `
      ${SELECT_BUILD}
      WHERE b.game_id = $1
        AND ($3::boolean OR (b.status = $2 AND ${NOT_BLOCKED}))
      ORDER BY b.created_at DESC
    `,
    values: [gameRow.id, BUILD_STATUS.ready, canManage],
  });

  return { can_manage: canManage, builds: result.rows.map(toPublic) };
}

/**
 * Passo 1 da publicação: cria a linha `pending` e devolve a URL de envio.
 *
 * O tamanho anunciado é validado aqui (`validateBuildInput`) e **não** é
 * gravado como verdade: quem manda é o `headObject` da confirmação. Anunciar
 * 10 MB e enviar 1 GiB não pode depender da boa-fé do formulário.
 *
 * Não há contagem de arquivos por jogo: o limite é **por slot** (uma versão por
 * plataforma + uma demo). O envio novo só substitui o anterior na confirmação,
 * para um upload interrompido não derrubar o build que está no ar.
 *
 * `actor` é `{ userId }` (tela) ou `{ buildTokenGameId }` (CI): as duas provas
 * de permissão são diferentes e vivem em `canManageBuild`.
 */
async function requestUpload(slug, actor, input = {}) {
  const gameRow = await game.findBySlug(slug);

  if (!(await canManageBuild(gameRow, actor))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode publicar arquivos.",
      action: "Peça a um administrador do estúdio para enviar o build.",
    });
  }

  // Validação antes de qualquer escrita: formulário errado não deixa lixo.
  const data = validateBuildInput(input);

  await pruneStalePending(gameRow.id);

  // O id nasce aqui porque ele faz parte da chave do objeto — gerar depois
  // obrigaria um UPDATE só para renomear o caminho no bucket.
  const buildId = randomUUID();
  const storageKey = buildStorageKey({ gameId: gameRow.id, buildId, fileName: data.file_name });

  const inserted = await database.query({
    text: `
      INSERT INTO game_builds (
        id, game_id, build_kind, platform, file_name, storage_key, size_bytes, access, status, created_by,
        source_tag, source_commit
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      RETURNING *
    `,
    // `created_by` fica nulo quando quem publica é o token: não há sessão, e
    // inventar um autor seria pior do que dizer que o envio veio da esteira —
    // a prova de quem autorizou está em `game_build_tokens.created_by`.
    values: [
      buildId,
      gameRow.id,
      data.kind,
      data.platform,
      data.file_name,
      storageKey,
      data.size_bytes,
      data.access,
      BUILD_STATUS.pending,
      actor.userId ?? null,
      data.source_tag,
      data.source_commit,
    ],
  });

  const uploadUrl = await storage.createUploadUrl({ key: storageKey });

  return {
    build: toPublic({ ...inserted.rows[0], game_slug: gameRow.slug }),
    upload: {
      url: uploadUrl,
      method: "PUT",
      expires_in: STORAGE_UPLOAD_TTL_SECONDS,
      max_bytes: maxBuildBytesFor(data.platform),
    },
  };
}

/**
 * Linhas `ready` que um envio confirmado vai substituir.
 *
 * Um slot completo é identificado por `(game_id, platform)`; a demo é única por
 * jogo. Só linha `ready` conta: `pending` é promessa de envio e pode coexistir
 * com o que está no ar — é justamente isso que deixa o upload novo substituir o
 * anterior só depois de confirmado.
 */
async function findReplacedBuilds(build) {
  const result = await database.query({
    text: `
      SELECT id, game_id, platform, storage_key
      FROM game_builds
      WHERE game_id = $1
        AND id <> $2
        AND status = $3
        AND build_kind = $4
        AND ($4::text = 'demo' OR platform = $5)
    `,
    values: [build.game_id, build.id, BUILD_STATUS.ready, build.build_kind, build.platform],
  });

  return result.rows;
}

/**
 * Apaga do bucket os objetos de um build.
 *
 * Best-effort: objeto ausente não pode impedir a remoção do registro (a linha
 * sem objeto é pior que o objeto sem linha). O pacote web vive em objetos
 * próprios, ao lado do zip — apagar só a `storage_key` deixaria os arquivos do
 * player no bucket e o cache do manifesto servindo um pacote fantasma.
 */
async function purgeBuildStorage(build) {
  try {
    await storage.deleteObject(build.storage_key);
  } catch (error) {
    console.error("Falha ao remover build do storage", error);
  }

  if (build.platform === "web") {
    try {
      await storage.deletePrefix(webFilesPrefix({ gameId: build.game_id, buildId: build.id }));
    } catch (error) {
      console.error("Falha ao remover pacote web do storage", error);
    }

    manifestCache.delete(build.id);
  }
}

/**
 * Passo 2: confirma que o objeto chegou e libera o download.
 *
 * Idempotente de propósito: se a resposta da confirmação se perder no caminho,
 * repetir não pode dar erro — o estado desejado (`ready`) já está lá.
 *
 * Cada slot guarda **um** arquivo: confirmar um envio novo substitui o build
 * `ready` do mesmo slot. A troca de linha roda em transação (o índice único
 * parcial não aceita dois `ready` no mesmo slot), mas só **depois** do
 * `headObject` — um upload que falhou não pode derrubar o build que está no ar.
 * Os objetos do substituído saem depois do commit: se a limpeza falhar, o pior
 * caso é objeto órfão, nunca um jogo sem arquivo.
 */
async function confirmUpload(buildId, actor) {
  const build = await findRowById(buildId);

  await assertCanManage(build, actor);

  if (build.status === BUILD_STATUS.ready) return toPublic(build);

  const head = await storage.headObject(build.storage_key);

  if (!head || head.size <= 0) {
    throw new ValidationError({
      message: "O arquivo ainda não chegou ao storage.",
      action: "Verifique a conexão e envie o arquivo novamente.",
    });
  }

  const maxBytes = maxBuildBytesFor(build.platform);

  if (head.size > maxBytes) {
    // Objeto grande demais não fica no bucket esperando alguém decidir: o
    // espaço já foi pago e a linha nunca vai virar download.
    await storage.deleteObject(build.storage_key).catch((error) => {
      console.error("Falha ao remover build acima do limite", error);
    });

    throw new ValidationError({
      message:
        build.platform === "web"
          ? "O pacote web enviado passou do limite para jogar no navegador."
          : "O arquivo enviado passou do limite permitido para o slot.",
      action: "Envie um pacote menor e confirme de novo.",
    });
  }

  // Só o build `web` é aberto: os outros seguem como arquivo único, e é o
  // download que entrega. Se a extração falhar, o `UPDATE` abaixo não acontece e
  // a linha continua `pending` — o estúdio pode reenviar sem lixo no bucket.
  const webPackage = build.platform === "web" ? await extractWebPackage(build) : null;

  const replaced = await findReplacedBuilds(build);

  const updated = await database.transaction(async (client) => {
    // A linha antiga sai **antes** do UPDATE: dois `ready` no mesmo slot violam
    // o índice único parcial, e a transação garante que a troca é tudo-ou-nada.
    for (const old of replaced) {
      await client.query({
        text: `DELETE FROM reports WHERE target_type = 'game_build' AND target_id = $1::text`,
        values: [old.id],
      });
      await client.query({
        text: `DELETE FROM moderation_actions WHERE target_type = 'game_build' AND target_id = $1::text`,
        values: [old.id],
      });
      await client.query({ text: `DELETE FROM game_builds WHERE id = $1`, values: [old.id] });
    }

    return client.query({
      text: `
        UPDATE game_builds
        SET status = $2,
            size_bytes = $3,
            ready_at = now(),
            updated_at = now(),
            entry_path = COALESCE($4, entry_path),
            web_files_count = COALESCE($5::int, web_files_count)
        WHERE id = $1
        RETURNING *
      `,
      values: [buildId, BUILD_STATUS.ready, head.size, webPackage?.entry_path ?? null, webPackage?.web_files_count ?? null],
    });
  });

  await Promise.all(replaced.map((old) => purgeBuildStorage(old)));

  // `RETURNING *` não traz `blocked` (a coluna é derivada de outra tabela), e um
  // envio confirmado depois de já ter sido bloqueado devolveria `blocked: false`
  // — divergindo da lista que a tela recarrega logo em seguida.
  return toPublic({ ...updated.rows[0], game_slug: build.game_slug, blocked: build.blocked });
}

/**
 * Autoriza e devolve a URL de download (validade curta).
 *
 * A checagem de licença acontece **aqui**, no clique, e não na renderização da
 * página: um link gerado quando a pessoa abriu a ficha valeria depois de a
 * licença ser revogada.
 */
/**
 * As recusas que valem para **qualquer** forma de servir o binário.
 *
 * Download e player compartilham a regra inteira — bloqueio, `ready` e licença —
 * e separá-la aqui é o que impede o player de nascer com uma cópia que esquece a
 * licença. Só a mensagem de "ainda não está pronto" muda, porque baixar e jogar
 * são coisas diferentes para quem está olhando a tela.
 */
async function assertServable(build, userId, { notReadyMessage, notReadyAction }) {
  // Bloqueado pela moderação não desce para ninguém: nem para quem tem licença,
  // nem para o dono. A checagem vem antes da licença porque o motivo da recusa
  // é outro — o arquivo saiu do ar, não é uma questão de permissão.
  if (build.blocked) {
    throw new NotFoundError({
      message: "Este arquivo foi retirado do ar pela moderação.",
      action: "Se você é do estúdio, confira o motivo na área de moderação e publique um pacote novo.",
    });
  }

  const gameRow = await game.findById(build.game_id);

  if (!isDownloadableBuild(build)) {
    throw new NotFoundError({ message: notReadyMessage, action: notReadyAction });
  }

  if (build.access === BUILD_ACCESS.entitled) {
    // Dono e admin do estúdio testam o próprio build — seria estranho o
    // estúdio não conseguir baixar (ou jogar) o que publicou.
    const isOwner = await game.canEdit(gameRow, userId);

    if (!isOwner) {
      if (!userId) {
        throw new UnauthorizedError({
          message: "Entre na plataforma para abrir este arquivo.",
          action: "Faça login com a conta que comprou o jogo.",
        });
      }

      if (!(await gameEntitlement.hasAccess(build.game_id, userId))) {
        throw new ForbiddenError({
          message: "Este arquivo é liberado para quem comprou o jogo.",
          action: "Veja a loja do estúdio para garantir o jogo.",
        });
      }
    }
  }

  return gameRow;
}

async function authorizeDownload(buildId, userId = null) {
  const build = await findRowById(buildId);

  await assertServable(build, userId, {
    notReadyMessage: "Este arquivo ainda não está disponível para download.",
    notReadyAction: "Se você publicou agora, confirme o envio antes de baixar.",
  });

  await database.query({
    text: `UPDATE game_builds SET downloads_count = downloads_count + 1 WHERE id = $1`,
    values: [buildId],
  });

  const url = await storage.createDownloadUrl({ key: build.storage_key, fileName: build.file_name });

  return {
    url,
    file_name: build.file_name,
    size_bytes: Number(build.size_bytes),
    expires_at: new Date(Date.now() + STORAGE_DOWNLOAD_TTL_SECONDS * 1000).toISOString(),
  };
}

/** URL de um arquivo do pacote. O token fica no caminho para o relativo herdá-lo. */
function playUrl({ buildId, token, path }) {
  const encoded = String(path || "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  return `/api/v1/builds/${buildId}/play/${token}${encoded ? `/${encoded}` : ""}`;
}

/**
 * Autoriza jogar no navegador e devolve o endereço do `iframe`.
 *
 * A checagem é a mesma do download (`assertServable`): bloqueio, `ready` e
 * licença. O que muda é a saída — não uma URL pré-assinada do bucket, mas o
 * endereço do player com o token no caminho (`lib/playToken.js`), porque o
 * `iframe` roda com origem opaca e cada arquivo do jogo é pedido sem cookie.
 */
async function authorizePlay(buildId, userId = null) {
  const build = await findRowById(buildId);

  await assertServable(build, userId, {
    notReadyMessage: "Este jogo ainda não está pronto para jogar no navegador.",
    notReadyAction: "Se você publicou agora, confirme o envio para publicar o pacote.",
  });

  // `entry_path` só existe depois de a extração dar certo: um build `web`
  // publicado antes do player (ou cujo zip não tinha `index.html`) é baixável e
  // não jogável — e o botão não deve aparecer para ele.
  if (!isPlayableBuild(build)) {
    throw new NotFoundError({
      message: "Este arquivo não roda no navegador.",
      action: "Baixe o arquivo e jogue no computador.",
    });
  }

  const { token, expires_at } = createPlayToken(build.id);

  return {
    build_id: build.id,
    game_slug: build.game_slug,
    game_name: build.game_name,
    entry_path: build.entry_path,
    url: playUrl({ buildId: build.id, token, path: build.entry_path }),
    expires_at,
  };
}

/**
 * Stream de um arquivo do pacote web.
 *
 * O token prova que alguém pediu autorização para **esta** build, e o caminho só
 * é servido se estiver no manifesto — é por isso que `../` não é um caso a
 * tratar aqui: caminho fora do manifesto simplesmente não existe.
 *
 * O bloqueio é conferido de novo a cada arquivo. São duas horas de token e um
 * takedown não pode esperar o bilhete expirar: "autorizado quando abriu" e
 * "autorizado agora" são coisas diferentes quando o conteúdo está no ar.
 */
async function resolvePlayFile({ buildId, token, path }) {
  if (!verifyPlayToken({ buildId, token })) {
    throw new NotFoundError({
      message: "Endereço do jogo inválido ou expirado.",
      action: 'Abra o jogo pelo botão "Jogar no navegador" na página dele.',
    });
  }

  const build = await findRowById(buildId);

  if (build.blocked || !isPlayableBuild(build)) {
    throw new NotFoundError({
      message: "Este jogo não está mais disponível para jogar no navegador.",
      action: "Volte à página do jogo para ver as opções de download.",
    });
  }

  const manifest = await loadWebManifest(build);
  // Caminho vazio acontece quando alguém encurta a URL tirando o `index.html`:
  // entregar a entrada é mais útil do que um 404 em quem chegou perto.
  const requested = path || manifest.entry;
  const file = (manifest.files || []).find((item) => item.path === requested);

  if (!file) {
    throw new NotFoundError({
      message: "Este arquivo não faz parte do jogo.",
      action: "Recarregue a página do jogo e abra o player de novo.",
    });
  }

  const object = await storage.getObject(file.key);

  if (!object) {
    throw new NotFoundError({
      message: "Um arquivo do jogo não está disponível.",
      action: "Se você é do estúdio, publique o build de novo.",
    });
  }

  return {
    stream: object.stream,
    size: object.size,
    path: file.path,
    content_type: contentTypeForPlayPath(file.path),
  };
}

/**
 * Remove o arquivo do bucket e a linha do banco.
 *
 * Só por sessão, nunca por token de build: um segredo de esteira vazado
 * publica, mas não apaga o que a comunidade já baixou. O actor é montado aqui
 * mesmo para deixar a diferença explícita.
 */
async function removeBuild(buildId, userId) {
  const build = await findRowById(buildId);

  await assertCanManage(build, { userId });

  await purgeBuildStorage(build);

  // `target_id` de denúncia e de bloqueio é texto e não tem FK (mesmo caso de
  // `asset.deleteAsset`): sem esta limpeza, a moderação ficaria apontando para
  // um arquivo que não existe mais. O contexto do takedown que importa para
  // registro legal é o `moderation_actions` do alvo enquanto ele existe — por
  // isso a remoção definitiva é o último passo, depois de o bloqueio ter feito
  // o arquivo parar de ser servido.
  await database.query({ text: `DELETE FROM reports WHERE target_type = 'game_build' AND target_id = $1::text`, values: [buildId] });
  await database.query({
    text: `DELETE FROM moderation_actions WHERE target_type = 'game_build' AND target_id = $1::text`,
    values: [buildId],
  });

  await database.query({ text: `DELETE FROM game_builds WHERE id = $1`, values: [buildId] });

  return { removed: true };
}

const gameBuild = {
  findByGame,
  findRowById,
  requestUpload,
  confirmUpload,
  authorizeDownload,
  authorizePlay,
  resolvePlayFile,
  removeBuild,
};

export default gameBuild;
