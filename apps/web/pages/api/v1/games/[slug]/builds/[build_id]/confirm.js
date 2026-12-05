import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuild from "models/gameBuild";

export default createRouter().use(controller.injectAnonymousOrUser).post(controller.canPublishBuild(), postHandler).handler(controller.errorHandlers);

/**
 * Passo 2 da publicação: `POST /api/v1/games/[slug]/builds/[build_id]/confirm`.
 *
 * Rota separada do `POST` da lista porque são dois tempos distintos: o primeiro
 * cria a linha `pending` **antes** de o arquivo sair do cliente; este confirma
 * que o objeto existe no bucket e com que tamanho (`headObject`). Juntar os
 * dois num só endpoint exigiria que o servidor recebesse o arquivo — que é
 * exatamente o que o envio direto ao R2 evita.
 *
 * Aceita as mesmas duas credenciais do passo 1 (`controller.canPublishBuild`):
 * sem isso um CI criaria a linha e não conseguiria confirmar, deixando um
 * `pending` que viraria lixo.
 */
async function postHandler(request, response) {
  const build = await gameBuild.confirmUpload(request.query.build_id, request.context.buildActor);

  return response.status(200).json(build);
}
