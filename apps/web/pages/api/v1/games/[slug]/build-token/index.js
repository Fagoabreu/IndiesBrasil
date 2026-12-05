import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuildToken from "models/gameBuildToken";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("create:game_build"), getHandler)
  .post(controller.canRequest("create:game_build"), postHandler)
  .delete(controller.canRequest("create:game_build"), deleteHandler)
  .handler(controller.errorHandlers);

/**
 * Token de build do jogo: `GET`, `POST` e `DELETE /api/v1/games/[slug]/build-token`.
 *
 * É o segredo que deixa uma esteira de CI publicar arquivo sem sessão
 * (`models/gameBuildToken.js`). A rota existe porque o token **nasce e morre na
 * tela do estúdio**: `POST` emite (rotacionando o anterior) e devolve o valor em
 * claro **uma única vez**, `GET` mostra só o prefixo e as datas, e `DELETE`
 * revoga.
 *
 * A feature é `create:game_build`, não `delete:game_build`: emitir token é
 * publicar com outro teclado, e revogar é desfazer a emissão — não é apagar um
 * arquivo que a comunidade baixou. Ser dono **deste** jogo continua sendo
 * checagem de model (`game.canEdit`), a mesma de publicar.
 *
 * Token de build **não** chega aqui: `canRequest` olha a sessão, então um CI não
 * emite outro token para si mesmo. Segredo de esteira vazado publica e só.
 */
async function getHandler(request, response) {
  const result = await gameBuildToken.findForGame(request.query.slug, request.context.user.id);

  return response.status(200).json(result);
}

async function postHandler(request, response) {
  const result = await gameBuildToken.issue(request.query.slug, request.context.user.id, {
    label: request.body?.label,
  });

  return response.status(201).json(result);
}

async function deleteHandler(request, response) {
  const result = await gameBuildToken.revoke(request.query.slug, request.context.user.id);

  return response.status(200).json(result);
}
