import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuild from "models/gameBuild";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_build"), getHandler)
  .post(controller.canPublishBuild(), postHandler)
  .handler(controller.errorHandlers);

/**
 * Arquivos de um jogo.
 *
 * `GET /api/v1/games/[slug]/builds` lista os downloads disponíveis — público,
 * porque o visitante precisa saber que existe um arquivo para baixar. A lista
 * do visitante só traz `ready`; quem administra o jogo recebe também os
 * `pending` (`can_manage` na resposta).
 *
 * `POST` é o **passo 1** da publicação: cria a linha `pending` e devolve a URL
 * pré-assinada para o cliente enviar o arquivo direto ao bucket. O passo 2 é
 * `POST .../builds/[build_id]/confirm`.
 *
 * A rota aceita **duas credenciais** (`controller.canPublishBuild`): a sessão de
 * quem administra o jogo e o token de build no header `Authorization: Bearer`
 * — é assim que uma esteira de CI publica uma release sem navegador e sem que o
 * arquivo passe pelo servidor. A feature (`create:game_build`) só prova "membro
 * ativo"; que o jogo seja dele (ou do token) é checagem de model
 * (`canManageBuild`), a mesma regra de inscrever um jogo numa jam.
 */
async function getHandler(request, response) {
  const result = await gameBuild.findByGame(request.query.slug, { userId: request.context.user?.id ?? null });

  return response.status(200).json(result);
}

async function postHandler(request, response) {
  const result = await gameBuild.requestUpload(request.query.slug, request.context.buildActor, request.body || {});

  return response.status(201).json(result);
}
