import { createRouter } from "next-connect";
import controller from "infra/controller";
import boardgame from "models/boardgame";
import { ForbiddenError } from "infra/errors";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:boardgame"), getHandler)
  .patch(controller.canRequest("update:boardgame"), patchHandler)
  .delete(controller.canRequest("delete:boardgame"), deleteHandler)
  .handler(controller.errorHandlers);

async function getHandler(request, response) {
  const { slug } = request.query;
  const requestUser = request.context.user;

  const boardgameData = await boardgame.findBySlug(slug);
  const isFollowingBoardgame = requestUser.id ? await boardgame.isFollowing(boardgameData.id, requestUser.id) : false;
  const canEditBoardgame = await boardgame.canEdit(boardgameData.id, requestUser);
  const userReview = requestUser.id ? await boardgame.getUserReview(boardgameData.id, requestUser.id) : null;

  const likesCount = await boardgame.getLikesCount(boardgameData.id);
  const commentsCount = await boardgame.getCommentsCount(boardgameData.id);
  const likedByUser = requestUser.id ? await boardgame.isLiked(boardgameData.id, requestUser.id) : false;

  return response.status(200).json({
    ...boardgameData,
    viewer: {
      isFollowing: isFollowingBoardgame,
      canEdit: canEditBoardgame,
      userReview,
      likesCount,
      commentsCount,
      likedByUser,
    },
  });
}

async function patchHandler(request, response) {
  const requestUser = request.context.user;
  const { slug } = request.query;

  const boardgameData = await boardgame.findBySlug(slug);
  const canEditBoardgame = await boardgame.canEdit(boardgameData.id, requestUser);

  if (!canEditBoardgame) {
    throw new ForbiddenError({
      message: "Você não tem permissão para editar este jogo de mesa.",
    });
  }

  const updated = await boardgame.update(slug, request.body);
  return response.status(200).json(updated);
}

async function deleteHandler(request, response) {
  const requestUser = request.context.user;
  const { slug } = request.query;

  const boardgameData = await boardgame.findBySlug(slug);
  const canEditBoardgame = await boardgame.canEdit(boardgameData.id, requestUser);

  if (!canEditBoardgame) {
    throw new ForbiddenError({
      message: "Você não tem permissão para excluir este jogo de mesa.",
    });
  }

  await boardgame.deleteBoardgame(slug);
  return response.status(204).end();
}
