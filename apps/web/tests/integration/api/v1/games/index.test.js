import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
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

describe("GET /api/v1/games", () => {
  let owner;
  let ownerToken;
  let studio;
  let createdGame;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoJogoLista",
      email: "dono.jogo.lista@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456801,
    });
    owner = ownerCtx.user;
    ownerToken = ownerCtx.sessionToken;

    studio = await organization.create(owner, { name: "Estúdio Jogo Lista" });
    createdGame = await game.create(studio.id, owner.id, {
      name: "Jogo da Lista",
      short_description: "Descrição curta do jogo",
      genre: "Ação",
      stage: "concept",
    });
  });

  test("Anonymous user can list games", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(1);
    expect(body[0].name).toBe("Jogo da Lista");
    expect(body[0].slug).toBe(createdGame.slug);
  });

  test("Search filter returns matching games", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games?search=Lista`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toHaveLength(1);
    expect(body[0].name).toBe("Jogo da Lista");
  });

  test("Search filter with no match returns empty list", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games?search=Inexistente`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual([]);
  });

  test("Anonymous isfollowing falls back to full list", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games?isfollowing=true`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toHaveLength(1);
    expect(body[0].name).toBe("Jogo da Lista");
  });

  test("Activated user can list followed games", async () => {
    await game.followGame(createdGame.id, owner.id);

    const response = await fetch(`${webserver.origin}/api/v1/games?isfollowing=true`, {
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toHaveLength(1);
    expect(body[0].name).toBe("Jogo da Lista");
  });
});

/**
 * Ordem padrão do catálogo (`lib/productSort.js`): avaliação desc → completude →
 * seguidores. `?sort=recent` preserva a leitura antiga (`created_at` desc).
 *
 * O caso monta o cenário que separa as duas ordens: o jogo **bem avaliado é mais
 * antigo** e o jogo **sem nota é mais novo**. Se o padrão ainda fosse
 * `created_at`, o novo apareceria primeiro — e o teste falharia.
 */
describe("GET /api/v1/games — ordenação do catálogo", () => {
  let ratedGame;
  let newerGame;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoOrdemJogo",
      email: "dono.ordem.jogo@curso.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 55123456901,
    });

    const orderStudio = await organization.create(ownerCtx.user, { name: "Estúdio Ordem Jogo" });

    // Criado primeiro (mais antigo) e com nota máxima.
    ratedGame = await game.create(orderStudio.id, ownerCtx.user.id, {
      name: "Jogo Antigo Bem Avaliado",
      short_description: "Recebeu nota máxima",
      genre: "Ação",
      stage: "released",
    });
    await game.createReview(ratedGame.id, ownerCtx.user.id, { rating: 5, content: "Excelente" });

    // Criado depois (mais novo) e sem nenhuma avaliação.
    newerGame = await game.create(orderStudio.id, ownerCtx.user.id, {
      name: "Jogo Novo Sem Nota",
      short_description: "Ainda sem avaliações",
      genre: "Ação",
      stage: "concept",
    });
  });

  test("sem parâmetro ordena por avaliação — o bem avaliado vem antes do novo sem nota", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games`);
    expect(response.status).toBe(200);

    const names = (await response.json()).map((item) => item.name);
    expect(names).toContain(ratedGame.name);
    expect(names.indexOf(ratedGame.name)).toBeLessThan(names.indexOf(newerGame.name));
  });

  test("?sort=recent devolve a leitura antiga — o mais novo primeiro", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/games?sort=recent`);
    expect(response.status).toBe(200);

    const names = (await response.json()).map((item) => item.name);
    expect(names).toContain(newerGame.name);
    expect(names.indexOf(newerGame.name)).toBeLessThan(names.indexOf(ratedGame.name));
  });

  test("?sort= desconhecido responde 400, não o padrão", async () => {
    // Sem o 400, `?sort=avaliacao` devolveria o catálogo como se a ordenação
    // pedida tivesse sido aplicada.
    const response = await fetch(`${webserver.origin}/api/v1/games?sort=avaliacao`);
    expect(response.status).toBe(400);
  });
});
