import { version as uuidVersion } from "uuid";
import webserver from "@/infra/webserver";
import activation from "@/models/activation.js";
import user from "@/models/user.js";
import orchestrator from "@/tests/orchestrator.js";

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

describe("PATCH /api/v1/activations/[token_id]", () => {
  describe("Anonymous user", () => {
    test("With nonexistent token", async () => {
      const response = await fetch(`${webserver.origin}/api/v1/activations/b80cfad3-f589-4c0f-b12d-df686093c2a7`, {
        method: "PATCH",
      });
      expect(response.status).toBe(404);
      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "NotFoundError",
        message: "O token de ativação utilizado não foi encontrado no sistema ou expirou.",
        action: "Faça um novo cadastro.",
        status_code: 404,
      });
    });
    test("With expired token", async () => {
      const createdUser = await orchestrator.createUser();
      const activationToken = await activation.create(createdUser.id);

      // A expiração é forçada **no banco**, não com `jest.useFakeTimers`.
      //
      // O token nasce com `created_at`/`expires_at` calculados pelo Postgres
      // (`activation.create`), então adiantar o relógio do Node não muda nada —
      // e a validade é conferida contra o `NOW()` do banco. Envelhecer a linha
      // é o único jeito de representar "token vencido" sem mexer em relógio
      // nenhum.
      const database = (await import("infra/database.js")).default;
      await database.query({
        text: `
          UPDATE user_activation_tokens
          SET created_at = now() - interval '2 hours',
              expires_at = now() - interval '1 hour'
          WHERE id = $1
        `,
        values: [activationToken.id],
      });

      const response = await fetch(`${webserver.origin}/api/v1/activations/${activationToken.id}`, {
        method: "PATCH",
      });
      expect(response.status).toBe(404);
      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "NotFoundError",
        message: "O token de ativação utilizado não foi encontrado no sistema ou expirou.",
        action: "Faça um novo cadastro.",
        status_code: 404,
      });
    });
    test("With already used token", async () => {
      const createdUser = await orchestrator.createUser();
      const activationToken = await activation.create(createdUser.id);

      const response1 = await fetch(`${webserver.origin}/api/v1/activations/${activationToken.id}`, {
        method: "PATCH",
      });
      expect(response1.status).toBe(200);

      const response2 = await fetch(`${webserver.origin}/api/v1/activations/${activationToken.id}`, {
        method: "PATCH",
      });
      expect(response2.status).toBe(404);
      const responseBody2 = await response2.json();
      expect(responseBody2).toEqual({
        name: "NotFoundError",
        message: "O token de ativação utilizado não foi encontrado no sistema ou expirou.",
        action: "Faça um novo cadastro.",
        status_code: 404,
      });
    });
    test("With valid token", async () => {
      const createdUser = await orchestrator.createUser();
      const activationToken = await activation.create(createdUser.id);

      const response = await fetch(`${webserver.origin}/api/v1/activations/${activationToken.id}`, {
        method: "PATCH",
      });
      expect(response.status).toBe(200);
      const responseBody = await response.json();

      expect(responseBody).toMatchObject({
        id: activationToken.id,
        used_at: responseBody.used_at,
        user_id: createdUser.id,
        expires_at: activationToken.expires_at.toISOString(),
        created_at: activationToken.created_at.toISOString(),
        updated_at: responseBody.updated_at,
      });
      expect(uuidVersion(responseBody.id)).toBe(4);
      expect(uuidVersion(responseBody.user_id)).toBe(4);

      expect(Date.parse(responseBody.expires_at)).not.toBeNaN();
      expect(Date.parse(responseBody.created_at)).not.toBeNaN();
      expect(Date.parse(responseBody.updated_at)).not.toBeNaN();

      const updatedAtMs = new Date(responseBody.updated_at).getTime();
      const createdAtMs = new Date(responseBody.created_at).getTime();
      // Allow small negative difference due to clock skew between Node.js and PostgreSQL.
      expect(updatedAtMs - createdAtMs).toBeGreaterThan(-5000);

      const expiresAt = new Date(responseBody.expires_at);
      const createdAt = new Date(responseBody.created_at);

      expiresAt.setMilliseconds(0);
      createdAt.setMilliseconds(0);

      expect(expiresAt - createdAt).toBe(activation.EXPIRATION_IN_MILLISECONDS);

      const activatedUser = await user.findOneById(responseBody.user_id);
      expect(activatedUser.features).toEqual([
        "create:session",
        "read:session",
        "read:post",
        "create:post",
        "update:post",
        "read:user",
        "update:user",
        "read:event",
        "create:event",
        "update:event",
        "read:studio",
        "create:studio",
        "update:studio",
        "delete:studio",
        "read:studio:member",
        "create:studio:member",
        "delete:studio:member",
        "read:studio:invitation",
        "create:studio:invitation",
        "read:studio:follow",
        "create:studio:follow",
        "read:game",
        "read:game:all",
        "create:game",
        "update:game",
        "delete:game",
        "create:game:follow",
        "read:game:follow",
        "create:game:review",
        "update:game:review",
        "read:game_jam",
        "read:game_jam:all",
        "create:game_jam",
        "update:game_jam",
        "create:game_jam:entry",
        "create:game_jam:vote",
        "read:game_build",
        "create:game_build",
        "delete:game_build",
        "read:boardgame",
        "read:boardgame:all",
        "create:boardgame",
        "update:boardgame",
        "delete:boardgame",
        "create:boardgame:follow",
        "read:boardgame:follow",
        "create:boardgame:review",
        "update:boardgame:review",
        "read:book",
        "read:book:all",
        "create:book",
        "update:book",
        "delete:book",
        "create:book:review",
        "update:book:review",
        "create:book:follow",
        "read:book:follow",
        "read:course",
        "create:course",
        "update:course",
        "delete:course",
        "read:course:lesson",
        "create:course:lesson",
        "update:course:lesson",
        "delete:course:lesson",
        "create:course:rating",
        "read:course:rating",
        "create:course:progress",
        "read:course:progress",
        "read:course:comment",
        "create:course:comment",
        "update:course:comment",
        "delete:course:comment",
        "create:course:enrollment",
        "read:course:enrollment",
        "read:news",
        "read:news:all",
        "create:news",
        "update:news",
        "delete:news",
        "create:news:rating",
        "create:news:factcheck",
        "create:news:comment",
        "create:report",
        "read:store",
        "create:store:product",
        "update:store:product",
        "delete:store:product",
        "create:store:order",
        "read:store:order",
        "update:store:order",
        "create:address",
        "read:address",
        "update:address",
        "delete:address",
        "read:meeting:all",
        "read:meeting",
        "create:meeting",
        "update:meeting",
        "delete:meeting",
        "create:testimonial",
        "read:testimonial",
        "read:message",
        "create:message",
        "create:game:like",
        "create:game:comment",
        "create:boardgame:like",
        "create:boardgame:comment",
        "create:book:like",
        "create:book:comment",
        "read:asset",
        "read:asset:all",
        "create:asset",
        "update:asset",
        "delete:asset",
        "read:asset_category",
        "read:asset_category:all",
        "create:asset:like",
        "create:asset:comment",
        "create:asset:review",
        "update:asset:review",
        "read:service",
        "read:service:all",
        "create:service_suggestion",
        "create:profession_suggestion",
        "read:game_genre",
        "read:game_genre:all",
        "create:game_genre_suggestion",
        "create:game_tag",
        "read:content_review",
        "read:content_review:all",
        "create:content_review",
        "update:content_review",
        "delete:content_review",
      ]);
    });
    test("With valid token but user already activated", async () => {
      const createdUser = await orchestrator.createUser();
      await orchestrator.activateUser(createdUser);
      const activationToken = await activation.create(createdUser.id);

      const response = await fetch(`${webserver.origin}/api/v1/activations/${activationToken.id}`, {
        method: "PATCH",
      });
      expect(response.status).toBe(403);
      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "ForbiddenError",
        message: "Você não pode mais utilizar tokens de ativação.",
        action: "Entre em contato com o suporte.",
        status_code: 403,
      });
    });
  });
  describe("Default user", () => {
    test("With valid token, but already logged in user", async () => {
      const user1 = await orchestrator.createUser();
      await orchestrator.activateUser(user1);
      const user1SessionObject = await orchestrator.createSession(user1);

      const user2 = await orchestrator.createUser();
      const user2ActivationToken = await activation.create(user2.id);

      const response = await fetch(`${webserver.origin}/api/v1/activations/${user2ActivationToken.id}`, {
        method: "PATCH",
        headers: {
          Cookie: `session_id=${user1SessionObject.token}`,
        },
      });

      expect(response.status).toBe(403);
      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "ForbiddenError",
        message: "Você não possui permissão para executar esta ação",
        action: 'Verifique se o seu usuário possui a feature "read:activation_token" para executar esta ação.',
        status_code: 403,
      });
    });
  });
});
