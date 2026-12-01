import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { ForbiddenError, TooManyRequestsError, ValidationError } from "@/infra/errors";
import authorization from "@/models/authorization";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";
import { SITE_URL } from "@/lib/seo";
import { DESKTOP_FAILURE_RATE_LIMITED, desktopFailurePath, parseDesktopRequest } from "@/lib/desktop-authorization";

/**
 * O `<form method="post">` de `/desktop/autorizar` é uma navegação: o navegador
 * pede HTML. O aplicativo nunca manda esse header — ele fala JSON com a API —,
 * então o caminho de erro dele continua sendo o contrato documentado.
 */
function wantsPage(req) {
  return (req.headers.accept ?? "").includes("text/html");
}

/**
 * Erro no clique do formulário, quando quem recebe a resposta é o navegador da
 * pessoa e não o aplicativo.
 *
 * `403`, `401` e `400` voltam para a própria página sem motivo: quem decide o
 * recado é o `getServerSideProps` dela, que já manda para o login quando não há
 * cookie válido, responde `403` quando a conta perdeu a permissão e responde
 * `400` quando o pedido não passa na validação. Repetir essa decisão aqui criaria
 * uma segunda versão dela, livre para divergir da primeira.
 *
 * `429` é o único caso que a página não teria como adivinhar — o pedido está
 * correto, só chegou cedo demais —, então viaja como motivo na URL.
 */
function onAuthorizeError(error, req, res) {
  if (!wantsPage(req)) return controller.onErrorHandler(error, req, res);

  const motive = error instanceof TooManyRequestsError ? DESKTOP_FAILURE_RATE_LIMITED : null;
  return res.redirect(303, desktopFailurePath(parseDesktopRequest(req.body ?? {}), motive));
}

export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    return next();
  })
  .post(controller.rateLimitBy({ limiter: rateLimit.limiters.desktop }), approve)
  .handler({ onNoMatch: controller.errorHandlers.onNoMatch, onError: onAuthorizeError });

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
