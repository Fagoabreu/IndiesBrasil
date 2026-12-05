import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import event from "models/event";
import game from "models/game";

/**
 * Anúncio do resultado da jam no feed.
 *
 * O ranking já existia na página da jam; o que este arquivo fixa é o **post**:
 *
 *  - **quem publica é quem organiza o evento**, e só depois do fim da votação —
 *    antes disso o anúncio sairia com a contagem parcial que a jam esconde;
 *  - **cancelada não anuncia** e **sem inscrição não há o que anunciar**: os
 *    dois viram 400 com a razão, não um post vazio;
 *  - **o texto vem do ranking**: pódio com votos, totais da jam inteira e o
 *    link do ranking — nada digitado à mão pela tela;
 *  - **publicar de novo não duplica**: a segunda chamada devolve o mesmo post
 *    com 200, e o feed continua com um anúncio só.
 */

const origin = webserver.origin;

function iso(offsetMinutes) {
  return new Date(Date.now() + offsetMinutes * 60 * 1000).toISOString();
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function jsonHeaders(token) {
  return { "Content-Type": "application/json", ...(token ? authHeaders(token) : {}) };
}

async function createJam(ownerId, token, windows) {
  const eventRow = await event.create(
    {
      title: `Jam do resultado ${Math.random().toString(36).slice(2, 8)}`,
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
    headers: jsonHeaders(token),
    body: JSON.stringify({ event_id: eventRow.id, theme: "Cor única", ...windows }),
  });

  assertStatus(response, 201, "abrir a jam de teste");

  return { jam: await response.json(), event: eventRow };
}

function submitEntry(token, jamSlug, gameSlug) {
  return fetch(`${origin}/api/v1/game-jams/${jamSlug}/entries`, {
    method: "POST",
    headers: jsonHeaders(token),
    body: JSON.stringify({ game_slug: gameSlug }),
  });
}

function vote(token, jamSlug, gameSlug) {
  return fetch(`${origin}/api/v1/game-jams/${jamSlug}/votes`, {
    method: "PUT",
    headers: jsonHeaders(token),
    body: JSON.stringify({ game_slug: gameSlug }),
  });
}

function patchWindows(token, jamSlug, windows) {
  return fetch(`${origin}/api/v1/game-jams/${jamSlug}`, {
    method: "PATCH",
    headers: jsonHeaders(token),
    body: JSON.stringify(windows),
  });
}

function postResults(token, jamSlug) {
  return fetch(`${origin}/api/v1/game-jams/${jamSlug}/results`, {
    method: "POST",
    headers: token ? jsonHeaders(token) : undefined,
  });
}

/**
 * Confere status na preparação sem `expect` solto em `beforeAll` (a regra
 * `jest/no-standalone-expect` proíbe, e o erro aponta a linha do setup: com a
 * mensagem junto, a falha diz qual passo quebrou).
 */
function assertStatus(response, expected, what) {
  if (response.status !== expected) {
    throw new Error(`${what}: esperava HTTP ${expected}, veio ${response.status}`);
  }
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("POST /api/v1/game-jams/[slug]/results", () => {
  let organizer;
  let devB;
  let voters;
  let gameA;
  let gameB;
  let rankJam;
  let rankEvent;
  let openJam;
  let cancelledJam;
  let emptyJam;
  let resultPostId;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "OrganizaResultadoJam",
      email: "organiza.resultado.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456701,
    });

    devB = await createActivatedUserWithSession({
      username: "DevDoJogoBJam",
      email: "dev.jogo.b.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456702,
    });

    voters = [];
    for (const [index, username] of ["JuradoUm", "JuradoDois", "JuradoTres"].entries()) {
      voters.push(
        await createActivatedUserWithSession({
          username,
          email: `${username.toLowerCase()}.resultado@teste.dev`,
          password: TEST_CREDENTIALS.userDefault,
          cpf: 75123456710 + index,
        }),
      );
    }

    gameA = await game.create(null, organizer.user.id, { name: "Jogo A do Resultado" });
    gameB = await game.create(null, devB.user.id, { name: "Jogo B do Resultado" });

    // ── a jam que vai ser anunciada ──
    // Nasce com as inscrições abertas (só assim entra jogo) e a votação é
    // encurtada por PATCH depois dos votos: é o caminho que a organização faria
    // à mão, sem mexer no banco por fora do produto.
    const created = await createJam(organizer.user.id, organizer.sessionToken, {
      submissions_open_at: iso(-60),
      submissions_close_at: iso(60),
      voting_close_at: iso(120),
    });

    rankJam = created.jam;
    rankEvent = created.event;

    assertStatus(await submitEntry(organizer.sessionToken, rankJam.slug, gameA.slug), 201, "inscrever o jogo A");
    assertStatus(await submitEntry(devB.sessionToken, rankJam.slug, gameB.slug), 201, "inscrever o jogo B");

    const moved = await patchWindows(organizer.sessionToken, rankJam.slug, {
      submissions_open_at: iso(-120),
      submissions_close_at: iso(-60),
      voting_close_at: new Date(Date.now() + 2500).toISOString(),
    });
    assertStatus(moved, 200, "mover os prazos para a votação");
    if ((await moved.json()).phase !== "voting") throw new Error("a jam não entrou em votação");

    // A (do organizador) leva dois votos; B leva um.
    assertStatus(await vote(voters[0].sessionToken, rankJam.slug, gameA.slug), 200, "voto do jurado 1");
    assertStatus(await vote(voters[1].sessionToken, rankJam.slug, gameA.slug), 200, "voto do jurado 2");
    assertStatus(await vote(voters[2].sessionToken, rankJam.slug, gameB.slug), 200, "voto do jurado 3");

    // ── as três jams que não podem ser anunciadas ──
    openJam = (
      await createJam(organizer.user.id, organizer.sessionToken, {
        submissions_open_at: iso(-60),
        submissions_close_at: iso(60),
        voting_close_at: iso(120),
      })
    ).jam;

    cancelledJam = (
      await createJam(organizer.user.id, organizer.sessionToken, {
        submissions_open_at: iso(-60),
        submissions_close_at: iso(60),
        voting_close_at: iso(120),
      })
    ).jam;

    const cancelled = await fetch(`${origin}/api/v1/game-jams/${cancelledJam.slug}`, {
      method: "DELETE",
      headers: authHeaders(organizer.sessionToken),
    });
    assertStatus(cancelled, 200, "cancelar a jam de teste");

    // Jam que já terminou sem receber jogo: os prazos todos no passado passam na
    // validação (o que ela exige é ordem, não futuro), e a fase nasce `results`.
    emptyJam = (
      await createJam(organizer.user.id, organizer.sessionToken, {
        submissions_open_at: iso(-180),
        submissions_close_at: iso(-120),
        voting_close_at: iso(-5),
      })
    ).jam;

    // A votação da jam principal fecha em 2,5 s; o teste espera o relógio andar
    // em vez de mexer no prazo por fora da API.
    await wait(2800);
  });

  test("visita anônima não publica", async () => {
    const response = await postResults(null, rankJam.slug);
    expect(response.status).toBe(403);
  });

  test("quem não organiza o evento não publica", async () => {
    const response = await postResults(devB.sessionToken, rankJam.slug);

    expect(response.status).toBe(403);
    expect((await response.json()).message).toMatch(/apenas quem organiza o evento/i);
  });

  test("com a votação aberta o anúncio é 400", async () => {
    const response = await postResults(organizer.sessionToken, openJam.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/depois do fim da votação/i);
  });

  test("jam cancelada não tem resultado para anunciar", async () => {
    const response = await postResults(organizer.sessionToken, cancelledJam.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/cancelada não tem resultado/i);
  });

  test("jam sem jogo inscrito não vira post", async () => {
    const response = await postResults(organizer.sessionToken, emptyJam.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/não tem jogos inscritos/i);
  });

  test("o organizador publica o resultado e recebe o id do post", async () => {
    const response = await postResults(organizer.sessionToken, rankJam.slug);

    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.created).toBe(true);
    // `posts.id` é `serial`: o id do anúncio é número, não uuid.
    expect(body.post_id).toEqual(expect.any(Number));

    resultPostId = body.post_id;
  });

  test("o post sai no feed com o pódio, os totais e o link do ranking", async () => {
    const response = await fetch(`${origin}/api/v1/posts`, { headers: jsonHeaders(organizer.sessionToken) });
    expect(response.status).toBe(200);

    const posts = await response.json();
    const anuncio = posts.find((item) => item.id === resultPostId);

    expect(anuncio).toBeTruthy();
    expect(anuncio.event_id).toBe(rankEvent.id);
    expect(anuncio.content).toContain("Resultado da game jam");
    expect(anuncio.content).toContain("tema: Cor única.");
    expect(anuncio.content).toContain("🥇 1º — Jogo A do Resultado (2 votos)");
    expect(anuncio.content).toContain("🥈 2º — Jogo B do Resultado (1 voto)");
    expect(anuncio.content).toContain("2 jogos inscritos · 3 votos registrados.");
    expect(anuncio.content).toContain(`/game-jams/${rankJam.slug}`);
  });

  test("o post aparece entre os posts do evento", async () => {
    const response = await fetch(`${origin}/api/v1/events/${rankEvent.id}/posts`, {
      headers: jsonHeaders(organizer.sessionToken),
    });

    expect(response.status).toBe(200);

    const posts = await response.json();
    expect(posts.map((item) => item.id)).toContain(resultPostId);
  });

  test("a jam passa a apontar para o post publicado", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${rankJam.slug}`);
    const body = await response.json();

    expect(body.phase).toBe("results");
    expect(body.results_post_id).toBe(resultPostId);
  });

  test("publicar de novo devolve o mesmo post, sem duplicar no feed", async () => {
    const response = await postResults(organizer.sessionToken, rankJam.slug);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ post_id: resultPostId, created: false });

    const feed = await fetch(`${origin}/api/v1/posts`, { headers: jsonHeaders(organizer.sessionToken) });
    const posts = await feed.json();
    const anuncios = posts.filter((item) => item.content.includes(`/game-jams/${rankJam.slug}`));

    expect(anuncios).toHaveLength(1);
  });
});
