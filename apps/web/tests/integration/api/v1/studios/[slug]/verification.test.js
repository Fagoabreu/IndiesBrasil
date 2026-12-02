import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, createEligibleStudio, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";

/**
 * Pedido do selo "CNPJ conferido" — lado do estúdio.
 *
 * O que este arquivo fixa:
 *
 *  - **só quem administra o estúdio pede** (dono ou admin), como contatos e
 *    serviços; visitante recebe 403 antes do handler;
 *  - **o critério é a elegibilidade de loja que já existia** (CNPJ válido,
 *    endereço completo, contato) — estúdio sem CNPJ recebe 400 dizendo o que
 *    falta, não um "não elegível" mudo;
 *  - **o pedido é idempotente**: clicar duas vezes não cria segundo pedido nem
 *    reinicia a fila;
 *  - **o público não vê o pedido**, só o selo derivado (`cnpj_verified`).
 */

const origin = webserver.origin;

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("Selo CNPJ conferido — pedido do estúdio", () => {
  let ownerToken;
  let outsiderToken;
  let noCnpjToken;
  let studio;
  let studioWithoutCnpj;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoDoSelo",
      email: "dono.selo@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 73123456701,
    });
    ownerToken = ownerCtx.sessionToken;

    const outsiderCtx = await createActivatedUserWithSession({
      username: "ForaDoSelo",
      email: "fora.selo@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 73123456702,
    });
    outsiderToken = outsiderCtx.sessionToken;

    const noCnpjCtx = await createActivatedUserWithSession({
      username: "DonoSemCnpj",
      email: "dono.sem.cnpj@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 73123456703,
    });
    noCnpjToken = noCnpjCtx.sessionToken;

    studio = await createEligibleStudio(ownerCtx.user, { name: "Estúdio do Selo" });
    studioWithoutCnpj = await organization.create(noCnpjCtx.user, { name: "Estúdio Sem CNPJ" });
  });

  function requestSeal(token, slug = studio.slug) {
    return fetch(`${origin}/api/v1/studios/${slug}/verification`, {
      method: "POST",
      headers: authHeaders(token),
    });
  }

  test("Visitante não pede o selo", async () => {
    const response = await fetch(`${origin}/api/v1/studios/${studio.slug}/verification`, { method: "POST" });

    // 403, não 401: quem barra é `canRequest`, antes do handler.
    expect(response.status).toBe(403);
  });

  test("Quem não é do estúdio não pede nem lê", async () => {
    const post = await requestSeal(outsiderToken);
    expect(post.status).toBe(403);

    const get = await fetch(`${origin}/api/v1/studios/${studio.slug}/verification`, {
      headers: authHeaders(outsiderToken),
    });
    expect(get.status).toBe(403);
  });

  test("Estúdio sem CNPJ é recusado dizendo o que falta", async () => {
    const response = await requestSeal(noCnpjToken, studioWithoutCnpj.slug);

    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body.message).toContain("CNPJ");
  });

  test("O responsável pede e o pedido nasce pendente", async () => {
    const response = await requestSeal(ownerToken);

    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.cnpj.status).toBe("pending");
    expect(body.cnpj.kind).toBe("cnpj");
    // A prova é o CNPJ sem máscara: é essa forma que a leitura ativa compara
    // com `organizations.cnpj` para decidir se o selo continua valendo.
    expect(body.cnpj.evidence).toBe("11222333000181");
    expect(body.cnpj.is_active).toBe(false);
  });

  test("Pedido repetido é idempotente", async () => {
    const first = await requestSeal(ownerToken);
    const second = await requestSeal(ownerToken);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const firstBody = await first.json();
    const secondBody = await second.json();
    expect(secondBody.cnpj.id).toBe(firstBody.cnpj.id);
  });

  test("O responsável lê o estado do próprio pedido", async () => {
    const response = await fetch(`${origin}/api/v1/studios/${studio.slug}/verification`, {
      headers: authHeaders(ownerToken),
    });

    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.cnpj.status).toBe("pending");
    expect(body.cnpj).toHaveProperty("requested_at");
  });

  test("O público não vê o pedido, só o selo derivado", async () => {
    const response = await fetch(`${origin}/api/v1/studios/${studio.slug}`);
    expect(response.status).toBe(200);

    const body = await response.json();
    // Pendente não é selo: a ficha pública não promete nada antes da decisão.
    expect(body.cnpj_verified).toBe(false);
    expect(body).not.toHaveProperty("verification");
  });
});
