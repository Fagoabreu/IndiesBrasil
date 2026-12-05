import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import event from "models/event";
import game from "models/game";

/**
 * Inscrições e votos de uma game jam.
 *
 * O que este arquivo fixa:
 *
 *  - **inscrever é ato de quem administra o jogo**, não de qualquer membro;
 *  - **a janela manda**: fora do prazo de submissão não entra jogo, fora do
 *    prazo de votação não entra voto — e a recusa é 400 dizendo qual janela;
 *  - **um voto por pessoa, e o voto troca** em vez de acumular; o próprio jogo
 *    não vota em si mesmo;
 *  - **a contagem de votos só existe no resultado**: durante a votação o JSON
 *    das entradas não traz número, e o ranking chega com posições (empate
 *    divide o lugar).
 */

const origin = webserver.origin;

function iso(offsetMinutes) {
  return new Date(Date.now() + offsetMinutes * 60 * 1000).toISOString();
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createJam(ownerId, token, windows) {
  const eventRow = await event.create(
    {
      title: `Jam ${Math.random().toString(36).slice(2, 8)}`,
      event_type: "game_jam",
      visibility: "public",
      status: "published",
      starts_at: iso(-2880),
      ends_at: iso(2880),
    },
    ownerId,
  );

  const response = await fetch(`${origin}/api/v1/game-jams`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(token) },
    body: JSON.stringify({ event_id: eventRow.id, theme: "Tema de teste", ...windows }),
  });

  expect(response.status).toBe(201);

  return response.json();
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("POST /api/v1/game-jams/[slug]/entries", () => {
  let organizer;
  let otherDev;
  let openJam;
  let scheduledJam;
  let ownGame;
  let foreignGame;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "DonoDoJogoJam",
      email: "dono.jogo.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456701,
    });

    otherDev = await createActivatedUserWithSession({
      username: "OutroDevJam",
      email: "outro.dev.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456702,
    });

    ownGame = await game.create(null, organizer.user.id, { name: "Jogo do Organizador" });
    foreignGame = await game.create(null, otherDev.user.id, { name: "Jogo do Outro" });

    openJam = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(-60),
      submissions_close_at: iso(60),
      voting_close_at: iso(120),
    });

    scheduledJam = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(60),
      submissions_close_at: iso(120),
      voting_close_at: iso(180),
    });
  });

  function submit(token, slug, gameSlug) {
    return fetch(`${origin}/api/v1/game-jams/${slug}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? authHeaders(token) : {}) },
      body: JSON.stringify({ game_slug: gameSlug }),
    });
  }

  test("visitante sem sessão recebe 403", async () => {
    const response = await submit(null, openJam.slug, ownGame.slug);
    expect(response.status).toBe(403);
  });

  test("o dono inscreve o próprio jogo", async () => {
    const response = await submit(organizer.sessionToken, openJam.slug, ownGame.slug);

    expect(response.status).toBe(201);
    expect((await response.json()).game_id).toBe(ownGame.id);
  });

  test("o mesmo jogo não entra duas vezes", async () => {
    const response = await submit(organizer.sessionToken, openJam.slug, ownGame.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/já está inscrito/i);
  });

  test("inscrever o jogo de outra pessoa é 403", async () => {
    const response = await submit(otherDev.sessionToken, openJam.slug, ownGame.slug);
    expect(response.status).toBe(403);
  });

  test("fora do prazo de submissão a inscrição é 400", async () => {
    const response = await submit(organizer.sessionToken, scheduledJam.slug, ownGame.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/ainda não abriram/i);
  });

  test("jogo inexistente é 404", async () => {
    const response = await submit(organizer.sessionToken, openJam.slug, "jogo-que-nao-existe");
    expect(response.status).toBe(404);
  });

  test("os candidatos trazem só os jogos que a pessoa administra e ainda não inscreveu", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${openJam.slug}/candidates`, {
      headers: authHeaders(otherDev.sessionToken),
    });

    expect(response.status).toBe(200);

    const candidates = await response.json();
    expect(candidates.map((item) => item.slug)).toEqual([foreignGame.slug]);
  });

  test("depois de inscrito, o jogo sai dos candidatos", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${openJam.slug}/candidates`, {
      headers: authHeaders(organizer.sessionToken),
    });

    expect(await response.json()).toEqual([]);
  });

  test("retirar a inscrição durante o prazo funciona", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${openJam.slug}/entries?game_slug=${ownGame.slug}`, {
      method: "DELETE",
      headers: authHeaders(organizer.sessionToken),
    });

    expect(response.status).toBe(200);
  });

  test("retirar de novo é 404", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${openJam.slug}/entries?game_slug=${ownGame.slug}`, {
      method: "DELETE",
      headers: authHeaders(organizer.sessionToken),
    });

    expect(response.status).toBe(404);
  });
});

describe("PUT /api/v1/game-jams/[slug]/votes", () => {
  let organizer;
  let devB;
  let voter1;
  let voter2;
  let voter3;
  let gameA;
  let gameB;
  let rankJam;
  let entryA;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "DevDoJogoA",
      email: "dev.jogo.a@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456703,
    });

    devB = await createActivatedUserWithSession({
      username: "DevDoJogoB",
      email: "dev.jogo.b@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456704,
    });

    voter1 = await createActivatedUserWithSession({
      username: "JuradoUm",
      email: "jurado.um@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456705,
    });

    voter2 = await createActivatedUserWithSession({
      username: "JuradoDois",
      email: "jurado.dois@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456706,
    });

    voter3 = await createActivatedUserWithSession({
      username: "JuradoTres",
      email: "jurado.tres@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 76123456707,
    });

    gameA = await game.create(null, organizer.user.id, { name: "Jogo A" });
    gameB = await game.create(null, devB.user.id, { name: "Jogo B" });

    // A jam nasce com as inscrições abertas (só assim entra jogo) e os prazos
    // são movidos por PATCH depois das inscrições — é o mesmo caminho que a
    // organização faria à mão, um dia de cada vez.
    rankJam = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(-60),
      submissions_close_at: iso(60),
      voting_close_at: iso(120),
    });

    const entryAResponse = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(organizer.sessionToken) },
      body: JSON.stringify({ game_slug: gameA.slug }),
    });
    entryA = await entryAResponse.json();

    await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(devB.sessionToken) },
      body: JSON.stringify({ game_slug: gameB.slug }),
    });

    await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders(organizer.sessionToken) },
      body: JSON.stringify({
        submissions_open_at: iso(-120),
        submissions_close_at: iso(-60),
        voting_close_at: iso(10),
      }),
    });
  });

  function vote(token, slug, gameSlug) {
    return fetch(`${origin}/api/v1/game-jams/${slug}/votes`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...(token ? authHeaders(token) : {}) },
      body: JSON.stringify({ game_slug: gameSlug }),
    });
  }

  test("votar sem sessão é 403", async () => {
    const response = await vote(null, rankJam.slug, gameA.slug);
    expect(response.status).toBe(403);
  });

  test("votar no próprio jogo é 403", async () => {
    const response = await vote(organizer.sessionToken, rankJam.slug, gameA.slug);

    expect(response.status).toBe(403);
    expect((await response.json()).message).toMatch(/próprio jogo/i);
  });

  test("votar em jogo que não está na jam é 404", async () => {
    const outside = await game.create(null, devB.user.id, { name: "Jogo de Fora" });
    const response = await vote(voter1.sessionToken, rankJam.slug, outside.slug);

    expect(response.status).toBe(404);
  });

  test("três jurados votam: dois em A, um em B", async () => {
    expect((await vote(voter1.sessionToken, rankJam.slug, gameA.slug)).status).toBe(200);
    expect((await vote(voter2.sessionToken, rankJam.slug, gameA.slug)).status).toBe(200);
    expect((await vote(voter3.sessionToken, rankJam.slug, gameB.slug)).status).toBe(200);
  });

  test("durante a votação a contagem não aparece no JSON", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}`, {
      headers: authHeaders(voter1.sessionToken),
    });

    const body = await response.json();
    expect(body.phase).toBe("voting");
    expect(body.entries.map((entry) => entry.vote_count)).toEqual([0, 0]);
    expect(body.entries.every((entry) => entry.position === undefined)).toBe(true);
    expect(body.my_vote_entry_id).toBe(entryA.id);
  });

  test("votar de novo em outro jogo troca o voto, não acumula", async () => {
    const response = await vote(voter3.sessionToken, rankJam.slug, gameA.slug);
    expect(response.status).toBe(200);

    const reloaded = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}`, {
      headers: authHeaders(voter3.sessionToken),
    });

    expect((await reloaded.json()).my_vote_entry_id).toBe(entryA.id);
  });

  test("o voto pode ser removido durante a votação", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}/votes`, {
      method: "DELETE",
      headers: authHeaders(voter3.sessionToken),
    });

    expect(response.status).toBe(200);

    const reloaded = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}`, {
      headers: authHeaders(voter3.sessionToken),
    });

    expect((await reloaded.json()).my_vote_entry_id).toBeNull();
  });

  test("fora da votação, votar é 400", async () => {
    const closed = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(-60),
      submissions_close_at: iso(60),
      voting_close_at: iso(120),
    });

    const response = await vote(voter1.sessionToken, closed.slug, gameA.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/votação não está aberta/i);
  });

  test("fechada a votação, o resultado sai com posições e contagem", async () => {
    const resultJam = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(-60),
      submissions_close_at: iso(60),
      voting_close_at: iso(120),
    });

    for (const [token, gameSlug] of [
      [organizer.sessionToken, gameA.slug],
      [devB.sessionToken, gameB.slug],
    ]) {
      const entryResponse = await fetch(`${origin}/api/v1/game-jams/${resultJam.slug}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(token) },
        body: JSON.stringify({ game_slug: gameSlug }),
      });
      expect(entryResponse.status).toBe(201);
    }

    // Fecha as inscrições e deixa dois segundos de votação.
    const moved = await fetch(`${origin}/api/v1/game-jams/${resultJam.slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders(organizer.sessionToken) },
      body: JSON.stringify({
        submissions_open_at: iso(-120),
        submissions_close_at: iso(-60),
        voting_close_at: new Date(Date.now() + 2000).toISOString(),
      }),
    });
    expect((await moved.json()).phase).toBe("voting");

    // A (do organizador) leva dois votos; B leva um.
    expect((await vote(voter1.sessionToken, resultJam.slug, gameA.slug)).status).toBe(200);
    expect((await vote(voter2.sessionToken, resultJam.slug, gameA.slug)).status).toBe(200);
    expect((await vote(voter3.sessionToken, resultJam.slug, gameB.slug)).status).toBe(200);

    await wait(2600);

    const response = await fetch(`${origin}/api/v1/game-jams/${resultJam.slug}`);
    const body = await response.json();

    expect(body.phase).toBe("results");
    expect(body.entries.map((entry) => [entry.game_name, entry.position, entry.vote_count])).toEqual([
      ["Jogo A", 1, 2],
      ["Jogo B", 2, 1],
    ]);
  });
});
