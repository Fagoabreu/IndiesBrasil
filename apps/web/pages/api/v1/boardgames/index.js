import { createRouter } from "next-connect";
import controller from "infra/controller";
import boardgame from "models/boardgame";
import { parseAiLevelFilter, parseContentRatingFilter } from "lib/productFilters";
import { resolveProductSort } from "lib/productSort";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:boardgame:all"), getHandler)
  .handler(controller.errorHandlers);

async function getHandler(request, response) {
  const { page = 1, limit = 20, search = "", category = "", stage = "", isfollowing, content_rating, ai_level, sort } = request.query;
  const requestUser = request.context.user;

  if (isfollowing === "true" && requestUser.id) {
    const boardgames = await boardgame.findFollowedBy(requestUser.id);
    return response.status(200).json(boardgames);
  }

  const productSort = resolveProductSort(sort);

  const boardgames = await boardgame.findAll({
    page: Number(page),
    limit: Math.min(Number(limit), 50),
    search,
    category,
    stage,
    contentRating: parseContentRatingFilter(content_rating),
    aiLevel: parseAiLevelFilter(ai_level),
    // `rating` (padrão) = melhor avaliado primeiro; `recent` = leitura antiga.
    sort: productSort.field,
  });
  return response.status(200).json(boardgames);
}
