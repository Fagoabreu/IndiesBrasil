import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import event from "models/event";

/**
 * Uma game jam — leitura, edição e cancelamento.
 *
 * O que este arquivo fixa:
 *
 *  - a leitura é pública, mas **`can_manage` só vem para quem organiza** — e é
 *    ele que decide se o painel de configuração existe;
 *  - **jam de evento privado é 404** para quem não organiza (negar não é contar
 *    que existe);
 *  - **os prazos param de mudar quando as inscrições fecham**; tema e regras
 *    continuam editáveis;
 *  - cancelar **não apaga** e é idempotente; depois do resultado publicado é
 *    400, porque apagaria o ranking que a comunidade votou.
 */

const origin = webserver.origin;

function iso(offsetMinutes) {
  return new Date(Date.now() + offsetMinutes * 60 * 1000).toISOString();
}

const WINDOWS = {
  submissions: { submissions_open_at: iso(-60), submissions_close_at: iso(60), voting_close_at: iso(120) },
  voting: { submissions_open_at: iso(-120), submissions_close_at: iso(-60), voting_close_at: iso(60) },
  results: { submissions_open_at: iso(-180), submissions_close_at: iso(-120), voting_close_at: iso(-60) },
};

async function createJamFor(ownerId, token, { title, visibility = "public", windows = WINDOWS.submissions }) {
  const eventRow = await event.create(
    {
      title,
      event_type: "game_jam",
      visibility,
      status: "published",
      starts_at: iso(-1440),
      ends_at: iso(1440),
    },
    ownerId,
  );

  const response = await fetch(`${origin}/api/v1/game-jams`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(token) },
    body: JSON.stringify({ event_id: eventRow.id, theme: `Tema ${title}`, ...windows }),
  });

  expect(response.status).toBe(201);

  return { event: eventRow, jam: await response.json() };
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("GET /api/v1/game-jams/[slug]", () => {
  let organizer;
  let outsider;
  let jam;
  let privateJam;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "DonoDoEventoJam",
      email: "dono.evento.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456701,
    });

    outsider = await createActivatedUserWithSession({
      username: "VisitanteJam",
      email: "visitante.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456702,
    });

    ({ jam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Aberta" }));
    ({ jam: privateJam } = await createJamFor(organizer.user.id, organizer.sessionToken, {
      title: "Jam Fechada",
      visibility: "private",
    }));
  });

  test("visitante sem sessão lê a jam", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${jam.slug}`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.slug).toBe(jam.slug);
    expect(body.phase).toBe("submissions");
    expect(body.can_manage).toBe(false);
    expect(body.my_vote_entry_id).toBeNull();
    expect(body.entries).toEqual([]);
  });

  test("quem organiza vê can_manage", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${jam.slug}`, { headers: authHeaders(organizer.sessionToken) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.can_manage).toBe(true);
  });

  test("quem não organiza continua sem can_manage", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${jam.slug}`, { headers: authHeaders(outsider.sessionToken) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.can_manage).toBe(false);
  });

  test("jam de evento privado é 404 para quem não organiza", async () => {
    const anonymous = await fetch(`${origin}/api/v1/game-jams/${privateJam.slug}`);
    expect(anonymous.status).toBe(404);

    const other = await fetch(`${origin}/api/v1/game-jams/${privateJam.slug}`, { headers: authHeaders(outsider.sessionToken) });
    expect(other.status).toBe(404);
  });

  test("jam de evento privado é legível por quem organiza", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/${privateJam.slug}`, {
      headers: authHeaders(organizer.sessionToken),
    });

    expect(response.status).toBe(200);
    expect((await response.json()).can_manage).toBe(true);
  });

  test("slug inexistente é 404", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams/jam-que-nao-existe`);
    expect(response.status).toBe(404);
  });
});

describe("PATCH /api/v1/game-jams/[slug]", () => {
  let organizer;
  let outsider;
  let openJam;
  let votingJam;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "EditorDaJam",
      email: "editor.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456703,
    });

    outsider = await createActivatedUserWithSession({
      username: "CuriosoJam",
      email: "curioso.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456704,
    });

    ({ jam: openJam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Editável" }));
    ({ jam: votingJam } = await createJamFor(organizer.user.id, organizer.sessionToken, {
      title: "Jam Votando",
      windows: WINDOWS.voting,
    }));
  });

  function patch(token, slug, body) {
    return fetch(`${origin}/api/v1/game-jams/${slug}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...(token ? authHeaders(token) : {}) },
      body: JSON.stringify(body),
    });
  }

  test("visitante sem sessão recebe 403", async () => {
    const response = await patch(null, openJam.slug, { theme: "Outro tema" });
    expect(response.status).toBe(403);
  });

  test("quem não organiza recebe 403", async () => {
    const response = await patch(outsider.sessionToken, openJam.slug, { theme: "Outro tema" });
    expect(response.status).toBe(403);
  });

  test("o organizador muda tema e regras", async () => {
    const response = await patch(organizer.sessionToken, openJam.slug, {
      theme: "Só pixel art",
      rules: "Entrega até domingo",
    });

    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.theme).toBe("Só pixel art");
    expect(body.rules).toBe("Entrega até domingo");
  });

  test("os prazos mudam enquanto as inscrições estão abertas", async () => {
    const response = await patch(organizer.sessionToken, openJam.slug, {
      submissions_close_at: iso(90),
      voting_close_at: iso(150),
    });

    expect(response.status).toBe(200);
    expect((await response.json()).phase).toBe("submissions");
  });

  test("os prazos não mudam depois do fecho das inscrições", async () => {
    const response = await patch(organizer.sessionToken, votingJam.slug, {
      voting_close_at: iso(180),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/prazos não podem mais ser alterados/i);
  });

  test("tema e regras continuam editáveis na votação", async () => {
    const response = await patch(organizer.sessionToken, votingJam.slug, { rules: "Regra corrigida" });

    expect(response.status).toBe(200);
    expect((await response.json()).rules).toBe("Regra corrigida");
  });

  test("corpo vazio é 400", async () => {
    const response = await patch(organizer.sessionToken, openJam.slug, {});
    expect(response.status).toBe(400);
  });
});

