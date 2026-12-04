import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("create:game_jam:entry"), getHandler)
  .handler(controller.errorHandlers);

/**
 * GET /api/v1/game-jams/[slug]/candidates
 *
 * Jogos que a pessoa pode inscrever nesta jam: os que ela criou e os do estúdio
 * que ela administra, menos os já inscritos. Alimenta o `<select>` do
 * formulário de inscrição.
 *
 * Fora do prazo de submissão devolve lista vazia — o formulário nem aparece, e
 * uma lista preenchida ali só produziria um botão que falha.
 */
async function getHandler(request, response) {
  const games = await gameJam.findSubmittableGames(request.query.slug, request.context.user.id);
  return response.status(200).json(games);
}
