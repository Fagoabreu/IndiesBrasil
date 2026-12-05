import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import SeoHead from "@/components/SeoHead";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

import styles from "./jogar.module.css";

/**
 * Player de build web: `/jogos/[slug]/jogar?build=<id>`.
 *
 * A página não decide nada: ela pede o endereço em `/api/v1/builds/<id>/play`, e
 * é essa rota que checa bloqueio, `ready` e licença (`models/gameBuild.js`). Se a
 * página fizesse a conta com os dados que já tem, a regra viveria em dois lugares
 * e o `iframe` continuaria abrindo depois de uma licença ser revogada — o
 * endereço só é emitido quando alguém autoriza.
 *
 * ## O `sandbox` é o que permite hospedar isto
 *
 * O jogo é código de terceiro rodando dentro do nosso domínio. Sem `sandbox`, um
 * `<script>` no `index.html` publicado poderia ler `document.cookie` de quem
 * está logado e chamar a API com a sessão dessa pessoa — acesso à conta, não
 * apenas ao jogo. Com `sandbox` (e **sem** `allow-same-origin`) o documento tem
 * origem opaca: sem cookie, sem `localStorage`, sem acesso ao site. É por isso
 * que os arquivos do pacote são servidos por um token no caminho, e não pela
 * sessão: as requisições do jogo saem sem credencial nenhuma.
 *
 * A consequência que o jogador sente é o aviso de progresso: save local do jogo
 * (`localStorage`/`IndexedDB`) não funciona aqui — é o preço de não deixar o
 * build enxergar a sessão de ninguém.
 */
export default function JogarNoNavegador() {
  const router = useRouter();
  const { slug, build: buildId } = router.query;
  const frameRef = useRef(null);
  const [state, setState] = useState({ session: null, error: null });

  useEffect(() => {
    if (!buildId) return undefined;

    let cancelled = false;

    fetch(`/api/v1/builds/${buildId}/play`, { credentials: "include" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);

        if (cancelled) return;

        if (!response.ok) {
          setState({
            session: null,
            error: body || { message: "Não foi possível abrir o jogo.", action: "Tente de novo em instantes." },
          });
          return;
        }

        setState({ session: body, error: null });
      })
      .catch(() => {
        if (cancelled) return;

        setState({
          session: null,
          error: { message: "Não foi possível abrir o jogo.", action: "Verifique a conexão e recarregue a página." },
        });
      });

    return () => {
      cancelled = true;
    };
  }, [buildId]);

  const goFullscreen = useCallback(() => {
    frameRef.current?.requestFullscreen?.().catch(() => {});
  }, []);

  // O endereço do player é por build: sessão de outra build é sessão velha, e
  // mostrá-la enquanto a nova carrega abriria o jogo errado por um instante.
  const session = state.session && state.session.build_id === buildId ? state.session : null;
  const error = session ? null : state.error;
  const gameName = session?.game_name || "Jogo";
  const backHref = slug ? `/jogos/${slug}` : "/jogos";
  const needsLogin = error?.name === "UnauthorizedError";

  return (
    <div className={styles.page}>
      <SeoHead
        title={`Jogar ${gameName} — ${SITE_NAME}`}
        description={`Jogue ${gameName} no navegador, sem instalar nada.`}
        canonical={`${SITE_URL}${slug ? `/jogos/${slug}` : "/jogos"}`}
        // A página do jogo é a canônica: o player é um endereço de uso, com
        // token de validade curta, e não deve aparecer na busca.
        noIndex
      />

      <header className={styles.topbar}>
        <Link href={backHref} className={styles.backLink}>
          ← Voltar para {gameName}
        </Link>

        {session && (
          <button type="button" className={styles.fullscreenButton} onClick={goFullscreen}>
            Tela cheia
          </button>
        )}
      </header>

      <main className={styles.stage}>
        {!session && !error && (
          <div className={styles.notice}>
            <div className={styles.spinner} />
            <p>Preparando o jogo…</p>
          </div>
        )}

        {error && (
          <div className={styles.notice}>
            <p className={styles.noticeTitle}>{error.message}</p>
            {error.action && <p className={styles.noticeAction}>{error.action}</p>}
            <div className={styles.noticeActions}>
              {needsLogin && (
                <Link href={`/login?next=${encodeURIComponent(router.asPath)}`} className={styles.primaryLink}>
                  Entrar
                </Link>
              )}
              <Link href={backHref} className={styles.secondaryLink}>
                Ver a página do jogo
              </Link>
            </div>
          </div>
        )}

        {session && (
          <iframe
            ref={frameRef}
            className={styles.frame}
            src={session.url}
            title={`Jogar ${gameName}`}
            // Sem `allow-same-origin`: origem opaca é o que impede o build de
            // ler a sessão de quem joga (ver o comentário do componente).
            sandbox="allow-scripts allow-forms allow-pointer-lock allow-popups allow-downloads"
            allow="fullscreen; autoplay; gamepad; clipboard-write"
            referrerPolicy="no-referrer"
            allowFullScreen
          />
        )}
      </main>

      {session && (
        <footer className={styles.footer}>
          O jogo roda isolado neste espaço e não acessa sua conta. Progresso salvo pelo próprio jogo no navegador pode não ser mantido entre sessões.
        </footer>
      )}
    </div>
  );
}
