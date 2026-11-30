const { default: orchestrator } = require("tests/orchestrator");
import webserver from "infra/webserver";
import database from "infra/database";
import { createPrivilegedUser } from "tests/helpers/testUtils";
import { listDevices, loginDesktop, loginDesktopAs, readSession, refreshSession, revokeAllDevices, revokeDevice } from "tests/helpers/desktopAuth";

/**
 * `GET`/`DELETE /api/v1/desktop/devices` — "onde esta conta está logada".
 *
 * O que estes testes protegem: até esta fase o dispositivo era gravado e nunca
 * lido. Sem a leitura, uma credencial copiada do cofre do sistema ficava válida
 * por oito horas sem que houvesse onde encerrá-la — e sem o `DELETE`, "sair" só
 * funcionava na máquina que estava na mão da pessoa.
 *
 * A rota é autenticada por **cookie web**, de propósito: quem encerra um
 * dispositivo não pode depender da credencial que está encerrando.
 */
const PC_A = { name: "PC da produção", platform: "windows" };
const PC_B = { name: "Notebook", platform: "linux" };

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
});

describe("GET /api/v1/desktop/devices", () => {
  test("sem sessão web responde 403", async () => {
    const response = await listDevices();

    expect(response.status).toBe(403);
  });

  test("conta que nunca entrou no aplicativo recebe lista vazia", async () => {
    const { sessionToken } = await createPrivilegedUser([]);

    const response = await listDevices(sessionToken);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  test("lista o dispositivo do login, com estado e sem segredo nenhum", async () => {
    const login = await loginDesktop({ email: "devices.lista@gmail.com", device: PC_A });

    const response = await listDevices(login.browserSessionToken);
    const devices = await response.json();

    expect(response.status).toBe(200);
    expect(devices).toHaveLength(1);
    // As chaves são o contrato: nada de token, sessão ou hash vazando para a tela.
    expect(Object.keys(devices[0]).sort()).toEqual(["active", "created_at", "expires_at", "id", "last_seen_at", "name", "platform", "revoked_at"]);
    expect(devices[0]).toMatchObject({ name: "PC da produção", platform: "windows", active: true, revoked_at: null });
    expect(devices[0].expires_at).not.toBeNull();
  });

  test("não mostra o dispositivo de outra conta", async () => {
    const dono = await loginDesktop({ email: "devices.dono@gmail.com", device: PC_A });
    await loginDesktop({ email: "devices.intruso@gmail.com", device: PC_B });

    const devices = await (await listDevices(dono.browserSessionToken)).json();

    expect(devices).toHaveLength(1);
    expect(devices[0].name).toBe("PC da produção");
  });
});

describe("DELETE /api/v1/desktop/devices/:id", () => {
  test("encerra o dispositivo: token de acesso e renovação morrem junto", async () => {
    const login = await loginDesktop({ email: "devices.encerra@gmail.com", device: PC_A });
    const [device] = await (await listDevices(login.browserSessionToken)).json();

    const response = await revokeDevice(login.browserSessionToken, device.id);

    expect(response.status).toBe(204);
    // O token de acesso para de valer...
    expect((await readSession(login.access_token)).status).toBe(401);
    // ...e a renovação também, senão bastava abrir o aplicativo de novo para
    // ressuscitar a sessão que a pessoa acabou de encerrar.
    expect((await refreshSession({ refresh_token: login.refresh_token })).status).toBe(401);
  });

  test("a sessão da web que encerrou continua válida", async () => {
    const login = await loginDesktop({ email: "devices.web.viva@gmail.com", device: PC_A });
    const [device] = await (await listDevices(login.browserSessionToken)).json();

    await revokeDevice(login.browserSessionToken, device.id);

    const webResponse = await fetch(`${webserver.origin}/api/v1/user`, {
      headers: { cookie: `session_id=${login.browserSessionToken}` },
    });
    expect(webResponse.status).toBe(200);
  });

  test("encerrar um dispositivo não derruba o outro da mesma conta", async () => {
    const primeiro = await loginDesktop({ email: "devices.dois@gmail.com", device: PC_A });
    const segundo = await loginDesktopAs(primeiro.browserSessionToken, { device: PC_B });
    const devices = await (await listDevices(primeiro.browserSessionToken)).json();
    const pcA = devices.find((device) => device.name === PC_A.name);

    expect((await revokeDevice(primeiro.browserSessionToken, pcA.id)).status).toBe(204);

    expect((await readSession(primeiro.access_token)).status).toBe(401);
    expect((await readSession(segundo.access_token)).status).toBe(200);
  });

  test("id de outra conta responde 404 e não encerra nada", async () => {
    const dono = await loginDesktop({ email: "devices.dono2@gmail.com", device: PC_A });
    const intruso = await loginDesktop({ email: "devices.intruso2@gmail.com", device: PC_A });
    const [deviceDoDono] = await (await listDevices(dono.browserSessionToken)).json();

    const response = await revokeDevice(intruso.browserSessionToken, deviceDoDono.id);

    expect(response.status).toBe(404);
    expect((await readSession(dono.access_token)).status).toBe(200);
  });

  test("id fora do formato do uuid responde 404, não 500", async () => {
    const login = await loginDesktop({ email: "devices.uuid@gmail.com", device: PC_A });

    const response = await revokeDevice(login.browserSessionToken, "nao-e-um-uuid");

    expect(response.status).toBe(404);
    expect((await response.json()).name).toBe("NotFoundError");
  });

  test("repetir o encerramento responde 204 e preserva a data da revogação", async () => {
    const login = await loginDesktop({ email: "devices.idempotente@gmail.com", device: PC_A });
    const [device] = await (await listDevices(login.browserSessionToken)).json();

    await revokeDevice(login.browserSessionToken, device.id);
    const [revogado] = await (await listDevices(login.browserSessionToken)).json();
    const second = await revokeDevice(login.browserSessionToken, device.id);
    const [depois] = await (await listDevices(login.browserSessionToken)).json();

    expect(second.status).toBe(204);
    // `COALESCE` no model: encerrar de novo não reescreve *quando* aquilo acabou.
    expect(depois.revoked_at).toBe(revogado.revoked_at);
    expect(depois.active).toBe(false);
  });
});

describe("DELETE /api/v1/desktop/devices", () => {
  test("encerra todos os dispositivos e diz quantos estavam ativos", async () => {
    const primeiro = await loginDesktop({ email: "devices.todos@gmail.com", device: PC_A });
    const segundo = await loginDesktopAs(primeiro.browserSessionToken, { device: PC_B });

    const response = await revokeAllDevices(primeiro.browserSessionToken);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: 2 });
    expect((await readSession(primeiro.access_token)).status).toBe(401);
    expect((await readSession(segundo.access_token)).status).toBe(401);
    expect((await refreshSession({ refresh_token: segundo.refresh_token })).status).toBe(401);
  });

  test("sem dispositivo ativo responde 0 em vez de erro", async () => {
    // Repetir a ação é o que uma pessoa faz quando a tela não muda; responder
    // erro aqui faria parecer que o clique anterior não funcionou.
    const login = await loginDesktop({ email: "devices.todos.vazio@gmail.com", device: PC_A });
    await revokeAllDevices(login.browserSessionToken);

    const response = await revokeAllDevices(login.browserSessionToken);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: 0 });
  });

  test("não encerra dispositivo de outra conta", async () => {
    const dono = await loginDesktop({ email: "devices.todos.dono@gmail.com", device: PC_A });
    const vizinho = await loginDesktop({ email: "devices.todos.vizinho@gmail.com", device: PC_A });

    await revokeAllDevices(vizinho.browserSessionToken);

    expect((await readSession(dono.access_token)).status).toBe(200);
  });
});

