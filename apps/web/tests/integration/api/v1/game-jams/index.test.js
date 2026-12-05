import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import event from "models/event";

/**
 * Game jams — lista e abertura do sistema.
 *
 * O que este arquivo fixa:
 *
 *  - a lista é **pública** (o convite não pode exigir conta) e mostra só jam de
 *    evento publicado e público;
 *  - abrir uma jam exige **organizar o evento** — e o evento precisa ser do tipo
 *    `game_jam`, senão a agenda passaria a ter dois sistemas no mesmo cartão;
 *  - **uma jam por evento**, com 400 dizendo onde está a que já existe;
 *  - os prazos são **estritamente crescentes** (o banco também recusa, mas o
 *    erro tem de ser 400 com o campo, não 500 de constraint).
 */

const origin = webserver.origin;

function iso(offsetMinutes) {
  return new Date(Date.now() + offsetMinutes * 60 * 1000).toISOString();
}

/** Prazos que colocam a jam numa fase conhecida a partir de agora. */
const WINDOWS = {
  submissions: { submissions_open_at: iso(-60), submissions_close_at: iso(60), voting_close_at: iso(120) },
  scheduled: { submissions_open_at: iso(60), submissions_close_at: iso(120), voting_close_at: iso(180) },
};

function createJam(token, body) {
  return fetch(`${origin}/api/v1/game-jams`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(token) },
    body: JSON.stringify(body),
  });
}

function createJamEvent(fields = {}) {
  return event.create(
    {
      title: "Jam de Teste",
      event_type: "game_jam",
      visibility: "public",
      status: "published",
      starts_at: iso(-1440),
      ends_at: iso(1440),
      ...fields,
    },
    fields.created_by,
  );
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("GET /api/v1/game-jams", () => {
  let organizer;
  let publicEvent;
  let publicJam;
  let privateJam;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "OrganizadorJam",
      email: "organizador.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456701,
    });

    publicEvent = await createJamEvent({ title: "Jam Pública", created_by: organizer.user.id });
    const privateEvent = await createJamEvent({
      title: "Jam Privada",
      visibility: "private",
      created_by: organizer.user.id,
    });

    const created = await createJam(organizer.sessionToken, {
      event_id: publicEvent.id,
      theme: "Uma cor só",
      ...WINDOWS.submissions,
    });
    publicJam = await created.json();

    const hidden = await createJam(organizer.sessionToken, {
      event_id: privateEvent.id,
      theme: "Interna",
      ...WINDOWS.submissions,
    });
    privateJam = await hidden.json();
  });

  test("visitante sem sessão lê a lista", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams`);
    expect(response.status).toBe(200);

    const jams = await response.json();
    expect(Array.isArray(jams)).toBe(true);
    expect(jams.map((jam) => jam.slug)).toContain(publicJam.slug);
  });

  test("a lista traz a fase derivada e a contagem de inscrições", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams`);
    const jam = (await response.json()).find((item) => item.slug === publicJam.slug);

    expect(jam.phase).toBe("submissions");
    expect(jam.entries_count).toBe(0);
    expect(jam.event_title).toBe("Jam Pública");
  });

  test("jam de evento privado não aparece para o visitante", async () => {
    const response = await fetch(`${origin}/api/v1/game-jams`);
    const slugs = (await response.json()).map((jam) => jam.slug);

    expect(slugs).not.toContain(privateJam.slug);
  });
});

describe("POST /api/v1/game-jams", () => {
  let organizer;
  let outsider;

  beforeAll(async () => {
    organizer = await createActivatedUserWithSession({
      username: "DonoDaJam",
      email: "dono.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456703,
    });

    outsider = await createActivatedUserWithSession({
      username: "ForaDaJam",
      email: "fora.jam@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456704,
    });
  });

  test("visitante sem sessão recebe 403", async () => {
    const target = await createJamEvent({ created_by: organizer.user.id });

    const response = await fetch(`${origin}/api/v1/game-jams`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_id: target.id, theme: "x", ...WINDOWS.submissions }),
    });

    expect(response.status).toBe(403);
  });

  test("evento que não é game_jam é recusado com 400", async () => {
    const target = await createJamEvent({ title: "Encontro Geral", event_type: "general", created_by: organizer.user.id });

    const response = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "Tema qualquer",
      ...WINDOWS.submissions,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/tipo Game Jam/i);
  });

  test("evento inexistente é 404", async () => {
    const response = await createJam(organizer.sessionToken, {
      event_id: "00000000-0000-4000-8000-000000000000",
      theme: "Fantasma",
      ...WINDOWS.submissions,
    });

    expect(response.status).toBe(404);
  });

  test("id que não é UUID é 400, não 500 de banco", async () => {
    const response = await createJam(organizer.sessionToken, {
      event_id: "nao-e-uuid",
      theme: "Sem id",
      ...WINDOWS.submissions,
    });

    expect(response.status).toBe(400);
  });

  test("quem não organiza o evento recebe 403", async () => {
    const target = await createJamEvent({ title: "Jam de Outro", created_by: organizer.user.id });

    const response = await createJam(outsider.sessionToken, {
      event_id: target.id,
      theme: "Invasão",
      ...WINDOWS.submissions,
    });

    expect(response.status).toBe(403);
  });

  test("o organizador abre a jam e recebe o slug e a fase", async () => {
    const target = await createJamEvent({ title: "Jam Nova", created_by: organizer.user.id });

    const response = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "Tema Livre",
      description: "48 horas",
      rules: "Equipes de até 4 pessoas",
      ...WINDOWS.scheduled,
    });

    expect(response.status).toBe(201);

    const jam = await response.json();
    expect(jam.slug).toEqual(expect.any(String));
    expect(jam.phase).toBe("scheduled");
    expect(jam.theme).toBe("Tema Livre");
    expect(jam.rules).toBe("Equipes de até 4 pessoas");
    expect(jam.event_id).toBe(target.id);
  });

  test("abrir uma segunda jam no mesmo evento é 400 com o endereço da primeira", async () => {
    const target = await createJamEvent({ title: "Jam Repetida", created_by: organizer.user.id });

    const first = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "Primeira",
      ...WINDOWS.submissions,
    });
    const created = await first.json();

    const second = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "Segunda",
      ...WINDOWS.submissions,
    });

    expect(second.status).toBe(400);
    expect((await second.json()).action).toContain(`/game-jams/${created.slug}`);
  });

  test("prazos fora de ordem são 400 com o campo", async () => {
    const target = await createJamEvent({ title: "Jam de Prazos", created_by: organizer.user.id });

    const response = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "Prazo invertido",
      submissions_open_at: iso(120),
      submissions_close_at: iso(60),
      voting_close_at: iso(180),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/fim das inscrições precisa ser depois da abertura/i);
  });

  test("tema vazio é recusado", async () => {
    const target = await createJamEvent({ title: "Jam Sem Tema", created_by: organizer.user.id });

    const response = await createJam(organizer.sessionToken, {
      event_id: target.id,
      theme: "   ",
      ...WINDOWS.submissions,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toMatch(/tema/i);
  });
});
