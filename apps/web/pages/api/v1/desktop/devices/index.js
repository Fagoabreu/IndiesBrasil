import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import session from "@/models/session";
import rateLimit from "@/lib/rate-limit";

/**
 * Dispositivos do aplicativo — "onde esta conta está logada".
 *
 * ## Por que na web e com cookie
 *
 * Quem responde essa pergunta é a pessoa desconfiada, e ela chega pelo navegador,
 * não pelo aplicativo (que pode ser justamente o que está na mão de outra
 * pessoa). Autenticar por cookie também evita a circularidade de encerrar a
 * própria sessão com a credencial que se quer encerrar: o `DELETE` derruba o
 * dispositivo, não o navegador que pediu.
 *
 * A rota é `no-store` porque a resposta muda a cada login e não pode ficar em
 * cache de navegador ou de proxy.
 */
export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    return next();
  })
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:session"), list)
  .delete(controller.rateLimitBy({ limiter: rateLimit.limiters.write }), controller.canRequest("update:user"), revokeAll)
  .handler(controller.errorHandlers);

async function list(req, res) {
  const devices = await session.findDesktopDevicesByUserId(req.context.user.id);
  return res.status(200).json(devices);
}

/**
 * "Sair de todos os outros": encerra cada dispositivo do usuário.
 *
 * Devolve a contagem em vez de `204` porque a tela precisa dizer alguma coisa —
 * "encerrado" sem número não distingue "havia três" de "não havia nenhum", e é
 * essa diferença que faz a pessoa repetir a ação achando que falhou.
 */
async function revokeAll(req, res) {
  const revoked = await session.revokeAllDesktopDevices(req.context.user.id);
  return res.status(200).json({ revoked });
}
