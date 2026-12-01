const { default: orchestrator } = require("tests/orchestrator");
import { createPrivilegedUser } from "tests/helpers/testUtils";
import { loginDesktop, readLibrary } from "tests/helpers/desktopAuth";
import course from "models/course";
import game from "models/game";
import organization from "models/organization";
import user from "models/user";

/**
 * `GET /api/v1/desktop/library` — jogos seguidos e cursos inscritos.
 *
 * O aplicativo já tinha catálogo, mas catálogo é "o que existe" e não "o que é
 * meu": quem abria a janela logado via a mesma lista de todo mundo. Esta rota é
 * a primeira leitura autenticada do aplicativo que não é a própria sessão.
 *
 * Autentica por `Authorization: Bearer` e não por cookie: a sessão do aplicativo
 * vive 8 horas fora do navegador, e aceitar cookie aqui faria a credencial do
 * navegador valer no aplicativo (e vice-versa).
 */
beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

describe("GET /api/v1/desktop/library", () => {
  let seguradora;
  let followedGame;
  let ignoredGame;
  let enrolledCourse;
  let ignoredCourse;
  let courseOwnerUsername;

  beforeAll(async () => {
    const studioOwner = await createPrivilegedUser([], { email: "library.estudio@gmail.com" });
    const studio = await organization.create(studioOwner.user, { name: "Estúdio Biblioteca" });
    followedGame = await game.create(studio.id, studioOwner.user.id, { name: "Jogo Acompanhado" });
    ignoredGame = await game.create(studio.id, studioOwner.user.id, { name: "Jogo Ignorado" });

    const courseOwner = await createPrivilegedUser([], { email: "library.cursos@gmail.com" });
    courseOwnerUsername = courseOwner.user.username;
    enrolledCourse = await course.create(courseOwner.user.id, {
      title: "Curso Matriculado",
      description: "Curso para teste da biblioteca",
    });
    ignoredCourse = await course.create(courseOwner.user.id, {
      title: "Curso Ignorado",
      description: "Curso que ninguém se inscreveu",
    });

    seguradora = await loginDesktop({
      email: "library.seguidora@gmail.com",
      device: { name: "PC da biblioteca", platform: "windows" },
    });
    await game.followGame(followedGame.id, seguradora.user.id);
    await course.enrollUser(enrolledCourse.slug, seguradora.user.id);
  });

  test("sem credencial responde 401", async () => {
    const response = await readLibrary();

    expect(response.status).toBe(401);
  });

  test("token de sessão da web não abre a biblioteca do aplicativo", async () => {
    // Mesma tabela, `client` diferente. Sem essa separação, um cookie vazado (ou
    // um token de navegador roubado) autenticaria o aplicativo.
    const { sessionToken } = await createPrivilegedUser([]);

    const response = await readLibrary(sessionToken);

    expect(response.status).toBe(401);
  });

  test("conta sem nada escolhido recebe as duas listas vazias", async () => {
    const vazia = await loginDesktop({
      email: "library.vazia@gmail.com",
      device: { name: "PC vazio", platform: "windows" },
    });

    const response = await readLibrary(vazia.access_token);
    const body = await response.json();

    expect(response.status).toBe(200);
    // As chaves são o contrato que o aplicativo lê. Renomear uma delas sem mudar
    // o Rust deixa a tela "vazia" sem erro nenhum.
    expect(Object.keys(body).sort()).toEqual(["courses", "games"]);
    expect(body).toEqual({ games: [], courses: [] });
  });

  test("lista só o jogo que a pessoa segue", async () => {
    const body = await (await readLibrary(seguradora.access_token)).json();

    expect(body.games).toHaveLength(1);
    expect(body.games[0]).toMatchObject({
      slug: followedGame.slug,
      name: "Jogo Acompanhado",
      studio_name: "Estúdio Biblioteca",
    });
    expect(body.games.map((item) => item.slug)).not.toContain(ignoredGame.slug);
  });

  test("lista só o curso em que a pessoa se inscreveu", async () => {
    const body = await (await readLibrary(seguradora.access_token)).json();

    expect(body.courses).toHaveLength(1);
    expect(body.courses[0]).toMatchObject({
      slug: enrolledCourse.slug,
      title: "Curso Matriculado",
      owner_username: courseOwnerUsername,
    });
    expect(body.courses.map((item) => item.slug)).not.toContain(ignoredCourse.slug);
  });

  test("não mostra a biblioteca de outra conta", async () => {
    const outra = await loginDesktop({
      email: "library.outra@gmail.com",
      device: { name: "PC de outra", platform: "linux" },
    });

    const body = await (await readLibrary(outra.access_token)).json();

    expect(body).toEqual({ games: [], courses: [] });
  });

  test("sem a permissão de seguir jogos, só a lista de jogos cai", async () => {
    // A lista é filtrada por permissão em vez de a rota exigir as duas: quem
    // perde uma feature não pode perder a outra junto, sem explicação na tela.
    const semJogos = await loginDesktop({
      email: "library.sem.jogos@gmail.com",
      device: { name: "PC sem jogos", platform: "windows" },
    });
    await game.followGame(followedGame.id, semJogos.user.id);
    await course.enrollUser(enrolledCourse.slug, semJogos.user.id);

    const features = semJogos.user.features.filter((feature) => feature !== "read:game:follow");
    await user.setFeatures(semJogos.user.id, features);

    const response = await readLibrary(semJogos.access_token);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.games).toEqual([]);
    expect(body.courses).toHaveLength(1);
  });

  test("sem nenhuma das duas permissões responde 403", async () => {
    // `read:session` sozinho não abre a biblioteca: ele prova que a sessão existe,
    // não que a pessoa pode ler os dados que estão atrás dela.
    const semBiblioteca = await loginDesktop({
      email: "library.sem.permissao@gmail.com",
      device: { name: "PC sem permissão", platform: "windows" },
    });
    await user.setFeatures(semBiblioteca.user.id, ["read:session"]);

    const response = await readLibrary(semBiblioteca.access_token);

    expect(response.status).toBe(403);
  });
});
