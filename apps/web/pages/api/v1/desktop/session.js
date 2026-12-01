import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { authenticateDesktop, getDesktopToken } from "@/infra/desktop-auth";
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
  .post(controller.rateLimitBy({ limiter: rateLimit.limiters.desktop }), exchange)
  .get(authenticateDesktop, controller.canRequest("read:session"), read)
  .delete(revoke)
  .handler({
    ...controller.errorHandlers,
    onError(error, req, res) {
      if (error instanceof UnauthorizedError) return res.status(401).json(error);
      return controller.onErrorHandler(error, req, res);
    },
  });

async function exchange(req, res) {
  const { code, code_verifier, redirect_uri, device } = req.body ?? {};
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

  const desktopSession = await session.exchangeDesktopCode(code, code_verifier, redirect_uri, parseDevice(device));
  return res.status(201).json({
    access_token: desktopSession.access_token,
    expires_at: desktopSession.expires_at,
    refresh_token: desktopSession.refresh_token,
    refresh_expires_at: desktopSession.refresh_expires_at,
  });
}

/**
 * Dispositivo que está entrando, quando informado.
 *
 * Opcional para que uma versão antiga do aplicativo continue funcionando: o que
 * ela não manda, o model preenche com um nome genérico. Mas quando o campo vem,
 * ele precisa vir **completo e curto** — aceitar `device: "meu pc"` ou um nome
 * de 10 kB seria transformar validação em sugestão.
 */
function parseDevice(device) {
  if (device === undefined || device === null) return undefined;

  const isShortText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
  const valid = typeof device === "object" && !Array.isArray(device) && isShortText(device.name, 60) && isShortText(device.platform, 40);
  if (!valid) throw new ValidationError({ message: "Identificação do dispositivo inválida." });

  return { name: device.name, platform: device.platform };
}

/**
 * `GET /api/v1/desktop/session` — "quem está logado neste aplicativo".
 *
 * A leitura também é o batimento do dispositivo: é o único sinal de que a janela
 * está aberta, e é dele que sai o "visto por último" da tela de dispositivos. A
 * escrita é limitada no model (a cada cinco minutos, no máximo), então a
 * confirmação que o aplicativo faz a cada minuto não vira um `UPDATE` por
 * minuto.
 */
async function read(req, res) {
  const { id, username } = req.context.user;
  await session.touchDesktopDevice(getDesktopToken(req));
  return res.status(200).json({ id, username });
}

async function revoke(req, res) {
  await session.revokeDesktopSession(getDesktopToken(req));
  return res.status(204).end();
}
