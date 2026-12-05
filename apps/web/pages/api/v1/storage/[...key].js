import { createRouter } from "next-connect";
import controller from "infra/controller";
import storage, { isLocalStorage } from "infra/storage";
import { getLocalStorageSecret } from "infra/storage/local";
import { MAX_BUILD_BYTES } from "lib/gameBuilds";
import { verifyStorageUrl } from "lib/storageUrl";
import { ForbiddenError, NotFoundError, ValidationError } from "infra/errors";

/**
 * Transporte do storage **local** (`infra/storage/local.js`).
 *
 * Em produção esta rota responde 404: o arquivo vai direto do navegador para o
 * Cloudflare R2 por URL pré-assinada e o Next nunca vê o binário. Aqui ela
 * existe porque em desenvolvimento e nos testes não há bucket — e sem ela não
 * haveria como exercitar enviar/baixar de ponta a ponta.
 *
 * Quem autoriza é a **assinatura** (`lib/storageUrl.js`), não a sessão: a URL
 * foi emitida pelo servidor minutos antes, para uma chave, um método e um nome
 * de download específicos. É o mesmo contrato do R2 — trocar a assinatura por
 * `injectAnonymousOrUser` faria o teste passar por um caminho que produção não
 * tem.
 *
 * `bodyParser: false` é obrigatório: sem isso o Next tenta ler o corpo como
 * JSON/limitar a 1 MB, e um instalador nunca chega.
 */
export const config = {
  api: {
    bodyParser: false,
  },
};

export default createRouter().put(putHandler).get(getHandler).handler(controller.errorHandlers);

/** A chave vem em segmentos (`[...key]`); a assinatura cobre a forma juntada. */
function storageKey(request) {
  const segments = request.query.key;
  return Array.isArray(segments) ? segments.join("/") : String(segments || "");
}

function assertLocalDriver() {
  if (!isLocalStorage()) {
    throw new NotFoundError({
      message: "Rota de storage local desativada.",
      action: "Em produção, o envio e o download usam URL pré-assinada do bucket.",
    });
  }
}

function assertSignature(request, method) {
  const { expires, signature, filename: fileName } = request.query;

  const valid = verifyStorageUrl({
    key: storageKey(request),
    method,
    expires,
    signature,
    fileName: typeof fileName === "string" ? fileName : "",
    secret: getLocalStorageSecret(),
  });

  if (!valid) {
    throw new ForbiddenError({
      message: "Link de arquivo inválido ou expirado.",
      action: "Recarregue a página e tente o envio ou o download novamente.",
    });
  }
}

async function putHandler(request, response) {
  assertLocalDriver();
  assertSignature(request, "PUT");

  let result;

  try {
    result = await storage.writeObjectFromStream(storageKey(request), request, { maxBytes: MAX_BUILD_BYTES });
  } catch (error) {
    if (error.code === "TOO_LARGE") {
      throw new ValidationError({
        message: "O arquivo passou do limite permitido.",
        action: "Envie um pacote menor e tente novamente.",
      });
    }
    throw error;
  }

  return response.status(200).json({ uploaded: true, size: result.size });
}

async function getHandler(request, response) {
  assertLocalDriver();
  assertSignature(request, "GET");

  const object = await storage.readObject(storageKey(request));

  if (!object) {
    throw new NotFoundError({ message: "Arquivo não encontrado no storage." });
  }

  const fileName = typeof request.query.filename === "string" ? request.query.filename : "";

  response.setHeader("Content-Type", "application/octet-stream");
  response.setHeader("Content-Length", String(object.size));
  response.setHeader("Cache-Control", "private, no-store");
  if (fileName) {
    response.setHeader("Content-Disposition", `attachment; filename="${fileName.replace(/"/g, "")}"`);
  }

  object.stream.pipe(response);
}