describe("DELETE /api/v1/game-jams/[slug]", () => {
  let organizer;
  let outsider;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "CanceladorJam",
      email: "cancelador.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456705,
    });

    outsider = await createActivatedUserWithSession({
      username: "OutroJam",
      email: "outro.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456706,
    });
  });

  function cancel(token, slug) {
    return fetch(`${origin}/api/v1/game-jams/${slug}`, {
      method: "DELETE",
      headers: token ? authHeaders(token) : {},
    });
  }

  test("visitante sem sessão recebe 403", async () => {
    const { jam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Pouco Vista" });
    expect((await cancel(null, jam.slug)).status).toBe(403);
  });

  test("quem não organiza recebe 403", async () => {
    const { jam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Alheia" });
    expect((await cancel(outsider.sessionToken, jam.slug)).status).toBe(403);
  });

  test("o organizador cancela e a fase vira 'cancelled'", async () => {
    const { jam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Cancelada" });

    const response = await cancel(organizer.sessionToken, jam.slug);
    expect(response.status).toBe(200);
    expect((await response.json()).phase).toBe("cancelled");

    const reloaded = await fetch(`${origin}/api/v1/game-jams/${jam.slug}`);
    expect((await reloaded.json()).phase).toBe("cancelled");
  });

  test("cancelar de novo é idempotente", async () => {
    const { jam } = await createJamFor(organizer.user.id, organizer.sessionToken, { title: "Jam Cancelada Duas Vezes" });

    await cancel(organizer.sessionToken, jam.slug);
    const second = await cancel(organizer.sessionToken, jam.slug);

    expect(second.status).toBe(200);
    expect((await second.json()).phase).toBe("cancelled");
  });

  test("depois do resultado publicado, cancelar é 400", async () => {
    const { jam } = await createJamFor(organizer.user.id, organizer.sessionToken, {
      title: "Jam Encerrada",
      windows: WINDOWS.results,
    });

    const response = await cancel(organizer.sessionToken, jam.slug);

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/já terminou/i);
  });
});
