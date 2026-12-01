import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { NotFoundError } from "@/infra/errors";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";

/**
 * `DELETE /api/v1/desktop/devices/:id` — encerra **um** dispositivo.
 *
 * É a ação que a tela oferece quando a pessoa reconhece todos os dispositivos
 * menos um. Diferente de `DELETE /desktop/session` (que encerra a sessão que
 * apresentou o token), aqui quem manda é o cookie web: o dispositivo encerrado
 * pode ser justamente aquele em que se está logado no aplicativo.
 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    return next();
  })
  .use(controller.injectAnonymousOrUser)
  .delete(controller.rateLimitBy({ limiter: rateLimit.limiters.write }), controller.canRequest("update:user"), revoke)
  .handler(controller.errorHandlers);

async function revoke(req, res) {
  const { id } = req.query;

  // O `cast` para `uuid` no banco estoura com um id fora do formato, e 500 é a
  // resposta errada para um endereço digitado à mão: não existe dispositivo ali.
  if (!uuidPattern.test(id ?? "")) throw deviceNotFound();

  const revoked = await session.revokeDesktopDevice(req.context.user.id, id);
  // "De outro usuário" e "não existe" respondem igual: distinguir contaria a
  // quem tentou que aquele id existe.
  if (!revoked) throw deviceNotFound();

  return res.status(204).end();
}

function deviceNotFound() {
  return new NotFoundError({
    message: "O dispositivo informado não foi encontrado.",
    action: "Atualize a página e verifique a lista de dispositivos conectados.",
  });
}
