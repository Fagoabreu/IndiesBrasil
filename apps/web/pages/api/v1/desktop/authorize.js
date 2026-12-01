import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { ForbiddenError, ValidationError } from "@/infra/errors";
import authorization from "@/models/authorization";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";
import { SITE_URL } from "@/lib/seo";
import { parseDesktopRequest } from "@/lib/desktop-authorization";

export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    return next();
  })
  .post(controller.rateLimitBy({ limiter: rateLimit.limiters.desktop }), approve)
  .handler(controller.errorHandlers);

async function approve(req, res) {
  const origin = req.headers.origin;
  const local = process.env.NODE_ENV !== "production" && ["http://localhost:3000", "http://127.0.0.1:3000"].includes(origin);
  if (origin !== new URL(SITE_URL).origin && !local) {
    throw new ForbiddenError({ message: "Origem inválida para autorizar o aplicativo." });
  }
  const request = parseDesktopRequest(req.body ?? {});
  if (!request) throw new ValidationError({ message: "Solicitação inválida. Inicie novamente no aplicativo." });

  const browserSession = req.cookies.session_id && (await controller.injectAuthenticatedUser(req, req.cookies.session_id));
  if (!browserSession || !authorization.can(req.context.user, "read:session") || !authorization.can(req.context.user, "create:session")) {
    throw new ForbiddenError({ message: "Entre com uma conta autorizada para continuar." });
  }

  const code = await session.issueDesktopCode(browserSession.id, request);
  const callback = new URL(request.redirect_uri);
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", request.state);
  return res.redirect(303, callback.href);
}
