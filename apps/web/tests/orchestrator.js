import retry from "async-retry";
import database from "infra/database.js";
import migrator from "models/migrator.js";
import user from "models/user.js";
import { faker } from "@faker-js/faker";
import session from "models/session";
import activation from "@/models/activation.js";
import webserver from "@/infra/webserver";
import rateLimit from "lib/rate-limit";
let fakerBR = require("faker-br");

const emailHttpUrl = `http://${process.env.EMAIL_HTTP_HOST}:${process.env.EMAIL_HTTP_PORT}`;

async function waitForAllServices() {
  await waitForWebServer();
  await waitForEmailServer();

  async function waitForWebServer() {
    return retry(fetchStatusPage, {
      retries: 100,
      maxTimeout: 1000,
    });

    async function fetchStatusPage() {
      const response = await fetch(`${webserver.origin}/api/v1/status`);
      if (response.status !== 200) {
        throw Error();
      }
    }
  }

  async function waitForEmailServer() {
    return retry(fetchEmailPage, {
      retries: 100,
      maxTimeout: 1000,
    });

    async function fetchEmailPage() {
      const response = await fetch(emailHttpUrl);
      if (response.status !== 200) {
        throw Error();
      }
    }
  }
}
async function clearDatabase() {
  // O `drop` vai **atrás da trava de migration**: se uma execução anterior
  // (teste que estourou o timeout, `POST /api/v1/migrations` concorrente) ainda
  // está aplicando migrations, derrubar o schema no meio do caminho mata a
  // transação dela pela metade e deixa `pgmigrations` intercalada — estado que
  // o `checkOrder` recusa para sempre.
  await migrator.withMigrationLock(() => database.query("drop schema public cascade; create schema public;"));
  rateLimit.reset();
}

async function runPendingMigrations() {
  await migrator.runPendingMigrations();
}

async function createUser(userObject) {
  let createdUser = await user.create({
    username:
      userObject?.username ||
      faker.internet
        .username()
        .normalize("NFD")
        .replace(/[^a-zA-Z0-9\s]/g, ""),
    email: userObject?.email || faker.internet.email(),
    password: userObject?.password || faker.internet.password(),
    cpf: userObject?.cpf || fakerBR.br.cpf(),
    avatar_url: userObject?.avatar_url || faker.internet.url(),
    resumo: userObject?.resumo || faker.person.jobTitle(),
    visibility: "public",
    background_image: userObject?.background_image || faker.internet.url(),
    bio: userObject?.bio || faker.person.bio(),
  });

  if (userObject?.features) {
    createdUser = await user.setFeatures(createdUser.id, userObject.features);
  }
  return createdUser;
}

async function activateUser(inactiveUser) {
  return await activation.activateUserByUserId(inactiveUser.id);
}

async function addFeaturesToUser(userObject, features) {
  const updatedUser = await user.addFeatures(userObject.id, features);
  return updatedUser;
}

async function createSession(userObject) {
  return await session.create(userObject.id);
}

async function deleteAllEmails() {
  //console.log("Deleting all emails");
  await fetch(`${emailHttpUrl}/messages`, {
    method: "DELETE",
  });
}

async function getLastEmail() {
  const emailListResponse = await fetch(`${emailHttpUrl}/messages`);
  const emailsListBody = await emailListResponse.json();
  //console.log("Email list response status:", emailsListBody);
  const lastEmailItem = emailsListBody.pop();

  if (!lastEmailItem) {
    return null;
  }

  const emailTextResponse = await fetch(`${emailHttpUrl}/messages/${lastEmailItem.id}.plain`);
  const emailTextBody = await emailTextResponse.text();
  lastEmailItem.text = emailTextBody;
  return lastEmailItem;
}

function extractUUID(text) {
  const match = text.match(/[0-9a-fA-F-]{36}/);
  return match ? match[0] : null;
}

const orchestrator = {
  waitForAllServices,
  clearDatabase,
  runPendingMigrations,
  createUser,
  activateUser,
  createSession,
  deleteAllEmails,
  getLastEmail,
  extractUUID,
  addFeaturesToUser,
};

export default orchestrator;
