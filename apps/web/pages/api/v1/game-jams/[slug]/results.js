import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .post(controller.canRequest("update:game_jam"), postHandler)
  .handler(controller.errorHandlers);

/**
 * `POST /api/v1/game-jams/[slug]/results` — anuncia o resultado no feed.
 *
 * A feature é a de gerenciar a jam (`update:game_jam`); que a pessoa organize
 * *este* evento é checagem do model (`canManage`, que reusa
 * `event.canManageEvent`), como nas outras escritas da jam.
 *
 * Sem corpo: o texto do post é montado a partir do ranking gravado
 * (`lib/gameJam.buildResultsPost`). Aceitar um texto livre aqui abriria a porta
 * para um anúncio que contradiz o ranking — e é justamente o ranking que a
 * comunidade votou.
 *
 * 201 no primeiro anúncio, 200 quando já havia um: repetir o pedido devolve o
 * post que existe, em vez de 409, porque o efeito pedido (\"o resultado está no
 * feed\") já vale.
 */
async function postHandler(request, response) {
  const result = await gameJam.publishResults(request.query.slug, request.context.user.id);
  return response.status(result.created ? 201 : 200).json(result);
}
