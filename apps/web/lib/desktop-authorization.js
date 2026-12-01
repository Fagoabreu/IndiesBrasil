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

/**
 * Motivos que a página de autorização sabe explicar.
 *
 * A lista é fechada de propósito: o valor viaja na URL (`?motivo=limite`) e a
 * página traduz por um mapa fixo. Texto livre ali deixaria qualquer link —
 * inclusive de fora do site — escrever uma mensagem em nome do servidor na tela
 * em que a pessoa decide confiar no aplicativo.
 */
export const DESKTOP_FAILURE_RATE_LIMITED = "limite";

/**
 * Para onde o navegador volta quando o clique no formulário não autoriza.
 *
 * Sem isso, o `POST` do `<form method="post">` de `/desktop/autorizar` terminava
 * em JSON cru na janela (`{"name":"TooManyRequestsError",…}`) enquanto o
 * aplicativo continuava esperando um callback que nunca chegaria. Com os três
 * parâmetros de volta a página reconstrói o pedido e o botão continua ali para
 * a próxima tentativa; sem eles (formato inválido), ela responde `400` com a
 * instrução de recomeçar no aplicativo.
 */
export function desktopFailurePath(request, motive) {
  const path = request ? desktopAuthorizationPath(request) : DESKTOP_AUTHORIZATION_PATH;
  if (!motive) return path;
  return `${path}${path.includes("?") ? "&" : "?"}motivo=${encodeURIComponent(motive)}`;
}

export function desktopReturnPath(value) {
  const prefix = `${DESKTOP_AUTHORIZATION_PATH}?`;
  if (typeof value !== "string" || !value.startsWith(prefix)) return "/";
  const request = parseDesktopRequest(Object.fromEntries(new URLSearchParams(value.slice(prefix.length))));
  return request ? desktopAuthorizationPath(request) : "/";
}