describe("last_seen_at", () => {
  async function ageDevice(userId, interval) {
    await database.query({
      text: `update desktop_devices set last_seen_at = now() - interval '${interval}' where user_id = $1`,
      values: [userId],
    });
  }

  async function lastSeenAt(userId) {
    const { rows } = await database.query({
      text: "select last_seen_at from desktop_devices where user_id = $1 order by last_seen_at desc",
      values: [userId],
    });
    return new Date(rows[0].last_seen_at).getTime();
  }

  test("a leitura da sessão marca o dispositivo como visto agora", async () => {
    const login = await loginDesktop({ email: "devices.visto@gmail.com", device: PC_A });
    await ageDevice(login.user.id, "1 hour");

    expect((await readSession(login.access_token)).status).toBe(200);

    expect(Date.now() - (await lastSeenAt(login.user.id))).toBeLessThan(60 * 1000);
  });

  test("não reescreve de novo dentro da janela de cinco minutos", async () => {
    // O aplicativo confirma a sessão a cada minuto; gravar todas as confirmações
    // seria um `UPDATE` por minuto por cliente aberto.
    const login = await loginDesktop({ email: "devices.janela@gmail.com", device: PC_A });
    await ageDevice(login.user.id, "1 minute");

    await readSession(login.access_token);

    expect(Date.now() - (await lastSeenAt(login.user.id))).toBeGreaterThan(30 * 1000);
  });

  test("um token que não é do aplicativo não mexe em dispositivo nenhum", async () => {
    const login = await loginDesktop({ email: "devices.token.web@gmail.com", device: PC_A });
    await ageDevice(login.user.id, "1 hour");

    await listDevices(login.browserSessionToken);

    expect(Date.now() - (await lastSeenAt(login.user.id))).toBeGreaterThan(30 * 60 * 1000);
  });
});

describe("Login repetido na mesma máquina", () => {
  test("reaproveita o dispositivo em vez de criar mais uma linha", async () => {
    // Sem isso, a lista vira lixo em uma semana: o cofre guarda **um** par por
    // máquina, então todo login novo deixa a sessão anterior órfã e visível para
    // sempre.
    const primeiro = await loginDesktop({ email: "devices.repetido@gmail.com", device: PC_A });
    await loginDesktopAs(primeiro.browserSessionToken, { device: PC_A });

    const devices = await (await listDevices(primeiro.browserSessionToken)).json();

    expect(devices).toHaveLength(1);
    expect(devices[0].active).toBe(true);
  });

  test("a credencial antiga deixa de valer no login novo", async () => {
    const primeiro = await loginDesktop({ email: "devices.repetido.credencial@gmail.com", device: PC_A });
    const segundo = await loginDesktopAs(primeiro.browserSessionToken, { device: PC_A });

    expect((await readSession(primeiro.access_token)).status).toBe(401);
    expect((await refreshSession({ refresh_token: primeiro.refresh_token })).status).toBe(401);
    expect((await readSession(segundo.access_token)).status).toBe(200);
  });

  test("plataformas diferentes são dispositivos diferentes", async () => {
    const primeiro = await loginDesktop({ email: "devices.plataformas@gmail.com", device: { name: "mesmo nome", platform: "windows" } });
    await loginDesktopAs(primeiro.browserSessionToken, { device: { name: "mesmo nome", platform: "linux" } });

    const devices = await (await listDevices(primeiro.browserSessionToken)).json();

    expect(devices).toHaveLength(2);
  });
});
