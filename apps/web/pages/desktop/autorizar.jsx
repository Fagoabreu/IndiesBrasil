import { Button, Heading } from "@primer/react";
import controller from "@/infra/controller";
import { UnauthorizedError } from "@/infra/errors";
import authorization from "@/models/authorization";
import { desktopAuthorizationPath, parseDesktopRequest } from "@/lib/desktop-authorization";
import styles from "./autorizar.module.css";

export default function AuthorizeDesktop({ authorizationRequest, username, error }) {
  return (
    <section className={styles.page}>
      <div className={styles.card}>
        <Heading as="h1" className={styles.title}>
          Entrar no Jogos Social Desktop
        </Heading>
        {error ? (
          <p className={styles.text}>{error}</p>
        ) : (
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

  if (req.cookies.session_id) {
    try {
      const browserSession = await controller.injectAuthenticatedUser(req, req.cookies.session_id);
      if (browserSession && authorization.can(req.context.user, "create:session") && authorization.can(req.context.user, "read:session")) {
        return { props: { authorizationRequest, username: req.context.user.username } };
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
