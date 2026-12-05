import webserver from "infra/webserver";
import game from "models/game";
import { authHeaders } from "tests/helpers/storeTestUtils";

/**
 * Utilidades dos testes de build de jogo.
 *
 * O ciclo de publicação tem quatro chamadas e a ordem importa, então os testes
 * de arquivo e os de download compartilham estas funções: se o contrato entre
 * `POST`, `PUT` assinado e `confirm` mudar, quebra num lugar só.
 */

const origin = webserver.origin;

export const BUILD_BYTES = Buffer.from("conteudo-do-build-de-teste");

export function jsonHeaders(token) {
  return { "Content-Type": "application/json", ...(token ? authHeaders(token) : {}) };
}

export function createOwnedGame(ownerId, name) {
  return game.create(null, ownerId, { name });
}

export function postBuild(slug, token, body) {
  return fetch(`${origin}/api/v1/games/${slug}/builds`, {
    method: "POST",
    headers: jsonHeaders(token),
    body: JSON.stringify(body),
  });
}

/** Envia bytes para a URL assinada (caminho relativo no driver local). */
export function putBuild(uploadUrl, bytes = BUILD_BYTES) {
  const url = uploadUrl.startsWith("http") ? uploadUrl : `${origin}${uploadUrl}`;

  return fetch(url, { method: "PUT", body: bytes });
}

export function confirmBuild(slug, buildId, token) {
  return fetch(`${origin}/api/v1/games/${slug}/builds/${buildId}/confirm`, {
    method: "POST",
    headers: jsonHeaders(token),
  });
}

export function deleteBuild(slug, buildId, token) {
  return fetch(`${origin}/api/v1/games/${slug}/builds/${buildId}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
}

export function listBuilds(slug, token) {
  return fetch(`${origin}/api/v1/games/${slug}/builds`, { headers: jsonHeaders(token) });
}

export function requestDownload(buildId, token) {
  return fetch(`${origin}/api/v1/builds/${buildId}/download`, {
    headers: token ? authHeaders(token) : {},
    redirect: "manual",
  });
}

/**
 * Publica e confirma um arquivo, devolvendo a build já `ready`.
 *
 * Falhar aqui é erro de teste, não asserção: as três chamadas precisam dar
 * certo antes de o caso em si começar.
 */
export async function publishReadyBuild(slug, token, input = {}) {
  const created = await postBuild(slug, token, {
    platform: "windows",
    file_name: "Jogo.zip",
    size_bytes: BUILD_BYTES.length,
    ...input,
  });

  if (created.status !== 201) {
    throw new Error(`POST de build falhou: ${created.status} ${await created.text()}`);
  }

  const { build, upload } = await created.json();
  const put = await putBuild(upload.url);

  if (put.status !== 200) {
    throw new Error(`PUT assinado falhou: ${put.status} ${await put.text()}`);
  }

  const confirmed = await confirmBuild(slug, build.id, token);

  if (confirmed.status !== 200) {
    throw new Error(`Confirmação falhou: ${confirmed.status} ${await confirmed.text()}`);
  }

  return confirmed.json();
}
