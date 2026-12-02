import { createRouter } from "next-connect";
import controller from "infra/controller";
import organization from "models/organization";
import verification from "models/verification";
import { ForbiddenError } from "infra/errors";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("update:studio"), getHandler)
  .post(controller.canRequest("update:studio"), postHandler)
  .handler(controller.errorHandlers);

/**
 * Selo "CNPJ conferido" do estúdio — pedido e acompanhamento.
 *
 * A rota fica sob o estúdio, e não num `/verifications` genérico, pelo mesmo
 * motivo de contatos e serviços: o alvo é o estúdio do endereço, e quem pede é
 * quem o administra. O gate de feature (`update:studio`) é a primeira barreira;
 * a segunda é o vínculo com o estúdio.
 */
async function assertCanManage(studio, requestUser) {
  const isAdmin = await organization.isAdmin(studio.id, requestUser.id);

  if (!isAdmin && studio.owner_id !== requestUser.id) {
    throw new ForbiddenError({
      message: "Apenas administradores do estúdio podem solicitar a conferência do CNPJ.",
    });
  }
}

/**
 * GET /api/v1/studios/[slug]/verification
 *
 * Estado interno do pedido (status, datas, motivo da decisão). Não é público:
 * `GET /api/v1/studios/[slug]` expõe apenas o booleano derivado `cnpj_verified`
 * — a nota da moderação não tem por que sair daqui.
 */
async function getHandler(request, response) {
  const { slug } = request.query;

  const studio = await organization.findBySlug(slug);
  await assertCanManage(studio, request.context.user);

  const current = await verification.findForOrg(studio.id, "cnpj");
  return response.status(200).json({ cnpj: current });
}

/**
 * POST /api/v1/studios/[slug]/verification
 *
 * Cria (ou reaproveita) o pedido pendente. A validação inteira — CNPJ válido,
 * elegibilidade, pedido repetido — está no model, porque é lá que a regra é
 * testável sem HTTP.
 */
async function postHandler(request, response) {
  const { slug } = request.query;

  const studio = await organization.findBySlug(slug);
  await assertCanManage(studio, request.context.user);

  const created = await verification.requestCnpj(studio, request.context.user.id);
  return response.status(201).json({ cnpj: created });
}
