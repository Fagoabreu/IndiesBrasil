import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, createEligibleStudio, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";

/**
 * Fila de conferência do selo "CNPJ conferido" — lado da administração.
 *
 * O que este arquivo fixa:
 *
 *  - **só o admin lê e decide** a fila (`read:admin`);
 *  - **motivo é obrigatório** nos dois sentidos — aprovar sem nota deixaria a
 *    decisão irrevisável;
 *  - **o selo é derivado da tabela**: aprovado, `cnpj_verified` passa a ser
 *    `true` na ficha e na listagem públicas; revogado, volta a `false`;
 *  - **trocar o CNPJ invalida o selo sozinho** — e aprovar um pedido cujo CNPJ
 *    já mudou é recusado, porque o admin estaria conferindo outro número;
 *  - a linha **não** é recriada a cada decisão: `?status=rejected` mostra o
 *    histórico em vez de uma fila que esquece o que aconteceu.
 */

const origin = webserver.origin;

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

describe("Fila de verificações", () => {
  let adminToken;
  let outsiderToken;
  let ownerASealToken;
  let ownerBSealToken;
  let studioA;
  let studioB;

  beforeAll(async () => {
    const adminCtx = await createActivatedUserWithSession({
      username: "AdminSelos",
      email: "admin.selos@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456701,
    });
    adminToken = adminCtx.sessionToken;
    await orchestrator.addFeaturesToUser(adminCtx.user, ["read:admin"]);

    const outsiderCtx = await createActivatedUserWithSession({
      username: "ForaDosSelos",
      email: "fora.dos.selos@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456702,
    });
    outsiderToken = outsiderCtx.sessionToken;

    const ownerACtx = await createActivatedUserWithSession({
      username: "DonoEstudioA",
      email: "dono.estudio.a@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456703,
    });
    const ownerBCtx = await createActivatedUserWithSession({
      username: "DonoEstudioB",
      email: "dono.estudio.b@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 74123456704,
    });

    studioA = await createEligibleStudio(ownerACtx.user, { name: "Estúdio Aprovado" });
    studioB = await createEligibleStudio(ownerBCtx.user, { name: "Estúdio Mudou CNPJ" });

    ownerASealToken = ownerACtx.sessionToken;
    ownerBSealToken = ownerBCtx.sessionToken;
  });

  function requestSeal(token, slug) {
    return fetch(`${origin}/api/v1/studios/${slug}/verification`, {
      method: "POST",
      headers: authHeaders(token),
    });
  }

  function patch(id, body, token = adminToken) {
    return fetch(`${origin}/api/v1/verifications/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify(body),
    });
  }

  function publicStudio(slug) {
    return fetch(`${origin}/api/v1/studios/${slug}`).then((response) => response.json());
  }

  test("Usuário comum não lê a fila", async () => {
    const response = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(outsiderToken),
    });

    expect(response.status).toBe(403);
  });

  test("Status inválido responde 400", async () => {
    const response = await fetch(`${origin}/api/v1/verifications?status=conferido`, {
      headers: authHeaders(adminToken),
    });

    expect(response.status).toBe(400);
  });

  test("Pedido do estúdio aparece na fila com o CNPJ e quem pediu", async () => {
    await requestSeal(ownerASealToken, studioA.slug);

    const response = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(adminToken),
    });

    expect(response.status).toBe(200);

    const queue = await response.json();
    const row = queue.find((item) => item.target_id === studioA.id);

    expect(row).toBeTruthy();
    expect(row.target_name).toBe("Estúdio Aprovado");
    expect(row.evidence).toBe("11222333000181");
    expect(row.requested_by_username).toBe("DonoEstudioA");
  });

  test("Decidir sem motivo responde 400", async () => {
    const queue = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = queue.find((item) => item.target_id === studioA.id).id;

    const approve = await patch(id, { status: "approved" });
    expect(approve.status).toBe(400);

    const reject = await patch(id, { status: "rejected", note: "   " });
    expect(reject.status).toBe(400);
  });

  test("Status fora de approved/rejected responde 400", async () => {
    const queue = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = queue.find((item) => item.target_id === studioA.id).id;

    const response = await patch(id, { status: "pending", note: "tentando voltar a pendente" });
    expect(response.status).toBe(400);
  });

  test("Admin aprova e o selo passa a valer na ficha e na listagem públicas", async () => {
    const queue = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = queue.find((item) => item.target_id === studioA.id).id;

    const response = await patch(id, { status: "approved", note: "Conferido na base pública da Receita." });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.status).toBe("approved");
    expect(body.reviewed_by_username).toBe("AdminSelos");
    // Prazo existe: sem ele um CNPJ que muda de dono continuaria conferido
    // para sempre.
    expect(body.expires_at).not.toBeNull();

    const studio = await publicStudio(studioA.slug);
    expect(studio.cnpj_verified).toBe(true);

    const list = await fetch(`${origin}/api/v1/studios?search=Estúdio Aprovado`).then((res) => res.json());
    const card = list.find((item) => item.slug === studioA.slug);
    expect(card.cnpj_verified).toBe(true);
  });

  test("Decidir de novo um pedido já decidido responde 400", async () => {
    const approved = await fetch(`${origin}/api/v1/verifications?status=approved`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = approved.find((item) => item.target_id === studioA.id).id;

    const response = await patch(id, { status: "approved", note: "de novo" });
    expect(response.status).toBe(400);
  });

  test("Revogação exige motivo e derruba o selo", async () => {
    const approved = await fetch(`${origin}/api/v1/verifications?status=approved`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = approved.find((item) => item.target_id === studioA.id).id;

    const withoutNote = await patch(id, { action: "revoke" });
    expect(withoutNote.status).toBe(400);

    const response = await patch(id, { action: "revoke", note: "CNPJ transferido para outro responsável." });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.status).toBe("rejected");

    const studio = await publicStudio(studioA.slug);
    expect(studio.cnpj_verified).toBe(false);

    // A linha é reaproveitada: o histórico fica consultável em `rejected`, não
    // desaparece da tabela.
    const rejected = await fetch(`${origin}/api/v1/verifications?status=rejected`, {
      headers: authHeaders(adminToken),
    }).then((res) => res.json());
    expect(rejected.some((item) => item.target_id === studioA.id)).toBe(true);
  });

  test("Aprovar um pedido cujo CNPJ mudou responde 400", async () => {
    await requestSeal(ownerBSealToken, studioB.slug);

    // O estúdio troca o CNPJ depois de pedir: o admin estaria conferindo um
    // número que já não é o do estúdio.
    await organization.update(studioB.slug, { cnpj: "99.888.777/0001-00" });

    const queue = await fetch(`${origin}/api/v1/verifications?status=pending`, {
      headers: authHeaders(adminToken),
    }).then((response) => response.json());

    const id = queue.find((item) => item.target_id === studioB.id).id;

    const response = await patch(id, { status: "approved", note: "Conferido." });
    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body.message).toContain("mudou");

    const studio = await publicStudio(studioB.slug);
    expect(studio.cnpj_verified).toBe(false);
  });
});
