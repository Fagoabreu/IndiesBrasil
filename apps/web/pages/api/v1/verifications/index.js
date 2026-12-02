import { createRouter } from "next-connect";
import controller from "infra/controller";
import verification from "models/verification";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("read:admin"), getHandler)
  .handler(controller.errorHandlers);

/**
 * GET /api/v1/verifications?status=pending
 *
 * Fila de decisão do administrador. `status` desconhecido responde 400 — cair
 * no `pending` faria `?status=aprovado` parecer que a fila está vazia.
 *
 * O pedido em si não passa por aqui: quem solicita é o estúdio, em
 * `POST /api/v1/studios/[slug]/verification`. Esta rota é só a bancada do
 * admin, para não haver dois caminhos de escrita com regras diferentes.
 */
async function getHandler(request, response) {
  const status = typeof request.query.status === "string" ? request.query.status.trim() : "pending";

  const verifications = await verification.findAll({ status });
  return response.status(200).json(verifications);
}
