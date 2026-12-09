import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import event from "models/event";

/**
 * Páginas de game jam no HTML servido.
 *
 * A jam é conteúdo de descoberta: o link tem de existir sem JavaScript, senão a
 * única forma de chegar nela é alguém compartilhar o endereço. É a mesma
 * regressão que os hubs já documentaram (`tests/integration/pages/hubs.test.js`),
 * agora numa rota nova — e a página do **evento** precisa apontar para a jam,
 * porque é por ali que a comunidade encontra as inscrições.
 */

const origin = webserver.origin;

function iso(offsetMinutes) {
  return new Date(Date.now() + offsetMinutes * 60 * 1000).toISOString();
}

async function fetchHtml(path) {
  const response = await fetch(`${origin}${path}`);
  return { response, html: await response.text() };
}

describe("Páginas de game jam", () => {
  let jam;
  let eventRow;

  beforeAll(async () => {
    await orchestrator.waitForAllServices();
    await orchestrator.clearDatabase();
    await orchestrator.runPendingMigrations();
    await orchestrator.deleteAllEmails();

    const organizer = await createActivatedUserWithSession({
      username: "OrganizadorDaPagina",
      email: "organizador.pagina@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 77123456701,
    });

    eventRow = await event.create(
      {
        title: "Jam da Página",
        event_type: "game_jam",
        visibility: "public",
        status: "published",
        starts_at: iso(-1440),
        ends_at: iso(1440),
      },
      organizer.user.id,
    );

    const response = await fetch(`${origin}/api/v1/game-jams`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(organizer.sessionToken) },
      body: JSON.stringify({
        event_id: eventRow.id,
        theme: "Uma cor só, 48 horas",
        rules: "Equipes de até quatro pessoas.",
        submissions_open_at: iso(-60),
        submissions_close_at: iso(60),
        voting_close_at: iso(120),
      }),
    });

    if (response.status !== 201) {
      throw new Error(`Falha ao abrir a jam de teste: HTTP ${response.status}`);
    }

    jam = await response.json();
  });

  test("a listagem sai do servidor com link para a jam", async () => {
    const { response, html } = await fetchHtml("/game-jams");

    expect(response.status).toBe(200);
    expect(html).toContain(`href="/game-jams/${jam.slug}"`);
    expect(html).toContain("Jam da Página");
  });

  test("a home e o menu levam à listagem", async () => {
    // A jam existia, mas só era alcançável por URL digitada: nenhum link do
    // site apontava para `/game-jams`. Rota que responde 200 e não está ligada
    // a nada é o mesmo fracasso silencioso dos hubs — a página funciona e
    // ninguém chega nela.
    //
    // A home usa `noLayout` e não tem menu lateral, então o que se verifica ali
    // é só o atalho da home; o item do menu é verificado numa página com layout.
    const home = await fetchHtml("/");

    expect(home.response.status).toBe(200);
    expect(home.html).toContain(`href="/game-jams"`);
    expect(home.html).toContain("Ver as game jams");

    const catalog = await fetchHtml("/jogos");

    expect(catalog.response.status).toBe(200);
    expect(catalog.html).toContain(`href="/game-jams"`);
  });

  test("a página da jam traz tema, prazos e regras no HTML", async () => {
    const { response, html } = await fetchHtml(`/game-jams/${jam.slug}`);

    expect(response.status).toBe(200);
    expect(html).toContain("Uma cor só, 48 horas");
    expect(html).toContain("Equipes de até quatro pessoas.");
    expect(html).toContain("Inscrições até");
  });

  test("a página do evento aponta para a jam dele", async () => {
    const { response, html } = await fetchHtml(`/agenda/${eventRow.id}`);

    expect(response.status).toBe(200);
    expect(html).toContain(`href="/game-jams/${jam.slug}"`);
  });

  test("jam inexistente responde 404", async () => {
    const { response } = await fetchHtml("/game-jams/jam-que-nao-existe");

    expect(response.status).toBe(404);
  });
});
