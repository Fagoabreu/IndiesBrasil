import { randomUUID } from "node:crypto";
import database from "infra/database";
import storage from "infra/storage";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "infra/errors";
import {
  BUILD_ACCESS,
  BUILD_STATUS,
  MAX_BUILD_BYTES,
  MAX_BUILDS_PER_GAME,
  PENDING_BUILD_TTL_HOURS,
  buildStorageKey,
  isDownloadableBuild,
  validateBuildInput,
} from "lib/gameBuilds";
import { STORAGE_DOWNLOAD_TTL_SECONDS, STORAGE_UPLOAD_TTL_SECONDS } from "lib/storageUrl";
import game from "./game.js";
import gameEntitlement from "./gameEntitlement.js";

/**
 * Arquivos de jogo: publicar, confirmar, listar e liberar download.
 *
 * O binário **não passa por aqui** — ele vai do navegador direto para o bucket
 * por URL pré-assinada (`infra/storage`). Este model cuida do que o banco
 * precisa saber e das três checagens que nenhuma rota pode pular:
 *
 *  1. **quem publica administra o jogo** (`game.canEdit`, a mesma regra de
 *     inscrever numa jam): a feature `create:game_build` só prova "membro
 *     ativo";
 *  2. **`pending` não é download**: a linha só vira `ready` depois que
 *     `headObject` confirma o objeto e o tamanho real;
 *  3. **`entitled` exige licença**: `game_entitlements`, nunca o preço do
 *     produto na loja.
 *
 * A `storage_key` não sai em nenhuma resposta pública: quem tem a chave e a
 * credencial do bucket fura a licença. O JSON expõe id, plataforma, nome,
 * tamanho e contagem — o endereço é gerado no clique, com validade curta.
 */

const SELECT_BUILD = `
  SELECT b.*, g.slug AS game_slug, g.name AS game_name
  FROM game_builds b
  JOIN games g ON g.id = b.game_id
`;

/** Campos que podem sair para o cliente. `storage_key` não está aqui de propósito. */
function toPublic(row) {
  return {
    id: row.id,
    game_slug: row.game_slug,
    platform: row.platform,
    file_name: row.file_name,
    size_bytes: Number(row.size_bytes),
    access: row.access,
    status: row.status,
    downloads_count: Number(row.downloads_count) || 0,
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
 * Dono do jogo (ou admin do estúdio) pode publicar e apagar.
 *
 * A recusa é 403 com mensagem de permissão, não 404: o arquivo existe e a
 * pessoa chegou nele pela própria página do jogo — esconder não protege nada e
 * só confunde quem é membro do estúdio sem ser admin.
 */
async function assertCanManage(build, userId) {
  const gameRow = await game.findById(build.game_id);
  const allowed = await game.canEdit(gameRow, userId);

  if (!allowed) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode mexer nos arquivos.",
      action: "Peça a um administrador do estúdio para publicar ou remover o arquivo.",
    });
  }
}

/**
 * Apaga envios que nunca foram confirmados.
 *
 * Sem isso, cada formulário abandonado no meio deixa um objeto no bucket que
 * ninguém baixa e que continua sendo cobrado por GB/mês. Limpar aqui — na
 * próxima tentativa do mesmo jogo — evita cron; o custo é o lixo viver no
 * máximo `PENDING_BUILD_TTL_HOURS`.
 */
