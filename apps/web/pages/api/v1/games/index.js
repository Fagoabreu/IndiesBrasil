import { createRouter } from "next-connect";
import controller from "infra/controller";
import game from "models/game";
import { parseAiLevelFilter, parseContentRatingFilter } from "lib/productFilters";
import { resolveProductSort } from "lib/productSort";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:game:all"), getHandler)
  .handler(controller.errorHandlers);

async function getHandler(request, response) {
  const { page = 1, limit = 20, search = "", genre = "", stage = "", tag = "", isfollowing, content_rating, ai_level, sort } = request.query;
  const requestUser = request.context.user;

  if (isfollowing === "true" && requestUser.id) {
    const games = await game.findFollowedBy(requestUser.id);
    return response.status(200).json(games);
  }

  const productSort = resolveProductSort(sort);

  const games = await game.findAll({
    page: Number(page),
    limit: Math.min(Number(limit), 50),
    search,
    genre,
    stage,
    // `?tag=` é valor exato de tag (clique no chip); `?q=` casa trecho, inclusive
    // em tag. A distinção é a mesma de `?profession=` em `/membros`.
    tag: typeof tag === "string" ? tag : "",
    contentRating: parseContentRatingFilter(content_rating),
    aiLevel: parseAiLevelFilter(ai_level),
    // `rating` (padrão) = melhor avaliado primeiro; `recent` = leitura antiga.
    sort: productSort.field,
  });
  return response.status(200).json(games);
}
