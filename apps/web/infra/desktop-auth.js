import controller from "@/infra/controller";
import { UnauthorizedError } from "@/infra/errors";

/**
 * Autenticação do aplicativo por `Authorization: Bearer`.
 *
 * Vive fora das rotas porque já são duas (`/desktop/session` e
 * `/desktop/library`) e a regra é a mesma — copiá-la faria com que um ajuste de
 * segurança em uma delas valesse só metade do aplicativo.
 *
 * O formato do token é checado **antes** de consultar o banco: 96 caracteres
 * hexadecimais é o que `session.create` grava, e recusar o resto na borda evita
 * uma consulta por requisição malformada.
 */
const tokenPattern = /^Bearer ([a-f0-9]{96})$/i;

/** O token apresentado, ou `401` se não houver um. */
export function getDesktopToken(request) {
  const token = tokenPattern.exec(request.headers.authorization ?? "")?.[1];
  if (!token) throw new UnauthorizedError({ message: "Entre no aplicativo para continuar." });
  return token;
}

/**
 * Resolve a sessão do aplicativo a partir do `Authorization: Bearer`.
 *
 * `client: "desktop"` não é detalhe: é o que separa os dois tipos de sessão. Sem
 * ele, um token da web (ou um cookie vazado) autenticaria o aplicativo — e a
 * sessão do aplicativo, que vive 8 horas e fica fora do navegador, autenticaria
 * a web.
 *
 * A permissão não é checada aqui: `controller.canRequest(...)` vem no
 * encadeamento da rota, como em todas as outras. Antes essa checagem era chamada
 * à mão dentro do handler, o que a tornava invisível para quem lê a rota e
 * impedia o roteador de aplicá-la a futuras rotas do mesmo recurso.
 */
export async function authenticateDesktop(request, response, next) {
  const desktopSession = await controller.injectAuthenticatedUser(request, getDesktopToken(request), "desktop");
  // `undefined` quando a conta está bloqueada: `injectAuthenticatedUser` injeta o
  // visitante anônimo, e uma sessão de aplicativo sem usuário não é sessão.
  if (!desktopSession) throw new UnauthorizedError({ message: "A sessão do aplicativo foi encerrada." });
  return next();
}

export default { getDesktopToken, authenticateDesktop };
