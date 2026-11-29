import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { UnauthorizedError, ValidationError } from "@/infra/errors";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";

const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const codePattern = /^[A-Za-z0-9_-]{43}$/;

export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    return next();
  })
  .post(controller.rateLimitBy({ limiter: rateLimit.limiters.write }), exchange)
  .get(read)
  .delete(revoke)
  .handler({
    ...controller.errorHandlers,
    onError(error, req, res) {
      if (error instanceof UnauthorizedError) return res.status(401).json(error);
      return controller.onErrorHandler(error, req, res);
    },
  });

async function exchange(req, res) {
  const { code, code_verifier, redirect_uri } = req.body ?? {};
  if (
    typeof code !== "string" ||
    !codePattern.test(code) ||
    typeof code_verifier !== "string" ||
    !verifierPattern.test(code_verifier) ||
    typeof redirect_uri !== "string" ||
    redirect_uri.length > 64
  ) {
    throw new ValidationError({ message: "Código de autorização inválido." });
  }

  const desktopSession = await session.exchangeDesktopCode(code, code_verifier, redirect_uri);
  return res.status(201).json({ access_token: desktopSession.token, expires_at: desktopSession.expires_at });
}

function getToken(req) {
  const token = /^Bearer ([a-f0-9]{96})$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) throw new UnauthorizedError({ message: "Entre no aplicativo para continuar." });
  return token;
}

async function read(req, res) {
  const desktopSession = await controller.injectAuthenticatedUser(req, getToken(req), "desktop");
  if (!desktopSession) throw new UnauthorizedError({ message: "A sessão do aplicativo foi encerrada." });
  await controller.canRequest("read:session")(req, res, () => {});
  const { id, username } = req.context.user;
  return res.status(200).json({ id, username });
}

async function revoke(req, res) {
  await session.revokeDesktopSession(getToken(req));
  return res.status(204).end();
}
