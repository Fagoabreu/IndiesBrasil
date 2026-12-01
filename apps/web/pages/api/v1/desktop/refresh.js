import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { UnauthorizedError, ValidationError } from "@/infra/errors";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";

/**
 * `POST /api/v1/desktop/refresh` — renova a sessão do aplicativo sem pedir login.
 *
 * ## Por que existe
 *
 * O token de acesso do aplicativo dura **1 hora**: ele fica no cofre do sistema
 * operacional, onde qualquer processo do usuário consegue lê-lo, então a janela
 * precisa ser curta. A sessão em si continua com as 8 horas de sempre. Este
 * endpoint é o que permite as duas coisas ao mesmo tempo — o token curto é
 * trocado por um par novo enquanto a sessão viver.
 *
 * ## Sem `Authorization`
 *
 * O token de renovação vai no corpo, não no cabeçalho, e é isso que diferencia
 * este pedido dos demais: o token de acesso pode estar vencido (é o caso normal
 * aqui — a pessoa abre o aplicativo depois de uma hora), então exigir um
 * `Bearer` válido tornaria a rota inútil.
 *
 * ## 401 é estado, não erro de digitação
 *
 * Token desconhecido, vencido, já usado ou de sessão encerrada respondem todos
 * `401` com a mesma mensagem: quem recebe isso sabe que precisa autenticar de
 * novo, e não há nada a diferenciar para quem está de fora. O caso de token já
 * usado ainda derruba o dispositivo inteiro no model — dois pedidos com o mesmo
 * token significam que existe uma cópia dele.
 */
const refreshTokenPattern = /^[a-f0-9]{96}$/;

export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    return next();
  })
  .post(controller.rateLimitBy({ limiter: rateLimit.limiters.desktop }), rotate)
  .handler({
    ...controller.errorHandlers,
    onError(error, req, res) {
      if (error instanceof UnauthorizedError) return res.status(401).json(error);
      return controller.onErrorHandler(error, req, res);
    },
  });

async function rotate(req, res) {
  const { refresh_token } = req.body ?? {};
  if (typeof refresh_token !== "string" || !refreshTokenPattern.test(refresh_token)) {
    throw new ValidationError({ message: "Token de renovação inválido." });
  }

  const renewed = await session.rotateDesktopRefreshToken(refresh_token);
  return res.status(200).json({
    access_token: renewed.access_token,
    expires_at: renewed.expires_at,
    refresh_token: renewed.refresh_token,
    refresh_expires_at: renewed.refresh_expires_at,
  });
}
