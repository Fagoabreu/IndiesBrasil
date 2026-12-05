import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, createEligibleStudio, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";
import verification from "models/verification";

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

/**
 * Selo "Domínio verificado" — desafio `TXT` no site declarado.
 *
 * O que este bloco fixa:
 *
 *  - **o desafio normaliza o site** (`https://www.X/sobre` → `x`), porque é o
 *    apex que recebe o `TXT` e o estúdio digita o endereço como quiser;
 *  - **gerar o desafio duas vezes não troca o token**: quem já publicou não
 *    perde o registro por ter clicado duas vezes;
 *  - **sem o registro no DNS, conferir recusa** e o pedido continua pendente —
 *    o caminho de falha real, que não depende de DNS publicado;
 *  - **com o registro, a concessão é automática** (sem `reviewed_by`), com
 *    prazo, e o selo aparece na ficha e na listagem públicas;
 *  - **trocar o site derruba o selo sozinho** e o desafio novo é de outro
 *    domínio;
 *  - **o admin continua podendo revogar**, com motivo.
 */
describe("Selo Domínio verificado — desafio TXT", () => {
  let ownerToken;
  let ownerId;
  let outsiderToken;
  let adminToken;
  let studio;
  let studioWithoutSite;

  beforeAll(async () => {
    const ownerCtx = await createActivatedUserWithSession({
      username: "DonoDoDominio",
      email: "dono.dominio@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456701,
    });
    ownerToken = ownerCtx.sessionToken;
    ownerId = ownerCtx.user.id;

    const outsiderCtx = await createActivatedUserWithSession({
      username: "ForaDoDominio",
      email: "fora.dominio@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456702,
    });
    outsiderToken = outsiderCtx.sessionToken;

    const adminCtx = await createActivatedUserWithSession({
      username: "AdminDominios",
      email: "admin.dominios@teste.dev",
      password: TEST_CREDENTIALS.userDefault,
      cpf: 75123456703,
    });
    adminToken = adminCtx.sessionToken;
    await orchestrator.addFeaturesToUser(adminCtx.user, ["read:admin"]);

    // Site com esquema, `www`, maiúsculas e caminho: a mesma bagunça que o
    // estúdio digita. O desafio tem que sair no domínio, não na URL.
    studio = await organization.create(ownerCtx.user, {
      name: "Estúdio do Domínio",
      website: "https://www.EstudioDoDominio.com.br/sobre",
    });

    studioWithoutSite = await organization.create(outsiderCtx.user, { name: "Estúdio Sem Site" });
  });

  function postSeal(token, slug, body) {
    return fetch(`${origin}/api/v1/studios/${slug}/verification`, {
      method: "POST",
      headers: { ...authHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function readState(token, slug = studio.slug) {
    return fetch(`${origin}/api/v1/studios/${slug}/verification`, { headers: authHeaders(token) });
  }

  test("Visitante não gera desafio", async () => {
    const response = await fetch(`${origin}/api/v1/studios/${studio.slug}/verification`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "site_domain" }),
    });

    expect(response.status).toBe(403);
  });

  test("Quem não é do estúdio não gera nem confere", async () => {
    expect((await postSeal(outsiderToken, studio.slug, { kind: "site_domain" })).status).toBe(403);
    expect((await postSeal(outsiderToken, studio.slug, { kind: "site_domain", check: true })).status).toBe(403);
  });

  test("Estúdio sem site não tem o que verificar", async () => {
    const response = await postSeal(outsiderToken, studioWithoutSite.slug, { kind: "site_domain" });

    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body.message).toContain("site");
  });

  test("O desafio nasce pendente com o domínio normalizado", async () => {
    const response = await postSeal(ownerToken, studio.slug, { kind: "site_domain" });

    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.site_domain.status).toBe("pending");
    expect(body.site_domain.kind).toBe("site_domain");
    expect(body.site_domain.evidence).toBe("estudiododominio.com.br");
    expect(body.site_domain.is_active).toBe(false);
    expect(body.site_domain.challenge.name).toBe("_jogosocial.estudiododominio.com.br");
    expect(body.site_domain.challenge.value).toMatch(/^jogasocial-verification=[0-9a-f]{32}$/);
  });

  test("Gerar o desafio de novo mantém o mesmo token", async () => {
    const first = await (await postSeal(ownerToken, studio.slug, { kind: "site_domain" })).json();
    const second = await (await postSeal(ownerToken, studio.slug, { kind: "site_domain" })).json();

    // Quem já publicou o registro não pode perdê-lo por clicar duas vezes.
    expect(second.site_domain.challenge.value).toBe(first.site_domain.challenge.value);
  });

  test("O público não vê o desafio nem afirma o selo", async () => {
    const response = await fetch(`${origin}/api/v1/studios/${studio.slug}`);
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.domain_verified).toBe(false);
    expect(body).not.toHaveProperty("site_domain");
  });

  test("Sem o registro publicado, conferir recusa e mantém pendente", async () => {
    // O domínio do teste não existe: o DNS falha (NXDOMAIN ou timeout) e a
    // resposta é a mesma que qualquer falha de publicação recebe.
    const response = await postSeal(ownerToken, studio.slug, { kind: "site_domain", check: true });

    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body.message).toContain("Não encontramos o registro TXT");

    const state = await (await readState(ownerToken)).json();
    expect(state.site_domain.status).toBe("pending");
  });

  test("Com o registro no DNS, o selo é concedido automaticamente", async () => {
    const before = await (await readState(ownerToken)).json();
    const token = before.site_domain.token;
    let queriedName = null;

    // `resolveTxt` injetado: é a única parte do caminho que depende de rede, e
    // aqui ela devolve exatamente o que um DNS com o registro publicado daria.
    const approved = await verification.checkDomain(studio, ownerId, {
      resolveTxt: async (name) => {
        queriedName = name;
        return [[`jogasocial-verification=${token}`]];
      },
    });

    expect(queriedName).toBe("_jogosocial.estudiododominio.com.br");
    expect(approved.status).toBe("approved");
    expect(approved.is_active).toBe(true);
    // Concessão automática: ninguém decidiu, então ninguém assina.
    expect(approved.reviewed_by).toBeNull();
    expect(approved.expires_at).not.toBeNull();
    expect(approved.review_note).toContain("conferência automática");
  });

  test("O selo aparece na ficha e na listagem públicas", async () => {
    const profile = await (await fetch(`${origin}/api/v1/studios/${studio.slug}`)).json();
    expect(profile.domain_verified).toBe(true);

    const listResponse = await fetch(`${origin}/api/v1/studios?search=Estúdio do Domínio`);
    expect(listResponse.status).toBe(200);

    const list = await listResponse.json();
    const items = Array.isArray(list) ? list : list.studios;
    const found = items.find((item) => item.slug === studio.slug);

    // A listagem normaliza o site em SQL (`DOMAIN_VERIFIED_SQL`); se ela
    // divergir de `normalizeDomain`, o selo some daqui e fica na ficha.
    expect(found).toBeDefined();
    expect(found.domain_verified).toBe(true);
  });

  test("Trocar o site derruba o selo sozinho", async () => {
    await organization.update(studio.slug, { website: "https://outro-dominio.com.br" });

    const profile = await (await fetch(`${origin}/api/v1/studios/${studio.slug}`)).json();
    expect(profile.domain_verified).toBe(false);

    const state = await (await readState(ownerToken)).json();
    // A linha continua aprovada de propósito: é ela que registra o que foi
    // conferido. Quem decide se vale agora é a leitura.
    expect(state.site_domain.status).toBe("approved");
    expect(state.site_domain.is_active).toBe(false);
  });

  test("Desafio novo depois de trocar o site usa o domínio atual e outro token", async () => {
    const previous = await (await readState(ownerToken)).json();
    const response = await postSeal(ownerToken, studio.slug, { kind: "site_domain" });

    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.site_domain.status).toBe("pending");
    expect(body.site_domain.evidence).toBe("outro-dominio.com.br");
    expect(body.site_domain.challenge.name).toBe("_jogosocial.outro-dominio.com.br");
    expect(body.site_domain.challenge.value).not.toBe(previous.site_domain.challenge.value);
  });

  test("O admin concede e revoga o selo de domínio com motivo", async () => {
    const state = await (await readState(ownerToken)).json();

    // O desafio anterior voltou a `pending` no teste de troca de site; revogar
    // exige um selo concedido, então a concessão manual vem antes — é também o
    // caminho de quem confere a zona por conta própria.
    const approvedRes = await fetch(`${origin}/api/v1/verifications/${state.site_domain.id}`, {
      method: "PATCH",
      headers: { ...authHeaders(adminToken), "Content-Type": "application/json" },
      body: JSON.stringify({ status: "approved", note: "Domínio conferido manualmente na zona DNS." }),
    });

    expect(approvedRes.status).toBe(200);

    const approved = await approvedRes.json();
    expect(approved.status).toBe("approved");
    expect(approved.expires_at).not.toBeNull();

    const revokedRes = await fetch(`${origin}/api/v1/verifications/${state.site_domain.id}`, {
      method: "PATCH",
      headers: { ...authHeaders(adminToken), "Content-Type": "application/json" },
      body: JSON.stringify({ action: "revoke", note: "Domínio deixou de pertencer ao estúdio." }),
    });

    expect(revokedRes.status).toBe(200);

    const revoked = await revokedRes.json();
    expect(revoked.status).toBe("rejected");
    expect(revoked.review_note).toBe("Domínio deixou de pertencer ao estúdio.");
    expect(revoked.expires_at).toBeNull();
  });
});
