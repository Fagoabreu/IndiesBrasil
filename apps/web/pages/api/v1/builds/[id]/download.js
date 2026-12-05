import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuild from "models/gameBuild";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_build"), getHandler)
  .handler(controller.errorHandlers);

/**
 * `GET /api/v1/builds/[id]/download` — começa o download.
 *
 * Responde **302 para a URL pré-assinada** em vez de devolver o JSON com o
 * endereço: o navegador já segue o `Location` e o arquivo sai do bucket, sem
 * uma segunda ida ao app. Para o caso em que o cliente quer o endereço (o app
 * desktop, um `curl`), o JSON não é necessário — o próprio redirect serve.
 *
 * A autorização é do model (`authorizeDownload`): arquivo `open` desce para
 * visitante; `entitled` exige sessão **e** licença em `game_entitlements`;
 * `pending` responde 404. Colocar a checagem aqui deixaria o caminho do app
 * desktop (que também chama esta rota) sem a mesma regra.
 */
async function getHandler(request, response) {
  const download = await gameBuild.authorizeDownload(request.query.id, request.context.user?.id ?? null);

  response.setHeader("Cache-Control", "no-store");

  return response.redirect(302, download.url);
}
