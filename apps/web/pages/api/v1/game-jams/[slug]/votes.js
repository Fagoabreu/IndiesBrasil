import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .put(controller.canRequest("create:game_jam:vote"), putHandler)
  .delete(controller.canRequest("create:game_jam:vote"), deleteHandler)
  .handler(controller.errorHandlers);

/**
 * Voto de uma jam.
 *
 * `PUT /api/v1/game-jams/[slug]/votes` com `{ game_slug }` vota — e votar de
 * novo em outro jogo **troca** o voto, porque a regra é um voto por pessoa por
 * jam (`UNIQUE (jam_id, user_id)`). `DELETE` desfaz.
 *
 * `PUT` e não `POST` porque a operação é idempotente: repetir o mesmo pedido
 * deixa o mesmo estado. E o voto no próprio jogo é recusado no model, com 403.
 */
async function putHandler(request, response) {
  const vote = await gameJam.castVote(request.query.slug, request.context.user.id, request.body?.game_slug);
  return response.status(200).json(vote);
}

async function deleteHandler(request, response) {
  await gameJam.clearVote(request.query.slug, request.context.user.id);
  return response.status(200).json({ voted: false });
}
