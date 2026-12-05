import { createRouter } from "next-connect";
import controller from "infra/controller";
import verification from "models/verification";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .patch(controller.canRequest("read:admin"), patchHandler)
  .handler(controller.errorHandlers);

/**
 * PATCH /api/v1/verifications/[id]
 *
 * Body:
 *   `{ status: "approved" | "rejected", note }` — decide um pedido pendente;
 *   `{ action: "revoke", note }` — desfaz um selo concedido.
 *
 * `note` é obrigatório nos dois caminhos: é o registro que permite explicar a
 * decisão depois (a moderação recebe "por que este estúdio tem/não tem selo?").
 *
 * Aprovar **reconfere** o CNPJ atual do estúdio antes de gravar — se o número
 * mudou depois do pedido, a resposta é 400 pedindo nova solicitação.
 */
async function patchHandler(request, response) {
  const { id } = request.query;
  const reviewerId = request.context.user.id;

  const updated =
    request.body?.action === "revoke"
      ? await verification.revoke(id, request.body, reviewerId)
      : await verification.review(id, request.body, reviewerId);

  return response.status(200).json(updated);
}
