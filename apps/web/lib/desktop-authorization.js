export const DESKTOP_AUTHORIZATION_PATH = "/desktop/autorizar";
const callbackPattern = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{3,4})\/callback$/;
const requestToken = /^[A-Za-z0-9_-]{43}$/;

export function parseDesktopRequest(query) {
  const { redirect_uri, code_challenge, state } = query;
  const port = typeof redirect_uri === "string" && callbackPattern.exec(redirect_uri)?.[1];
  if (
    !port ||
    Number(port) < 1024 ||
    Number(port) > 65535 ||
    typeof code_challenge !== "string" ||
    !requestToken.test(code_challenge) ||
    typeof state !== "string" ||
    !requestToken.test(state)
  ) {
    return null;
  }
  return { redirect_uri, code_challenge, state };
}

export function desktopAuthorizationPath(request) {
  return `${DESKTOP_AUTHORIZATION_PATH}?${new URLSearchParams(request)}`;
}

export function desktopReturnPath(value) {
  const prefix = `${DESKTOP_AUTHORIZATION_PATH}?`;
  if (typeof value !== "string" || !value.startsWith(prefix)) return "/";
  const request = parseDesktopRequest(Object.fromEntries(new URLSearchParams(value.slice(prefix.length))));
  return request ? desktopAuthorizationPath(request) : "/";
}
