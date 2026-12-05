import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameBuild from "models/gameBuild";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_build"), getHandler)
  .post(controller.canRequest("create:game_build"), postHandler)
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
 * pré-assinada para o navegador enviar o arquivo direto ao bucket. O passo 2 é
 * `POST .../builds/[build_id]/confirm`.
 *
 * A feature (`create:game_build`) só prova "membro ativo"; que o jogo seja
 * dele é checagem de model (`game.canEdit`), a mesma regra de inscrever um
 * jogo numa jam.
 */
async function getHandler(request, response) {
  const result = await gameBuild.findByGame(request.query.slug, { userId: request.context.user?.id ?? null });

  return response.status(200).json(result);
}

async function postHandler(request, response) {
  const result = await gameBuild.requestUpload(request.query.slug, request.context.user.id, request.body || {});

  return response.status(201).json(result);
}
