import { createRouter } from "next-connect";
import controller from "infra/controller";
import gameJam from "models/gameJam";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game_jam:all"), getHandler)
  .post(controller.canRequest("create:game_jam"), postHandler)
  .handler(controller.errorHandlers);

/**
 * Game jams da plataforma.
 *
 * A lista é pública (`read:game_jam:all` está entre as features anônimas) porque
 * a jam é a porta de entrada de quem quer participar: exigir conta para ver o
 * tema e os prazos esconderia justamente o convite.
 *
 * Devolve array cru, como `GET /api/v1/games`: a página consome o mesmo formato
 * que o model devolve, sem camada de envelope para desfazer.
 */
async function getHandler(request, response) {
  const jams = await gameJam.findAll();
  return response.status(200).json(jams);
}

/**
 * POST /api/v1/game-jams
 *
 * Body: `{ event_id, theme, description?, rules?, submissions_open_at,
 *          submissions_close_at, voting_close_at }`
 *
 * Cria o sistema de jam de um evento que já existe na agenda e é do tipo
 * `game_jam`. Quem manda é a permissão do **evento** (`event.canManageEvent`),
 * checada no model — a feature `create:game_jam` só diz que a pessoa é membro
 * ativo, não que aquele evento é dela.
 */
async function postHandler(request, response) {
  const jam = await gameJam.create(request.context.user.id, request.body ?? {});
  return response.status(201).json(jam);
}
