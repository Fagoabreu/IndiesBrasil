import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .post(controller.canRequest("create:game_jam:entry"), postHandler)
  .delete(controller.canRequest("create:game_jam:entry"), deleteHandler)
  .handler(controller.errorHandlers);

/**
 * Inscrições de uma jam.
 *
 * `POST /api/v1/game-jams/[slug]/entries` com `{ game_slug }` inscreve um jogo;
 * `DELETE .../entries?game_slug=<slug>` retira.
 *
 * A feature (`create:game_jam:entry`) só prova que a pessoa é membro ativo. Que
 * o jogo seja dela — ou do estúdio que ela administra — é checagem de model
 * (`game.canEdit`), porque é lá que a regra vale para qualquer caminho.
 */
async function postHandler(request, response) {
  const entry = await gameJam.submitEntry(request.query.slug, request.context.user.id, request.body?.game_slug);
  return response.status(201).json(entry);
}

async function deleteHandler(request, response) {
  const { game_slug: gameSlug } = request.query;
  await gameJam.withdrawEntry(request.query.slug, request.context.user.id, gameSlug);
  return response.status(200).json({ withdrawn: true });
}
