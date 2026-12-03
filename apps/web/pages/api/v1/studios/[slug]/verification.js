import { createRouter } from "next-connect";
import controller from "infra/controller";
import { ForbiddenError, ValidationError } from "infra/errors";
import organization from "models/organization";
import verification from "models/verification";

export default createRouter()
  .use(controller.injectAnonymousOrUser)
  .get(controller.canRequest("update:studio"), getHandler)
  .post(controller.canRequest("update:studio"), postHandler)
  .handler(controller.errorHandlers);

/**
 * Selos do estúdio — pedido e acompanhamento.
 *
 * A rota fica sob o estúdio, e não num `/verifications` genérico, pelo mesmo
 * motivo de contatos e serviços: o alvo é o estúdio do endereço, e quem pede é
 * quem o administra. O gate de feature (`update:studio`) é a primeira barreira;
 * a segunda é o vínculo com o estúdio.
 *
 * Dois selos, um endereço: **CNPJ conferido** (decisão humana na fila do admin)
 * e **Domínio verificado** (desafio `TXT` conferido na hora). O `kind` do corpo
 * escolhe qual, e os dois aparecem separados na resposta porque são perguntas
 * diferentes — juntá-los faria a tela não conseguir dizer o que falta.
 */
async function assertCanManage(studio, requestUser) {
  const isAdmin = await organization.isAdmin(studio.id, requestUser.id);

  if (!isAdmin && studio.owner_id !== requestUser.id) {
    throw new ForbiddenError({
      message: "Apenas administradores do estúdio podem solicitar e acompanhar os selos.",
    });
  }
}

/**
 * GET /api/v1/studios/[slug]/verification
 *
 * Estado interno dos pedidos (status, datas, desafio, motivo da decisão). Não é
 * público: `GET /api/v1/studios/[slug]` expõe apenas os booleanos derivados
 * `cnpj_verified` e `domain_verified` — a nota da moderação não tem por que sair
 * daqui.
 */
async function getHandler(request, response) {
  const { slug } = request.query;

  const studio = await organization.findBySlug(slug);
  await assertCanManage(studio, request.context.user);

  const [cnpj, siteDomain] = await Promise.all([verification.findForOrg(studio.id, "cnpj"), verification.findForOrg(studio.id, "site_domain")]);

  return response.status(200).json({ cnpj, site_domain: siteDomain });
}

/**
 * POST /api/v1/studios/[slug]/verification
 *
 * Corpo opcional:
 *   `{}` / `{ kind: "cnpj" }` — pede a conferência do CNPJ (nasce pendente);
 *   `{ kind: "site_domain" }` — gera o desafio `TXT` do site declarado;
 *   `{ kind: "site_domain", check: true }` — lê o DNS e, se o token estiver
 *   publicado, concede o selo na hora.
 *
 * A validação inteira — CNPJ válido, elegibilidade, domínio verificável,
 * idempotência — está no model, porque é lá que a regra é testável sem HTTP.
 */
async function postHandler(request, response) {
  const { slug } = request.query;

  const studio = await organization.findBySlug(slug);
  await assertCanManage(studio, request.context.user);

  const kind = request.body?.kind ?? "cnpj";

  if (kind !== "cnpj" && kind !== "site_domain") {
    throw new ValidationError({
      message: `Tipo de selo desconhecido: "${kind}".`,
      action: 'Use `kind: "cnpj"` ou `kind: "site_domain"`.',
    });
  }

  if (kind === "site_domain") {
    if (request.body?.check === true) {
      const checked = await verification.checkDomain(studio, request.context.user.id);
      return response.status(200).json({ site_domain: checked });
    }

    const created = await verification.requestDomain(studio, request.context.user.id);
    return response.status(201).json({ site_domain: created });
  }

  const created = await verification.requestCnpj(studio, request.context.user.id);
  return response.status(201).json({ cnpj: created });
}
