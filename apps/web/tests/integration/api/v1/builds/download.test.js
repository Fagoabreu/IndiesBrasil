import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import database from "infra/database";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, createEligibleStudio } from "tests/helpers/storeTestUtils";
import { BUILD_BYTES, createOwnedGame, postBuild, publishReadyBuild, requestDownload } from "tests/helpers/buildTestUtils";
import gameEntitlement from "models/gameEntitlement";
import store from "models/store";

/**
 * Download de arquivo de jogo (`GET /api/v1/builds/[id]/download`).
 *
 * A rota responde **302 para a URL assinada**, e é aqui que a licença é
 * decidida: `open` desce para visitante; `entitled` exige sessão e linha em
 * `game_entitlements`. O teste percorre o redirect de verdade — não confere só
 * o `Location` — porque o que interessa é o byte que sai do storage.
 *
 * Também cobre a origem automática da licença: pedido marcado como pago na
 * loja, com produto apontando para o jogo (`store_products.game_id`), libera o
 * download do comprador sem ninguém conceder à mão.
 */

const origin = webserver.origin;

/** Segue o 302 e devolve o corpo do arquivo como texto. */
async function downloadBytes(buildId, token) {
  const redirect = await requestDownload(buildId, token);

  if (redirect.status !== 302) return redirect;

  const location = redirect.headers.get("location");
  const url = location.startsWith("http") ? location : `${origin}${location}`;

  return fetch(url);
}

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("Download de arquivo aberto", () => {
  let owner;
  let ownerGame;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoDownload",
      email: "dono.download@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456801,
    });

    ownerGame = await createOwnedGame(owner.user.id, "Jogo De Download");
  });

  test("Visitante baixa arquivo `open` e o conteúdo é o enviado", async () => {
    const build = await publishReadyBuild(ownerGame.slug, owner.sessionToken, { access: "open" });

    const file = await downloadBytes(build.id, null);

    expect(file.status).toBe(200);
    expect(await file.text()).toBe(BUILD_BYTES.toString());
  });

  test("Conta o download na listagem do jogo", async () => {
    const build = await publishReadyBuild(ownerGame.slug, owner.sessionToken, {
      platform: "linux",
      file_name: "Contador.zip",
    });

    await downloadBytes(build.id, null);
    await downloadBytes(build.id, null);

    const listed = await fetch(`${origin}/api/v1/games/${ownerGame.slug}/builds`);
    const { builds } = await listed.json();
    const counted = builds.find((item) => item.id === build.id);

    expect(counted.downloads_count).toBe(2);
  });

  test("Arquivo pendente responde 404 em vez de link para objeto inexistente", async () => {
    const created = await postBuild(ownerGame.slug, owner.sessionToken, {
      platform: "macos",
      file_name: "Pendente.zip",
      size_bytes: 10,
    });

    const { build } = await created.json();
    const response = await requestDownload(build.id, null);

    expect(response.status).toBe(404);
  });

  test("Id inexistente responde 404", async () => {
    const response = await requestDownload("00000000-0000-0000-0000-000000000000", null);

    expect(response.status).toBe(404);
  });
});

describe("Download de arquivo restrito", () => {
  let owner;
  let buyer;
  let stranger;
  let ownerGame;
  let lockedBuild;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoRestrito",
      email: "dono.restrito@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456802,
    });

    buyer = await createActivatedUserWithSession({
      username: "CompradorRestrito",
      email: "comprador.restrito@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456803,
    });

    stranger = await createActivatedUserWithSession({
      username: "EstranhoRestrito",
      email: "estranho.restrito@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456804,
    });

    ownerGame = await createOwnedGame(owner.user.id, "Jogo Restrito");

    lockedBuild = await publishReadyBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Restrito.zip",
      access: "entitled",
    });
  });

  test("Visitante recebe 401 — precisa de sessão para saber se comprou", async () => {
    const response = await requestDownload(lockedBuild.id, null);

    expect(response.status).toBe(401);
    expect((await response.json()).name).toBe("UnauthorizedError");
  });

  test("Quem não comprou recebe 403", async () => {
    const response = await requestDownload(lockedBuild.id, stranger.sessionToken);

    expect(response.status).toBe(403);
  });

  test("Quem publicou baixa o próprio arquivo sem licença", async () => {
    const file = await downloadBytes(lockedBuild.id, owner.sessionToken);

    expect(file.status).toBe(200);
    expect(await file.text()).toBe(BUILD_BYTES.toString());
  });

  test("Licença vale até ser revogada", async () => {
    await gameEntitlement.grant({ gameId: ownerGame.id, userId: buyer.user.id, source: "manual" });

    const granted = await downloadBytes(lockedBuild.id, buyer.sessionToken);
    expect(granted.status).toBe(200);

    expect(await gameEntitlement.revoke(ownerGame.id, buyer.user.id)).toBe(true);

    const revoked = await requestDownload(lockedBuild.id, buyer.sessionToken);
    expect(revoked.status).toBe(403);
  });
});

