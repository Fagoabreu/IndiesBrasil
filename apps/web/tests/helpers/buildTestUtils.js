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

/**
 * Bloqueia um alvo pela moderação (rota de admin).
 *
 * O alvo `game_build` não tem tela própria de moderação: quem modera um arquivo
 * chega por aqui (ou pela denúncia dele), e é o mesmo endpoint que qualquer
 * outro tipo usa.
 */
export function blockTarget(targetType, targetId, token, { reason = "violacao_termos", justification = "Arquivo bloqueado no teste" } = {}) {
  return fetch(`${origin}/api/v1/moderation`, {
    method: "POST",
    headers: jsonHeaders(token),
    body: JSON.stringify({ target_type: targetType, target_id: targetId, reason, justification }),
  });
}

export function revokeBlock(blockId, token) {
  return fetch(`${origin}/api/v1/moderation/${blockId}`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
}

export function listBlocks(targetType, token) {
  return fetch(`${origin}/api/v1/moderation?target_type=${targetType}`, { headers: jsonHeaders(token) });
}

export function reportTarget(targetType, targetId, token, { reason = "conteudo_improprio_menores" } = {}) {
  return fetch(`${origin}/api/v1/reports`, {
    method: "POST",
    headers: jsonHeaders(token),
    body: JSON.stringify({ target_type: targetType, target_id: targetId, reason, justification: "Denúncia de teste" }),
  });
}

export function listReports(targetType, token) {
  return fetch(`${origin}/api/v1/reports?target_type=${targetType}`, { headers: jsonHeaders(token) });
}

export function requestDownload(buildId, token) {
  return fetch(`${origin}/api/v1/builds/${buildId}/download`, {
    headers: token ? authHeaders(token) : {},
    redirect: "manual",
  });
}

/**
 * Pede o endereço do player — exatamente a chamada que a página faz.
 *
 * Responde JSON com a URL do `iframe` (token no caminho), e não um redirect: o
 * player precisa do endereço para montar o `src`, não para navegar.
 */
export function requestPlay(buildId, token) {
  return fetch(`${origin}/api/v1/builds/${buildId}/play`, {
    headers: token ? authHeaders(token) : {},
  });
}

/** Busca um arquivo do pacote web pelo endereço devolvido por `requestPlay`. */
export function requestPlayFile(urlOrPath) {
  const url = urlOrPath.startsWith("http") ? urlOrPath : `${origin}${urlOrPath}`;

  return fetch(url);
}

/**
 * Publica e confirma um arquivo, devolvendo a build já `ready`.
 *
 * Falhar aqui é erro de teste, não asserção: as três chamadas precisam dar
 * certo antes de o caso em si começar. `bytes` existe para o pacote web, que
 * precisa ser um zip de verdade — o build de desktop pode ser qualquer conteúdo.
 */
export async function publishReadyBuild(slug, token, input = {}, bytes = BUILD_BYTES) {
  const created = await postBuild(slug, token, {
    platform: "windows",
    file_name: "Jogo.zip",
    size_bytes: bytes.length,
    ...input,
  });

  if (created.status !== 201) {
    throw new Error(`POST de build falhou: ${created.status} ${await created.text()}`);
  }

  const { build, upload } = await created.json();
  const put = await putBuild(upload.url, bytes);

  if (put.status !== 200) {
    throw new Error(`PUT assinado falhou: ${put.status} ${await put.text()}`);
  }

  const confirmed = await confirmBuild(slug, build.id, token);

  if (confirmed.status !== 200) {
    throw new Error(`Confirmação falhou: ${confirmed.status} ${await confirmed.text()}`);
  }

  return confirmed.json();
}

/* ── Token de build (esteira de CI) ─────────────────────────────────────────
 *
 * As funções abaixo repetem as de cima com **outra credencial**: em vez do
 * cookie de sessão, o header `Authorization: Bearer`. É a mesma rota, e o teste
 * usa as duas para provar que o token é uma forma de autenticar — não um
 * endpoint paralelo com regras próprias.
 */

/** Credencial da esteira: token no header, sem cookie nenhum. */
export function buildTokenHeaders(buildToken) {
  return { Authorization: `Bearer ${buildToken}` };
}

export function issueBuildToken(slug, token, label) {
  return fetch(`${origin}/api/v1/games/${slug}/build-token`, {
    method: "POST",
    headers: jsonHeaders(token),
    body: JSON.stringify(label ? { label } : {}),
  });
}

export function getBuildToken(slug, token) {
  return fetch(`${origin}/api/v1/games/${slug}/build-token`, { headers: jsonHeaders(token) });
}

export function revokeBuildToken(slug, token) {
  return fetch(`${origin}/api/v1/games/${slug}/build-token`, {
    method: "DELETE",
    headers: authHeaders(token),
  });
}

export function postBuildWithToken(slug, buildToken, body) {
  return fetch(`${origin}/api/v1/games/${slug}/builds`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...buildTokenHeaders(buildToken) },
    body: JSON.stringify(body),
  });
}

export function confirmBuildWithToken(slug, buildId, buildToken) {
  return fetch(`${origin}/api/v1/games/${slug}/builds/${buildId}/confirm`, {
    method: "POST",
    headers: buildTokenHeaders(buildToken),
  });
}

export function deleteBuildWithToken(slug, buildId, buildToken) {
  return fetch(`${origin}/api/v1/games/${slug}/builds/${buildId}`, {
    method: "DELETE",
    headers: buildTokenHeaders(buildToken),
  });
}

/**
 * Ciclo completo como o CI faria: `POST` com Bearer, `PUT` assinado, `confirm`.
 *
 * `bytes` é parâmetro pelo mesmo motivo de `publishReadyBuild`: o pacote web
 * precisa ser um zip real.
 */
export async function publishReadyBuildWithToken(slug, buildToken, input = {}, bytes = BUILD_BYTES) {
  const created = await postBuildWithToken(slug, buildToken, {
    platform: "windows",
    file_name: "Jogo.zip",
    size_bytes: bytes.length,
    ...input,
  });

  if (created.status !== 201) {
    throw new Error(`POST de build com token falhou: ${created.status} ${await created.text()}`);
  }

  const { build, upload } = await created.json();
  const put = await putBuild(upload.url, bytes);

  if (put.status !== 200) {
    throw new Error(`PUT assinado falhou: ${put.status} ${await put.text()}`);
  }

  const confirmed = await confirmBuildWithToken(slug, build.id, buildToken);

  if (confirmed.status !== 200) {
    throw new Error(`Confirmação com token falhou: ${confirmed.status} ${await confirmed.text()}`);
  }

  return confirmed.json();
}