async function pruneStalePending(gameId) {
  const result = await database.query({
    text: `
      DELETE FROM game_builds
      WHERE game_id = $1
        AND status = 'pending'
        AND created_at < now() - ($2::int * interval '1 hour')
      RETURNING id, storage_key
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

async function countBuilds(gameId) {
  const result = await database.query({
    text: `SELECT COUNT(*)::int AS total FROM game_builds WHERE game_id = $1`,
    values: [gameId],
  });

  return result.rows[0].total;
}

/**
 * Arquivos de um jogo, pelo slug.
 *
 * Visitante vê só `ready`. Quem administra vê também os `pending` — é o que
 * permite a tela mostrar "enviando…" em vez de fingir que o arquivo sumiu
 * enquanto o PUT está em curso.
 */
async function findByGame(slug, { userId = null } = {}) {
  const gameRow = await game.findBySlug(slug);
  const canManage = await game.canEdit(gameRow, userId);

  const result = await database.query({
    text: `
      ${SELECT_BUILD}
      WHERE b.game_id = $1
        AND (b.status = $2 OR $3::boolean)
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
 * 10 MB e enviar 2 GB não pode depender da boa-fé do formulário.
 */
async function requestUpload(slug, userId, input = {}) {
  const gameRow = await game.findBySlug(slug);

  if (!(await game.canEdit(gameRow, userId))) {
    throw new ForbiddenError({
      message: "Só quem administra o jogo pode publicar arquivos.",
      action: "Peça a um administrador do estúdio para enviar o build.",
    });
  }

  // Validação antes de qualquer escrita: formulário errado não deixa lixo.
  const data = validateBuildInput(input);

  await pruneStalePending(gameRow.id);

  const total = await countBuilds(gameRow.id);

  if (total >= MAX_BUILDS_PER_GAME) {
    throw new ValidationError({
      message: `Este jogo já tem ${MAX_BUILDS_PER_GAME} arquivos publicados.`,
      action: "Remova um arquivo antigo antes de enviar outro.",
    });
  }

  // O id nasce aqui porque ele faz parte da chave do objeto — gerar depois
  // obrigaria um UPDATE só para renomear o caminho no bucket.
  const buildId = randomUUID();
  const storageKey = buildStorageKey({ gameId: gameRow.id, buildId, fileName: data.file_name });

  const inserted = await database.query({
    text: `
      INSERT INTO game_builds (id, game_id, platform, file_name, storage_key, size_bytes, access, status, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *
    `,
    values: [buildId, gameRow.id, data.platform, data.file_name, storageKey, data.size_bytes, data.access, BUILD_STATUS.pending, userId],
  });

  const uploadUrl = await storage.createUploadUrl({ key: storageKey });

  return {
    build: toPublic({ ...inserted.rows[0], game_slug: gameRow.slug }),
    upload: {
      url: uploadUrl,
      method: "PUT",
      expires_in: STORAGE_UPLOAD_TTL_SECONDS,
      max_bytes: MAX_BUILD_BYTES,
    },
  };
}

/**
 * Passo 2: confirma que o objeto chegou e libera o download.
 *
 * Idempotente de propósito: se a resposta da confirmação se perder no caminho,
 * repetir não pode dar erro — o estado desejado (`ready`) já está lá.
 */
async function confirmUpload(buildId, userId) {
  const build = await findRowById(buildId);

  await assertCanManage(build, userId);

  if (build.status === BUILD_STATUS.ready) return toPublic(build);

  const head = await storage.headObject(build.storage_key);

  if (!head || head.size <= 0) {
    throw new ValidationError({
      message: "O arquivo ainda não chegou ao storage.",
      action: "Verifique a conexão e envie o arquivo novamente.",
    });
  }

  if (head.size > MAX_BUILD_BYTES) {
    // Objeto grande demais não fica no bucket esperando alguém decidir: o
    // espaço já foi pago e a linha nunca vai virar download.
    await storage.deleteObject(build.storage_key).catch((error) => {
      console.error("Falha ao remover build acima do limite", error);
    });

    throw new ValidationError({
      message: "O arquivo enviado passou do limite permitido.",
      action: "Envie um pacote menor e confirme de novo.",
    });
  }

  const updated = await database.query({
    text: `
      UPDATE game_builds
      SET status = $2, size_bytes = $3, ready_at = now(), updated_at = now()
      WHERE id = $1
      RETURNING *
    `,
    values: [buildId, BUILD_STATUS.ready, head.size],
  });

  return toPublic({ ...updated.rows[0], game_slug: build.game_slug });
}

/**
 * Autoriza e devolve a URL de download (validade curta).
 *
 * A checagem de licença acontece **aqui**, no clique, e não na renderização da
 * página: um link gerado quando a pessoa abriu a ficha valeria depois de a
 * licença ser revogada.
 */
async function authorizeDownload(buildId, userId = null) {
  const build = await findRowById(buildId);
  const gameRow = await game.findById(build.game_id);

  if (!isDownloadableBuild(build)) {
    throw new NotFoundError({
      message: "Este arquivo ainda não está disponível para download.",
      action: "Se você publicou agora, confirme o envio antes de baixar.",
    });
  }

  if (build.access === BUILD_ACCESS.entitled) {
    // Dono e admin do estúdio testam o próprio build — seria estranho o
    // estúdio não conseguir baixar o que publicou.
    const isOwner = await game.canEdit(gameRow, userId);

    if (!isOwner) {
      if (!userId) {
        throw new UnauthorizedError({
          message: "Entre na plataforma para baixar este arquivo.",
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

/** Remove o arquivo do bucket e a linha do banco. */
async function removeBuild(buildId, userId) {
  const build = await findRowById(buildId);

  await assertCanManage(build, userId);

  try {
    await storage.deleteObject(build.storage_key);
  } catch (error) {
    // Objeto ausente não pode travar a remoção do registro: a linha sem objeto
    // é pior (o download daria erro de storage) do que o objeto sem linha.
    console.error("Falha ao remover build do storage", error);
  }

  await database.query({ text: `DELETE FROM game_builds WHERE id = $1`, values: [buildId] });

  return { removed: true };
}

const gameBuild = {
  findByGame,
  findRowById,
  requestUpload,
  confirmUpload,
  authorizeDownload,
  removeBuild,
};

export default gameBuild;
