import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import database from "infra/database";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";
import boardgame from "models/boardgame";

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("GET/PATCH/DELETE /api/v1/boardgames/[slug]", () => {
  let ownerToken;
  let otherToken;
  let otherUserId;
  let studio;
  let createdBoardgame;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoBoardDetalhe",
      email: "dono.board.detalhe@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456822,
    });
    ownerToken = ownerCtx.sessionToken;

    const otherCtx = await createActivatedUserWithSession({
      username: "OutroBoardDetalhe",
      email: "outro.board.detalhe@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456823,
    });
    otherToken = otherCtx.sessionToken;
    otherUserId = otherCtx.user.id;

    studio = await organization.create(ownerCtx.user, { name: "Estúdio Board Detalhe" });
    createdBoardgame = await boardgame.create(ownerCtx.user.id, studio.id, {
      name: "Jogo de Mesa Detalhe",
      short_description: "Descrição original",
      stage: "concept",
    });
  });

  test("Anonymous user can read boardgame detail", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.name).toBe("Jogo de Mesa Detalhe");
    expect(body.slug).toBe(createdBoardgame.slug);
    expect(body.viewer).toMatchObject({
      isFollowing: false,
      canEdit: false,
      userReview: null,
    });
  });

  test("Owner reads detail with viewer context", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.viewer).toMatchObject({
      isFollowing: false,
      canEdit: true,
      userReview: null,
    });
  });

  test("Reading a non-existent boardgame returns 404", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/board-inexistente`);
    expect(response.status).toBe(404);

    const body = await response.json();
    expect(body.name).toBe("NotFoundError");
  });

  test("Anonymous user cannot update a boardgame", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(403);
  });

  test("Non-owner user cannot update a boardgame", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "PATCH",
      headers: { ...authHeaders(otherToken), "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(403);

    const body = await response.json();
    expect(body.name).toBe("ForbiddenError");
  });

  test("Owner can update a boardgame", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "PATCH",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.short_description).toBe("Nova descrição");
  });

  test("Anonymous user cannot delete a boardgame", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "DELETE",
    });
    expect(response.status).toBe(403);
  });

  test("Non-owner user cannot delete a boardgame", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "DELETE",
      headers: authHeaders(otherToken),
    });
    expect(response.status).toBe(403);

    const body = await response.json();
    expect(body.name).toBe("ForbiddenError");
  });

  test("Owner can delete a boardgame — and the orphan rows go with it", async () => {
    // Prepara o que a exclusão tem de resolver além do `DELETE FROM boardgames`:
    // linhas filhas (seguidor, avaliação, mídia), que caem por `ON DELETE
    // CASCADE`, e denúncia, ação de moderação e análise, que apontam para o
    // jogo por texto/UUID sem FK e só somem porque `boardgame.deleteBoardgame`
    // as apaga.
    await database.query({
      text: `INSERT INTO boardgame_followers (boardgame_id, follower_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      values: [createdBoardgame.id, otherUserId],
    });
    await database.query({
      text: `INSERT INTO boardgame_reviews (boardgame_id, reviewer_id, rating) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      values: [createdBoardgame.id, otherUserId, 4],
    });
    await database.query({
      text: `INSERT INTO boardgame_media (boardgame_id, media_type, url) VALUES ($1, 'video', 'https://exemplo.test/video')`,
      values: [createdBoardgame.id],
    });
    await database.query({
      text: `INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, 'boardgame', $2, 'spam')`,
      values: [otherUserId, createdBoardgame.id],
    });
    // A ação de moderação entra **revogada**: um bloqueio ativo faria
    // `boardgame.findBySlug` responder 404 antes do DELETE (jogo oculto), e o
    // que se quer provar aqui é que a linha órfã some junto, não o bloqueio.
    await database.query({
      text: `INSERT INTO moderation_actions (target_type, target_id, reason, moderator_id, revoked_at) VALUES ('boardgame', $1, 'spam', $2, now())`,
      values: [createdBoardgame.id, otherUserId],
    });
    await database.query({
      text: `INSERT INTO content_reviews (id, slug, title, author_id, content_type, content_id, rating) VALUES (gen_random_uuid(), $1, $2, $3, 'boardgame', $4, 4)`,
      values: ["analise-boardgame-excluido", "Análise do jogo de mesa excluído", otherUserId, createdBoardgame.id],
    });

    const response = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`, {
      method: "DELETE",
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(204);

    // O jogo de mesa não existe mais...
    const afterDelete = await fetch(`${webserver.origin}/api/v1/boardgames/${createdBoardgame.slug}`);
    expect(afterDelete.status).toBe(404);

    // ...nem as linhas filhas (cascata)...
    const boardgameCount = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM boardgames WHERE id = $1`,
      values: [createdBoardgame.id],
    });
    expect(boardgameCount.rows[0].total).toBe(0);

    const followers = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM boardgame_followers WHERE boardgame_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(followers.rows[0].total).toBe(0);

    const reviews = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM boardgame_reviews WHERE boardgame_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(reviews.rows[0].total).toBe(0);

    const media = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM boardgame_media WHERE boardgame_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(media.rows[0].total).toBe(0);

    // ...nem os órfãos sem FK (denúncia, moderação e análise) apontando para ele.
    const reports = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM reports WHERE target_type = 'boardgame' AND target_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(reports.rows[0].total).toBe(0);

    const moderationActions = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM moderation_actions WHERE target_type = 'boardgame' AND target_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(moderationActions.rows[0].total).toBe(0);

    const analyses = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM content_reviews WHERE content_type = 'boardgame' AND content_id = $1`,
      values: [createdBoardgame.id],
    });
    expect(analyses.rows[0].total).toBe(0);
  });
});