describe("Licença concedida por pedido pago", () => {
  let owner;
  let buyer;
  let ownerGame;
  let studio;
  let paidBuild;

  beforeAll(async () => {
    owner = await createActivatedUserWithSession({
      username: "DonoLojaBuild",
      email: "dono.loja.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456805,
    });

    buyer = await createActivatedUserWithSession({
      username: "CompradorLojaBuild",
      email: "comprador.loja.build@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 78123456806,
    });

    studio = await createEligibleStudio(owner.user, { name: "Estúdio Com Build" });
    ownerGame = await createOwnedGame(owner.user.id, "Jogo Vendido Com Build");

    paidBuild = await publishReadyBuild(ownerGame.slug, owner.sessionToken, {
      platform: "windows",
      file_name: "Vendido.zip",
      access: "entitled",
    });
  });

  async function createProduct({ gameId }) {
    const result = await database.query({
      text: `
        INSERT INTO store_products (organization_id, slug, name, type, price, game_id)
        VALUES ($1, $2, $3, 'digital', 30.00, $4)
        RETURNING id
      `,
      values: [studio.id, `jogo-${gameId ? "com-build" : "fisico"}-${Date.now()}`, "Jogo em Digital", gameId],
    });

    return result.rows[0];
  }

  async function createAcceptedOrder(productId) {
    const result = await database.query({
      text: `
        INSERT INTO store_orders (product_id, organization_id, buyer_id, status, quantity, price_snapshot, total)
        VALUES ($1, $2, $3, 'accepted', 1, 30.00, 30.00)
        RETURNING id
      `,
      values: [productId, studio.id, buyer.user.id],
    });

    return result.rows[0];
  }

  test("Pedido pago libera o download do comprador", async () => {
    const product = await createProduct({ gameId: ownerGame.id });
    const order = await createAcceptedOrder(product.id);

    expect(await gameEntitlement.hasAccess(ownerGame.id, buyer.user.id)).toBe(false);

    await store.updateOrder(order.id, owner.user.id, { status: "paid" });

    expect(await gameEntitlement.hasAccess(ownerGame.id, buyer.user.id)).toBe(true);

    const file = await downloadBytes(paidBuild.id, buyer.sessionToken);

    expect(file.status).toBe(200);
    expect(await file.text()).toBe(BUILD_BYTES.toString());
  });

  test("Produto sem jogo vinculado não concede licença nenhuma", async () => {
    const product = await createProduct({ gameId: null });
    const order = await createAcceptedOrder(product.id);

    const paid = await store.updateOrder(order.id, owner.user.id, { status: "paid" });

    expect(paid.status).toBe("paid");
    expect(await gameEntitlement.hasAccess(ownerGame.id, buyer.user.id)).toBe(true);
    // A licença do teste anterior continua valendo; o que este caso prova é que
    // a licença **não** veio deste produto: a linha gravada aponta para o
    // pedido anterior, não para o pedido do produto físico.
    const entitlements = await database.query({
      text: `SELECT store_order_id FROM game_entitlements WHERE game_id = $1 AND user_id = $2`,
      values: [ownerGame.id, buyer.user.id],
    });

    expect(entitlements.rowCount).toBe(1);
    expect(entitlements.rows[0].store_order_id).not.toBe(order.id);
  });
});
