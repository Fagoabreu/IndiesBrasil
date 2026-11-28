import orchestrator from "tests/orchestrator";
import webserver from "infra/webserver";
import database from "infra/database";
import retry from "async-retry";
import path from "node:path";
import { readFile } from "node:fs/promises";
import TEST_CREDENTIALS from "tests/helpers/testCredentials.js";
import { createActivatedUserWithSession, authHeaders } from "tests/helpers/storeTestUtils";
import organization from "models/organization";
import galene from "@/lib/galene";

beforeAll(async () => {
  await orchestrator.waitForAllServices();
  await orchestrator.clearDatabase();
  await orchestrator.runPendingMigrations();
  await orchestrator.deleteAllEmails();
});

async function createUser(username, email, cpf) {
  return await createActivatedUserWithSession({
    username,
    email,
    password: TEST_CREDENTIALS.userDefault,
    cpf,
  });
}

function meetingPayload(overrides = {}) {
  const now = Date.now();
  return {
    title: "Reunião de alinhamento",
    description: "Webconferência do estúdio.",
    starts_at: new Date(now + 60 * 60 * 1000).toISOString(),
    ends_at: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
    max_participants: 20,
    ...overrides,
  };
}

describe("GET/POST/DELETE /api/v1/studios/[slug]/meetings", () => {
  let ownerToken;
  let memberToken;
  let memberUserId;
  let outsiderToken;
  let outsiderUser;
  let studio;
  let memberMeetingId;
  let ownerMeetingId;
  let guestCode;

  beforeAll(async () => {
    const ownerCtx = await createUser("DonoReuniao", "dono.reuniao@curso.dev", 55123456901);
    ownerToken = ownerCtx.sessionToken;

    const memberCtx = await createUser("MembroReuniao", "membro.reuniao@curso.dev", 55123456902);
    memberToken = memberCtx.sessionToken;
    // Exposto para a asserção de autoria da notificação: `memberCtx` é `const`
    // dentro do `beforeAll` e não existe no escopo do teste.
    memberUserId = memberCtx.user.id;

    const outsiderCtx = await createUser("ForaReuniao", "fora.reuniao@curso.dev", 55123456903);
    outsiderToken = outsiderCtx.sessionToken;
    outsiderUser = outsiderCtx.user;

    studio = await organization.create(ownerCtx.user, { name: "Estúdio Reuniões" });

    // Membro entra pelo mesmo caminho do modelo (convite aceito, role padrão "member").
    const invitation = await organization.createInvitation(studio.id, memberCtx.user.id, ownerCtx.user.id);
    await organization.respondToInvitation(invitation.id, memberCtx.user.id, true);
  });

  /** Cria uma reunião em andamento e devolve o corpo da resposta. */
  async function createLiveMeeting(token, overrides = {}) {
    const now = Date.now();
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(token), "content-type": "application/json" },
      body: JSON.stringify(
        meetingPayload({
          title: "Reunião em andamento",
          starts_at: new Date(now - 30 * 60 * 1000).toISOString(),
          ends_at: new Date(now + 30 * 60 * 1000).toISOString(),
          ...overrides,
        }),
      ),
    });
    expect(response.status).toBe(201);
    return await response.json();
  }

  test("Anonymous user cannot list meetings of a studio", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`);
    expect(response.status).toBe(403);
  });

  test("Authenticated non-member cannot list meetings", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      headers: authHeaders(outsiderToken),
    });
    expect(response.status).toBe(403);
  });

  test("Member sees empty upcoming schedule", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(Array.isArray(body)).toBe(true);
    expect(body).toEqual([]);
  });

  test("Member can schedule a meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify(meetingPayload()),
    });
    expect(response.status).toBe(201);

    const body = await response.json();
    memberMeetingId = body.id;

    expect(body.title).toBe("Reunião de alinhamento");
    expect(body.status).toBe("scheduled");
    expect(body.room_id).toMatch(/^[a-f0-9]{32}$/);
    expect(body.org_slug).toBe(studio.slug);
    expect(body.guest_code_hash).toBeUndefined();
  });

  test("Meeting cannot be scheduled ending before it starts", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify(
        meetingPayload({
          starts_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
          ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      ),
    });
    expect(response.status).toBe(400);
  });

  test("Scheduling a meeting notifies the studio members", async () => {
    // Agenda a própria reunião em vez de reaproveitar a do teste anterior: a
    // asserção depende de uma notificação por reunião, e herdar o estado de
    // outro teste faz este falhar quando roda sozinho (`jest -t`).
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify(meetingPayload({ title: "Reunião com aviso" })),
    });
    expect(response.status).toBe(201);

    const { id } = await response.json();

    // A notificação é gravada sem bloquear a resposta (fire-and-forget, como o
    // convite de estúdio em `invitations/index.js`): falhar nela não pode
    // desfazer o agendamento. Por isso a asserção **espera a linha aparecer** em
    // vez de ler logo após o POST — ler imediatamente torna o teste uma corrida.
    const rows = await retry(
      async () => {
        const result = await database.query({
          text: `
            SELECT type, source_user_id, resource_type, subject_title
            FROM org_notifications
            WHERE org_id = $1 AND resource_id = $2
          `,
          values: [studio.id, id],
        });

        if (result.rowCount === 0) throw new Error("notificação ainda não gravada");
        return result.rows;
      },
      // `minTimeout` explícito: o default do async-retry é 1000ms, que ficaria
      // acima do `maxTimeout` e o próprio retry recusa essa combinação.
      { retries: 10, minTimeout: 100, maxTimeout: 500 },
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("org_meeting_scheduled");
    expect(rows[0].resource_type).toBe("meeting");
    expect(rows[0].subject_title).toBe("Reunião com aviso");
    // Quem agendou não se notifica: `findOrgNotificationsByUserId` descarta
    // notificações cujo `source_user_id` é o próprio leitor. A linha guarda o
    // autor justamente para essa filtragem.
    expect(rows[0].source_user_id).toBe(memberUserId);
  });

  test("Non-member cannot schedule a meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(outsiderToken), "content-type": "application/json" },
      body: JSON.stringify(meetingPayload()),
    });
    expect(response.status).toBe(403);
  });

  test("Owner can schedule a meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify(meetingPayload({ title: "Reunião do dono" })),
    });
    expect(response.status).toBe(201);

    const body = await response.json();
    ownerMeetingId = body.id;
    expect(body.title).toBe("Reunião do dono");
  });

  test("Member can read meeting details", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}`, {
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.id).toBe(memberMeetingId);
    expect(body.guest_code_hash).toBeUndefined();
  });

  test("Meeting of another studio cannot be read through this slug", async () => {
    const otherStudio = await organization.create(outsiderUser, {
      name: "Estúdio Estrangeiro",
    });

    const response = await fetch(`${webserver.origin}/api/v1/studios/${otherStudio.slug}/meetings/${memberMeetingId}`, {
      headers: authHeaders(outsiderToken),
    });
    expect(response.status).toBe(404);
  });

  test("Owner (dono do estúdio) can update a meeting scheduled by a member", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}`, {
      method: "PATCH",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({ title: "Reunião atualizada", max_participants: 10 }),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.title).toBe("Reunião atualizada");
    expect(body.max_participants).toBe(10);
  });

  test("Regular member cannot update a meeting scheduled by the owner", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${ownerMeetingId}`, {
      method: "PATCH",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify({ title: "Tentativa de membro comum" }),
    });
    expect(response.status).toBe(403);
  });

  test("Regular member cannot cancel a meeting scheduled by the owner", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${ownerMeetingId}`, {
      method: "DELETE",
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(403);
  });

  test("Owner generates a guest code", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}/guest-code`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.id).toBe(memberMeetingId);
    expect(body.guest_code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    guestCode = body.guest_code;
  });

  test("Regular member cannot generate a guest code for a meeting scheduled by the owner", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${ownerMeetingId}/guest-code`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(403);
  });

  test("Guest cannot validate with a wrong code", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/meetings/${memberMeetingId}/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "ZZZZZZZZ" }),
    });
    expect(response.status).toBe(403);
  });

  test("Guest can validate the meeting with the generated code", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/meetings/${memberMeetingId}/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: guestCode }),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.meeting.id).toBe(memberMeetingId);
    expect(body.meeting.title).toBe("Reunião atualizada");
    expect(body.meeting.room_id).toBeUndefined();
    expect(body.meeting.guest_code_hash).toBeUndefined();
  });

  test("Guest code is rejected for a non-existent meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/meetings/00000000-0000-0000-0000-000000000000/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: guestCode }),
    });
    expect(response.status).toBe(404);
  });

  test("Owner can revoke the guest code", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}/guest-code`, {
      method: "DELETE",
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(204);
  });

  test("Guest code is invalid after revocation", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/meetings/${memberMeetingId}/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: guestCode }),
    });
    expect(response.status).toBe(403);
  });

  test("Owner can cancel the meeting (soft delete)", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}`, {
      method: "DELETE",
      headers: authHeaders(ownerToken),
    });
    expect(response.status).toBe(204);
  });

  test("Cancelled meeting disappears from the default schedule", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.some((item) => item.id === memberMeetingId)).toBe(false);
    expect(body.some((item) => item.id === ownerMeetingId)).toBe(true);
  });

  test("Cancelled meeting can still be listed explicitly", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings?status=cancelled`, {
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.some((item) => item.id === memberMeetingId)).toBe(true);
  });

  test("Guest code is rejected after the meeting is cancelled", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/meetings/${memberMeetingId}/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: guestCode }),
    });
    expect(response.status).toBe(400);
  });

  test("Guest code cannot be regenerated for a cancelled meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}/guest-code`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);
  });

  test("Member can still read details of a cancelled meeting", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${memberMeetingId}`, {
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.status).toBe("cancelled");
  });

  test("Member can join an ongoing meeting and receives a Galene URL", async () => {
    const now = Date.now();
    const createResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify(
        meetingPayload({
          title: "Reunião em andamento",
          starts_at: new Date(now - 30 * 60 * 1000).toISOString(),
          ends_at: new Date(now + 30 * 60 * 1000).toISOString(),
        }),
      ),
    });
    expect(createResponse.status).toBe(201);
    const created = await createResponse.json();

    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/join`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(typeof body.joinUrl).toBe("string");
    // A URL aponta para a SALA (subgrupo do estúdio).
    expect(body.joinUrl.startsWith(`http://localhost:8000/group/${studio.slug}/${created.room_id}/?username=`)).toBe(true);

    const token = new URL(body.joinUrl).searchParams.get("token");
    expect(token).toBeTruthy();
    const [, payloadB64] = token.split(".");
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    // O escopo do token é o ESTÚDIO, não a sala: com `include-subgroups` o
    // Galene casa a audiência por prefixo (apps/webconference/token/jwt.go → matchGroup),
    // então o token abre qualquer sala deste estúdio e nenhuma de outro. Se
    // alguém "consertar" isto para o escopo da sala, a reunião seguinte deixa
    // de abrir — ver lib/galene.js.
    expect(payload.aud).toBe(`http://localhost:8000/group/${studio.slug}/`);
    expect(payload["include-subgroups"]).toBe(true);
    expect(payload.sub).toBe("MembroReuniao");
    expect(payload.permissions).toContain("caption");

    // O token de entrada ganha uma **folga** sobre o término da reunião: quem
    // já está dentro continua podendo reconectar depois do horário marcado
    // (sem isso, um refresh um minuto depois do `ends_at` caía na tela de
    // login do Galene). A entrada de quem está FORA continua barrada por
    // `meeting.assertCanJoin` — a folga é só da credencial já emitida.
    const expiresMs = new Date(body.expires_at).getTime();
    const endsMs = new Date(created.ends_at).getTime();
    expect(expiresMs).toBeGreaterThan(endsMs);
    expect(expiresMs).toBeLessThanOrEqual(endsMs + 2 * 60 * 60 * 1000);
  });

  test("Member cannot join a meeting that has not started yet", async () => {
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${ownerMeetingId}/join`, {
      method: "POST",
      headers: { ...authHeaders(memberToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);
  });

  test("Non-member cannot join a meeting", async () => {
    const createResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify(
        meetingPayload({
          title: "Reunião privada",
          starts_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
          ends_at: new Date(Date.now() + 50 * 60 * 1000).toISOString(),
        }),
      ),
    });
    const created = await createResponse.json();

    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/join`, {
      method: "POST",
      headers: { ...authHeaders(outsiderToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(403);
  });

  test("Guest joining an ongoing meeting gets a restricted Galene URL", async () => {
    const createResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify(
        meetingPayload({
          title: "Reunião aberta a convidados",
          starts_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
          ends_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }),
      ),
    });
    expect(createResponse.status).toBe(201);
    const created = await createResponse.json();

    const codeResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/guest-code`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(codeResponse.status).toBe(201);
    const codeBody = await codeResponse.json();

    const response = await fetch(`${webserver.origin}/api/v1/meetings/${created.id}/guest`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: codeBody.guest_code, name: "Visitante Externo" }),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.meeting.id).toBe(created.id);
    expect(body.meeting.room_id).toBeUndefined();
    expect(typeof body.joinUrl).toBe("string");
    expect(body.joinUrl.startsWith(`http://localhost:8000/group/${studio.slug}/${created.room_id}/?username=`)).toBe(true);

    const token = new URL(body.joinUrl).searchParams.get("token");
    const [, payloadB64] = token.split(".");
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    expect(payload.aud).toBe(`http://localhost:8000/group/${studio.slug}/`);
    expect(payload["include-subgroups"]).toBe(true);
    expect(payload.sub).toBe("Visitante Externo");
    expect(payload.permissions).toEqual(["present", "message"]);
    expect(new Date(body.expires_at).getTime()).toBeLessThanOrEqual(new Date(codeBody.guest_code_expires_at).getTime());
  });

  /* ================================================================
   * Encerrar reunião (POST /end)
   * ================================================================ */

  test("Anonymous cannot end a meeting", async () => {
    const created = await createLiveMeeting(ownerToken);
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
    });
    expect(response.status).toBe(403);
  });

  test("Non-member cannot end a meeting", async () => {
    const created = await createLiveMeeting(ownerToken);
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers: authHeaders(outsiderToken),
    });
    expect(response.status).toBe(403);
  });

  test("Member cannot end a meeting scheduled by someone else", async () => {
    const created = await createLiveMeeting(ownerToken);
    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers: authHeaders(memberToken),
    });
    expect(response.status).toBe(403);
  });

  test("Owner can end an ongoing meeting and the room is closed on disk", async () => {
    // Ninguém entrou na sala antes: encerrar precisa funcionar mesmo assim, e a
    // rota garante o grupo do estúdio por conta própria.
    const created = await createLiveMeeting(ownerToken);

    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.status).toBe("ended");
    expect(body.id).toBe(created.id);
    expect(body.room_id).toBeUndefined();

    // O arquivo da sala fica com `expires` no passado: é o que mantém a sala
    // fechada se o Galene reiniciar (o `lock` é estado em memória). Sem isso um
    // token já emitido voltaria a abrir a sala depois de um restart.
    const groupsDir = galene.getGroupsDir();
    const roomFile = path.join(groupsDir, studio.slug, `${created.room_id}.json`);
    const room = JSON.parse(await readFile(roomFile, "utf8"));

    expect(new Date(room.expires).getTime()).toBeLessThan(Date.now());
    expect(room.displayName).toBe("Estúdio Reuniões");
    expect(room.authKeys).toHaveLength(1);
  });

  test("Ended meeting rejects the next join", async () => {
    const created = await createLiveMeeting(ownerToken);

    const endResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(endResponse.status).toBe(200);

    const joinResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/join`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    // `assertCanJoin` recusa: não há como emitir token novo para uma reunião
    // encerrada, mesmo estando dentro da janela de horário.
    expect(joinResponse.status).toBe(400);
  });

  test("A meeting that has not started cannot be ended (use cancel)", async () => {
    const createResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify(meetingPayload()),
    });
    const scheduled = await createResponse.json();

    const response = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${scheduled.id}/end`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);

    const body = await response.json();
    expect(body.message).toMatch(/não começou/i);
  });

  test("Ending twice is refused", async () => {
    const created = await createLiveMeeting(ownerToken);
    const headers = { ...authHeaders(ownerToken), "content-type": "application/json" };

    const first = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(first.status).toBe(200);

    const second = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    expect(second.status).toBe(400);
  });

  test("Ending a meeting does not prevent scheduling a new one", async () => {
    // Encerrar é irreversível, mas o estúdio segue funcionando: o arquivo
    // fechado é o da SALA, e o grupo do estúdio (com auto-subgroups) fica
    // intacto. É o que permite a reunião seguinte existir.
    const created = await createLiveMeeting(ownerToken);

    const endResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${created.id}/end`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(endResponse.status).toBe(200);

    const next = await createLiveMeeting(ownerToken, { title: "Reunião seguinte" });
    expect(next.id).not.toBe(created.id);
    expect(next.status).toBe("scheduled");

    const joinResponse = await fetch(`${webserver.origin}/api/v1/studios/${studio.slug}/meetings/${next.id}/join`, {
      method: "POST",
      headers: { ...authHeaders(ownerToken), "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(joinResponse.status).toBe(200);
    expect((await joinResponse.json()).joinUrl).toContain(`/group/${studio.slug}/${next.room_id}/`);
  });
});
