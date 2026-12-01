import { createRouter } from "next-connect";
import controller from "@/infra/controller";
import { authenticateDesktop } from "@/infra/desktop-auth";
import { ForbiddenError } from "@/infra/errors";
import authorization from "@/models/authorization";
import course from "@/models/course";
import game from "@/models/game";

/**
 * `GET /api/v1/desktop/library` — o que a pessoa já escolheu, no aplicativo.
 *
 * O catálogo responde "o que existe"; esta rota responde "o que é meu". São duas
 * listas porque são duas coisas diferentes na cabeça de quem usa: jogo que eu
 * acompanho e curso em que eu me inscrevi. Juntar num array só obrigaria a tela a
 * distinguir os dois tipos por campo, e um jogo e um curso não compartilham nem
 * o nome do campo de título (`name` contra `title`).
 *
 * Lê por Bearer do aplicativo, e não por cookie: quem pede é a janela logada, e
 * reaproveitar o cookie da web daria à sessão de 8 horas do aplicativo uma
 * credencial que ela não deveria ter.
 *
 * `no-store` porque a resposta é diferente por usuário e muda a cada follow ou
 * inscrição.
 */
export default createRouter()
  .use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    return next();
  })
  .get(authenticateDesktop, controller.canRequest("read:session"), library)
  .handler(controller.errorHandlers);

/**
 * As duas listas são filtradas por permissão, não exigidas em conjunto.
 *
 * `canRequest` recusaria a rota inteira se uma das duas features faltasse — e aí
 * quem perdesse `read:course:enrollment` perderia também os jogos que segue, sem
 * nada na tela explicando por quê. Quem não pode ver nenhuma das duas recebe
 * `403`, que é o caso em que a resposta não teria conteúdo nenhum.
 */
async function library(req, res) {
  const user = req.context.user;
  const readsGames = authorization.can(user, "read:game:follow");
  const readsCourses = authorization.can(user, "read:course:enrollment");

  if (!readsGames && !readsCourses) {
    throw new ForbiddenError({
      message: "Você não possui permissão para ver a sua biblioteca.",
      action: "Verifique se o seu usuário possui as features 'read:game:follow' e 'read:course:enrollment'.",
    });
  }

  const [games, courses] = await Promise.all([
    readsGames ? game.findFollowedBy(user.id) : [],
    readsCourses ? course.getEnrolledCourses(user.id) : [],
  ]);

  return res.status(200).json({ games, courses });
}
