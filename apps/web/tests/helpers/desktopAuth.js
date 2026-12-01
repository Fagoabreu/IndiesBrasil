import crypto from "node:crypto";
import webserver from "infra/webserver";
import { createPrivilegedUser } from "tests/helpers/testUtils";

/**
 * Fluxo de login do aplicativo, do jeito que o aplicativo o vive.
 *
 * Sai daqui o que o app tem em mãos em cada etapa: no começo só o `verifier` e o
 * `state` (coisas locais), no meio o `code` que o navegador devolve, no fim o
 * par de tokens. Testar `POST /desktop/session` sem passar pelo `authorize` não
 * provaria nada sobre o PKCE — o `code` e o `verifier` precisam nascer juntos,
 * como nascem no processo real.
 */
export const DESKTOP_SESSION_URL = `${webserver.origin}/api/v1/desktop/session`;
export const DESKTOP_AUTHORIZE_URL = `${webserver.origin}/api/v1/desktop/authorize`;
export const DESKTOP_REFRESH_URL = `${webserver.origin}/api/v1/desktop/refresh`;

/**
 * Roda o fluxo do navegador e devolve o `code` pronto para ser trocado — é
 * assim que o aplicativo chega em `POST /desktop/session`. O `verifier` sai
 * daqui porque só quem o gerou (o aplicativo) pode completar o PKCE.
 */
export async function authorizeDesktop({ email, redirect_uri } = {}) {
  const { user, sessionToken: browserSessionToken } = await createPrivilegedUser([], {
    email: email ?? `desktop.${crypto.randomUUID()}@gmail.com`,
  });
  const { request, code, verifier } = await requestDesktopCode(browserSessionToken, { redirect_uri });
  return { user, browserSessionToken, request, code, verifier };
}

/**
 * Gera um `code` novo para uma sessão de navegador **já existente**.
 *
 * Existe separado de `authorizeDesktop` por causa do caso que mais importa na
 * tela de dispositivos: entrar duas vezes na mesma conta e na mesma máquina. Ali
 * o usuário é o mesmo e o que muda é o que o aplicativo enviou, então criar um
 * usuário novo (como `authorizeDesktop` faz) testaria outra coisa.
 */
export async function requestDesktopCode(browserSessionToken, { redirect_uri } = {}) {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const request = {
    redirect_uri: redirect_uri ?? "http://127.0.0.1:50123/callback",
    code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
    state: crypto.randomBytes(32).toString("base64url"),
  };

  const response = await fetch(DESKTOP_AUTHORIZE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: webserver.origin,
      cookie: `session_id=${browserSessionToken}`,
    },
    body: JSON.stringify(request),
    redirect: "manual",
  });

  const code = new URL(response.headers.get("location")).searchParams.get("code");
  return { request, code, verifier };
}

export function exchange(body) {
  return fetch(DESKTOP_SESSION_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Troca o `code` pelo par de tokens, como o aplicativo faz no callback. */
export async function loginDesktop({ email, device } = {}) {
  const { user, browserSessionToken, code, verifier, request } = await authorizeDesktop({ email });
  const response = await exchange({
    code,
    code_verifier: verifier,
    redirect_uri: request.redirect_uri,
    ...(device ? { device } : {}),
  });
  const body = await response.json();
  return { user, browserSessionToken, response, ...body };
}

export function refreshSession(body) {
  return fetch(DESKTOP_REFRESH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function readSession(token) {
  return fetch(DESKTOP_SESSION_URL, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
}

export function revokeSession(token) {
  return fetch(DESKTOP_SESSION_URL, { method: "DELETE", headers: token ? { Authorization: `Bearer ${token}` } : {} });
}

/**
 * Login no aplicativo reaproveitando a sessão web já existente.
 *
 * É o caminho de "a pessoa fecha o aplicativo e entra de novo no mesmo
 * computador": mesmo usuário, mesmo dispositivo, credencial nova.
 */
export async function loginDesktopAs(browserSessionToken, { device } = {}) {
  const { request, code, verifier } = await requestDesktopCode(browserSessionToken);
  const response = await exchange({
    code,
    code_verifier: verifier,
    redirect_uri: request.redirect_uri,
    ...(device ? { device } : {}),
  });
  const body = await response.json();
  return { response, ...body };
}

export const DESKTOP_DEVICES_URL = `${webserver.origin}/api/v1/desktop/devices`;
export const DESKTOP_LIBRARY_URL = `${webserver.origin}/api/v1/desktop/library`;

/**
 * Lê a biblioteca como o aplicativo faz: com o token de acesso no cabeçalho.
 *
 * Sem cookie de propósito — é o que separa esta rota do que a web consome. Um
 * teste que mandasse o cookie passaria mesmo se a autenticação por Bearer
 * estivesse quebrada.
 */
export function readLibrary(accessToken) {
  return fetch(DESKTOP_LIBRARY_URL, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
}

/** Lista os dispositivos como a tela de configurações faz: com o cookie da web. */
export function listDevices(browserSessionToken) {
  return fetch(DESKTOP_DEVICES_URL, { headers: browserSessionToken ? { cookie: `session_id=${browserSessionToken}` } : {} });
}

/** Encerra **um** dispositivo pelo id, a partir do navegador. */
export function revokeDevice(browserSessionToken, deviceId) {
  return fetch(`${DESKTOP_DEVICES_URL}/${deviceId}`, {
    method: "DELETE",
    headers: browserSessionToken ? { cookie: `session_id=${browserSessionToken}` } : {},
  });
}

/** Encerra todos os dispositivos da conta — "sair de todos os outros". */
export function revokeAllDevices(browserSessionToken) {
  return fetch(DESKTOP_DEVICES_URL, {
    method: "DELETE",
    headers: browserSessionToken ? { cookie: `session_id=${browserSessionToken}` } : {},
  });
}
