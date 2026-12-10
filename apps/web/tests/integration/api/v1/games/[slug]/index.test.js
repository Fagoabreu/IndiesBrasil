import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import database from "infra/database";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";
import game from "models/game";

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("GET/PATCH/DELETE /api/v1/games/[slug]", () => {
  let owner;
  let ownerToken;
  let otherToken;
  let otherUserId;
  let studio;
  let createdGame;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoJogoDetalhe",
      email: "dono.jogo.detalhe@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456802,
    });
    owner = ownerCtx.user;
    ownerToken = ownerCtx.sessionToken;

    const otherCtx = await createActivatedUserWithSession({
      username: "OutroJogoDetalhe",
      email: "outro.jogo.detalhe@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456803,
    });
    otherToken = otherCtx.sessionToken;
    otherUserId = otherCtx.user.id;

    studio = await organization.create(owner, { name: "Estúdio Jogo Detalhe" });
    createdGame = await game.create(studio.id, owner.id, {
      name: "Jogo Detalhe",
      short_description: "Descrição original",
      stage: "concept",
    });
  });

  test("Anonymous user can read game detail", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.name).toBe("Jogo Detalhe");
    expect(body.slug).toBe(createdGame.slug);
    expect(body.viewer).toMatchObject({
      isFollowing: false,
      canEdit: false,
      userReview: null,
    });
    expect(Array.isArray(body.platforms)).toBe(true);
    expect(Array.isArray(body.media)).toBe(true);
    expect(Array.isArray(body.team)).toBe(true);
    expect(Array.isArray(body.store_pages)).toBe(true);
    expect(Array.isArray(body.tags)).toBe(true);
  });

  test("Owner reads detail with viewer context", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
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

  test("Reading a non-existent game returns 404", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/jogo-inexistente`);
    expect(response.status).toBe(404);

    const body = await response.json();
    expect(body.name).toBe("NotFoundError");
  });

  test("Anonymous user cannot update a game", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(403);
  });

  test("Non-owner user cannot update a game", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "PATCH",
      headers: { ...authHeaders(otherToken), "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(403);

    const body = await response.json();
    expect(body.name).toBe("ForbiddenError");
  });

  test("Owner can update a game", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "PATCH",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({ short_description: "Nova descrição" }),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.short_description).toBe("Nova descrição");
  });

  test("Anonymous user cannot delete a game", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "DELETE",
    });
    expect(response.status).toBe(403);
  });

  test("Non-owner user cannot delete a game", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "DELETE",
      headers: authHeaders(otherToken),
    });
    expect(response.status).toBe(403);
  });

  test("Owner can delete a game — and the orphan rows go with it", async () => {
    // Prepara o que a exclusão tem de resolver além do `DELETE FROM games`:
    // linhas filhas (seguidor, avaliação), que caem por `ON DELETE CASCADE`, e
    // denúncia + ação de moderação, que apontam para `target_id` texto sem FK e
    // só somem porque `game.deleteGame` as apaga.
    await database.query({
      text: `INSERT INTO game_followers (game_id, follower_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      values: [createdGame.id, otherUserId],
    });
    await database.query({
      text: `INSERT INTO game_reviews (game_id, reviewer_id, rating) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      values: [createdGame.id, otherUserId, 4],
    });
    await database.query({
      text: `INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, 'game', $2, 'spam')`,
      values: [otherUserId, createdGame.id],
    });
    // A ação de moderação entra **revogada**: um bloqueio ativo faria
    // `game.findBySlug` responder 404 antes do DELETE (jogo oculto), e o que se
    // quer provar aqui é que a linha órfã some junto, não o bloqueio.
    await database.query({
      text: `INSERT INTO moderation_actions (target_type, target_id, reason, moderator_id, revoked_at) VALUES ('game', $1, 'spam', $2, now())`,
      values: [createdGame.id, otherUserId],
    });
    // A análise também não tem FK com o jogo: `content_id` é polimórfico. Sem a
    // limpeza em `game.deleteGame`, ela seguiria publicada em `/analises`.
    await database.query({
      text: `INSERT INTO content_reviews (id, slug, title, author_id, content_type, content_id, rating) VALUES (gen_random_uuid(), $1, $2, $3, 'game', $4, 4)`,
      values: ["analise-jogo-excluido", "Análise do jogo excluído", otherUserId, createdGame.id],
    });

    const response = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`, {
      method: "DELETE",
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(204);

    // O jogo não existe mais...
    const afterDelete = await fetch(`${webserver.origin}/api/v1/games/${createdGame.slug}`);
    expect(afterDelete.status).toBe(404);

    // ...nem as linhas filhas (cascata)...
    const gameCount = await database.query({ text: `SELECT COUNT(*)::int AS total FROM games WHERE id = $1`, values: [createdGame.id] });
    expect(gameCount.rows[0].total).toBe(0);

    const followers = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM game_followers WHERE game_id = $1`,
      values: [createdGame.id],
    });
    expect(followers.rows[0].total).toBe(0);

    const reviews = await database.query({ text: `SELECT COUNT(*)::int AS total FROM game_reviews WHERE game_id = $1`, values: [createdGame.id] });
    expect(reviews.rows[0].total).toBe(0);

    // ...nem os órfãos sem FK (denúncia e moderação) apontando para ele.
    const reports = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM reports WHERE target_type = 'game' AND target_id = $1`,
      values: [createdGame.id],
    });
    expect(reports.rows[0].total).toBe(0);

    const moderationActions = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM moderation_actions WHERE target_type = 'game' AND target_id = $1`,
      values: [createdGame.id],
    });
    expect(moderationActions.rows[0].total).toBe(0);

    // A análise publicada do jogo também sai: `content_id` é polimórfico e a
    // linha ficaria órfã — e ainda visível em `/analises`.
    const analyses = await database.query({
      text: `SELECT COUNT(*)::int AS total FROM content_reviews WHERE content_type = 'game' AND content_id = $1`,
      values: [createdGame.id],
    });
    expect(analyses.rows[0].total).toBe(0);
  });
});
