import { Button, Flash, Heading } from "@primer/react";
import controller from "@/infra/controller";
import { UnauthorizedError } from "@/infra/errors";
import authorization from "@/models/authorization";
import { DESKTOP_FAILURE_RATE_LIMITED, desktopAuthorizationPath, parseDesktopRequest } from "@/lib/desktop-authorization";
import styles from "./autorizar.module.css";

/**
 * Recados que o `POST` devolve na URL (`?motivo=…`) quando o clique não vale.
 *
 * Mapa fixo, e não texto vindo da query: a única coisa que o servidor manda é a
 * chave. Um motivo desconhecido — link antigo, URL escrita à mão — não mostra
 * nada em vez de mostrar o que quer que esteja escrito ali.
 */
const NOTICES = {
  [DESKTOP_FAILURE_RATE_LIMITED]: "Muitas tentativas em pouco tempo. Aguarde alguns minutos antes de autorizar de novo.",
};

export default function AuthorizeDesktop({ authorizationRequest, username, error, notice }) {
  return (
    <section className={styles.page}>
      <div className={styles.card}>
        <Heading as="h1" className={styles.title}>
          Entrar no Jogos Social Desktop
        </Heading>
        {error ? (
          <p className={styles.text}>{error}</p>
        ) : (
          <>
            {notice && (
              <Flash variant="warning" className={styles.notice}>
                {notice}
              </Flash>
            )}
            <form method="post" action="/api/v1/desktop/authorize">
              <p className={styles.text}>
                Você está entrando como <strong>{username}</strong>. Confirme se iniciou o login no aplicativo.
              </p>
              {Object.entries(authorizationRequest).map(([name, value]) => (
                <input key={name} type="hidden" name={name} value={value} />
              ))}
              <Button type="submit" variant="primary">
                Autorizar aplicativo
              </Button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}

export async function getServerSideProps({ req, res, query }) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  // Endereço de fluxo, não de conteúdo: não tem nada que aparecer no índice de
  // busca, e uma URL de autorização em resultados de pesquisa é exatamente o
  // tipo de página que faz o utilizador desconfiar do site.
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  const authorizationRequest = parseDesktopRequest(query);
  if (!authorizationRequest) {
    res.statusCode = 400;
    return { props: { error: "Solicitação inválida. Inicie novamente no aplicativo." } };
  }

  // `?motivo=` só aparece quando o `POST` do próprio formulário devolveu o
  // navegador para cá; a página nunca acrescenta o parâmetro sozinha.
  const notice = NOTICES[query.motivo] ?? null;

  if (req.cookies.session_id) {
    try {
      const browserSession = await controller.injectAuthenticatedUser(req, req.cookies.session_id);
      if (browserSession && authorization.can(req.context.user, "create:session") && authorization.can(req.context.user, "read:session")) {
        return { props: { authorizationRequest, username: req.context.user.username, notice } };
      }
      res.statusCode = 403;
      return { props: { error: "Esta conta não pode autorizar o aplicativo." } };
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) throw error;
      controller.clearSessionCookie(res);
    }
  }

  const returnTo = encodeURIComponent(desktopAuthorizationPath(authorizationRequest));
  return { redirect: { destination: `/login?desktopReturn=${returnTo}`, permanent: false } };
}
