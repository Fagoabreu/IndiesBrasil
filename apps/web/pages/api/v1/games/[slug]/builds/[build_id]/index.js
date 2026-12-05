import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuild from "models/gameBuild";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .delete(controller.canRequest("delete:game_build"), deleteHandler)
  .handler(controller.errorHandlers);

/**
 * Remove um arquivo publicado (`DELETE /api/v1/games/[slug]/builds/[build_id]`).
 *
 * `slug` não é usado na consulta — o id da build já identifica o jogo —, mas a
 * rota fica aninhada para a URL dizer de que jogo se trata e para o cliente não
 * precisar saber que a build tem dono próprio. Quem pode apagar é checagem de
 * model (`game.canEdit`).
 */
async function deleteHandler(request, response) {
  const result = await gameBuild.removeBuild(request.query.build_id, request.context.user.id);

  return response.status(200).json(result);
}
