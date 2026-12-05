const { default: orchestrator } = require("tests/orchestrator");
import session from "models/session";
import database from "infra/database";
import { version as uuidVersion } from "uuid";
import setCookieParser from "set-cookie-parser";
import webserver from "@/infra/webserver";

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

describe("GET /api/v1/user", () => {
  describe("Anonymous user", () => {
    test("Retrieving the endpoint", async () => {
      const response = await fetch(`${webserver.origin}/api/v1/user`);
      expect(response.status).toBe(403);
      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "ForbiddenError",
        message: "Você não possui permissão para executar esta ação",
        action: 'Verifique se o seu usuário possui a feature "read:session" para executar esta ação.',
        status_code: 403,
      });
    });
  });
  describe("Default user", () => {
    test("With valid session", async () => {
      const createdUser = await orchestrator.createUser({
        username: "UserWithValidSession",
      });
      const activatedUser = await orchestrator.activateUser(createdUser);

      const sessionObject = await orchestrator.createSession(createdUser);
      const response = await fetch(`${webserver.origin}/api/v1/user`, {
        headers: {
          Cookie: `session_id=${sessionObject.token}`,
        },
      });

      expect(response.status).toBe(200);
      const cacheControl = response.headers.get("Cache-Control");
      // Valor corrigido: antes era `no-store,no-cache-max-age=0,must-revalidate`
      // (diretiva inválida, `no-cache-max-age=0`).
      expect(cacheControl).toBe("no-store, no-cache, must-revalidate, max-age=0");

      const responseBody = await response.json();
      expect(responseBody).toEqual({
        id: createdUser.id,
        username: "UserWithValidSession",
        reputation: 0,
        cpf: activatedUser.cpf,
        email: activatedUser.email,
        created_at: createdUser.created_at.toISOString(),
        updated_at: activatedUser.updated_at.toISOString(),
        visibility: "public",
        resumo: activatedUser.resumo,
        avatar_image: null,
        background_image: null,
        bio: activatedUser.bio,
        features: [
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
        ],
      });
      expect(uuidVersion(responseBody.id)).toBe(4);
      expect(Date.parse(responseBody.created_at)).not.toBeNaN();
      expect(Date.parse(responseBody.updated_at)).not.toBeNaN();

      //Session renewal assertions
      const renewedSessionObject = await session.findOneValidByToken(sessionObject.token);

      expect(renewedSessionObject.expires_at > sessionObject.expires_at).toEqual(true);
      expect(renewedSessionObject.updated_at > sessionObject.updated_at).toEqual(true);

      //set cookies assertions
      const parsedSetCookie = setCookieParser(response, {
        map: true,
      });

      expect(parsedSetCookie.session_id).toEqual({
        name: "session_id",
        value: sessionObject.token,
        maxAge: session.EXPIRATION_IN_MILLISECONDS / 1000,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      });
    });

    test("With nomexistent session", async () => {
      const nonExistentToken = "488c8ec227ddf131fbff9ecf7450a402fc98860f0ff45063630a8782d0539d70815af89b89159c266318f5c386371e27";
      const response = await fetch(`${webserver.origin}/api/v1/user`, {
        headers: {
          Cookie: `session_id=${nonExistentToken}`,
        },
      });

      expect(response.status).toBe(401);

      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "UnauthorizedError",
        message: "Usuario não possui sessão ativa.",
        action: "Verifique se o usuário está logado e tente novamente.",
        status_code: 401,
      });

      // Set-Cookie assertions
      const parsedSetCookie = setCookieParser(response, {
        map: true,
      });

      expect(parsedSetCookie.session_id).toEqual({
        name: "session_id",
        value: "invalid",
        maxAge: -1,
        path: "/",
        sameSite: "Lax",
        httpOnly: true,
      });
    });

    test("With expired session", async () => {
      const createdUser = await orchestrator.createUser({
        username: "UserWithExpiredSession",
      });
      await orchestrator.activateUser(createdUser);
      const sessionObject = await orchestrator.createSession(createdUser);

      await session.expireById(sessionObject.id);

      const response = await fetch(`${webserver.origin}/api/v1/user`, {
        headers: {
          Cookie: `session_id=${sessionObject.token}`,
        },
      });

      expect(response.status).toBe(401);

      const responseBody = await response.json();
      expect(responseBody).toEqual({
        name: "UnauthorizedError",
        message: "Usuario não possui sessão ativa.",
        action: "Verifique se o usuário está logado e tente novamente.",
        status_code: 401,
      });

      // Set-Cookie assertions
      const parsedSetCookie = setCookieParser(response, {
        map: true,
      });

      expect(parsedSetCookie.session_id).toEqual({
        name: "session_id",
        value: "invalid",
        maxAge: -1,
        path: "/",
        sameSite: "Lax",
        httpOnly: true,
      });
    });

    test("With halfway-expired session", async () => {
      const createdUser = await orchestrator.createUser({
        username: "UserWithHalfwayExpiredSession",
      });
      const updatedUser = await orchestrator.activateUser(createdUser);
      const sessionObject = await orchestrator.createSession(createdUser);

      const { rows } = await database.query({
        text: `UPDATE sessions
          SET expires_at = now() + interval '15 days', updated_at = now() - interval '15 days'
          WHERE id = $1 RETURNING expires_at, updated_at`,
        values: [sessionObject.id],
      });
      const previousSession = rows[0];
      const requestStartedAt = Date.now();
      const response = await fetch(`${webserver.origin}/api/v1/user`, {
        headers: {
          Cookie: `session_id=${sessionObject.token}`,
        },
      });

      const requestFinishedAt = Date.now();
      expect(response.status).toBe(200);

      const responseBody = await response.json();
      expect(responseBody).toEqual({
        id: createdUser.id,
        username: "UserWithHalfwayExpiredSession",
        reputation: 0,
        email: createdUser.email,
        created_at: createdUser.created_at.toISOString(),
        updated_at: updatedUser.updated_at.toISOString(),
        cpf: updatedUser.cpf,
        resumo: createdUser.resumo,
        visibility: "public",
        avatar_image: null,
        background_image: null,
        bio: createdUser.bio,
        features: [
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
        ],
      });
      expect(uuidVersion(responseBody.id)).toBe(4);
      expect(Date.parse(responseBody.created_at)).not.toBeNaN();
      expect(Date.parse(responseBody.updated_at)).not.toBeNaN();

      const renewedSessionObject = await session.findOneValidByToken(sessionObject.token);
      const expiresAt = renewedSessionObject.expires_at;
      const updatedAt = renewedSessionObject.updated_at;
      expect(updatedAt > previousSession.updated_at).toEqual(true);
      expect(expiresAt > previousSession.expires_at).toEqual(true);
      expect(expiresAt.getTime()).toBeGreaterThanOrEqual(requestStartedAt + session.EXPIRATION_IN_MILLISECONDS);
      expect(expiresAt.getTime()).toBeLessThanOrEqual(requestFinishedAt + session.EXPIRATION_IN_MILLISECONDS);

      const parsedCookie = setCookieParser(response, { map: true });
      expect(parsedCookie.session_id).toEqual({
        name: "session_id",
        value: renewedSessionObject.token,
        maxAge: session.EXPIRATION_IN_MILLISECONDS / 1000,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      });
    });
  });
});
