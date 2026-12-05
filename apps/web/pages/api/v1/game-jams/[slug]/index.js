import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_jam"), getHandler)
  .patch(controller.canRequest("update:game_jam"), patchHandler)
  .delete(controller.canRequest("update:game_jam"), deleteHandler)
  .handler(controller.errorHandlers);

/**
 * Uma game jam.
 *
 * O `GET` responde diferente para quem organiza: `can_manage` e o voto pessoal
 * vêm da sessão, e a contagem de votos só existe na fase de resultado — durante
 * a votação o número não sai do banco (ver `models/gameJam.js`).
 */
async function getHandler(request, response) {
  const jam = await gameJam.findBySlug(request.query.slug, { userId: request.context.user.id ?? null });
  return response.status(200).json(jam);
}

/**
 * PATCH /api/v1/game-jams/[slug]
 *
 * Body: `{ theme?, description?, rules?, submissions_open_at?,
 *          submissions_close_at?, voting_close_at? }`
 *
 * Os prazos param de aceitar mudança quando as inscrições fecham. Tema e regras
 * seguem editáveis até o cancelamento.
 */
async function patchHandler(request, response) {
  const jam = await gameJam.update(request.query.slug, request.context.user.id, request.body ?? {});
  return response.status(200).json(jam);
}

/**
 * DELETE /api/v1/game-jams/[slug]
 *
 * Cancela — não apaga. Inscrições e votos ficam gravados, e o ranking some
 * porque resultado de jam cancelada não é resultado. Depois do resultado
 * publicado a recusa é 400: cancelar apagaria o que a comunidade votou.
 */
async function deleteHandler(request, response) {
  const jam = await gameJam.cancel(request.query.slug, request.context.user.id);
  return response.status(200).json(jam);
}
