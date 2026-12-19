import { useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import SeoHead from "@/components/SeoHead";
import { WebGamePlayerView, useWebGamePlay } from "@/components/GameWebPlayer/GameWebPlayer";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

import styles from "./jogar.module.css";

/**
 * Player de build web: `/jogos/[slug]/jogar?build=<id>`.
 *
 * A página é só a moldura de tela cheia: o estado (convite, carregando, erro,
 * `iframe`) vem do `GameWebPlayer`, o mesmo componente que a ficha do jogo usa
 * no cartão embutido. Nenhuma regra de licença mora aqui — quem autoriza é
 * `/api/v1/builds/<id>/play`, via `models/gameBuild.js`.
 *
 * `autoStart` é a diferença entre as duas formas: nesta página o jogo abre
 * sozinho (a pessoa clicou em "Jogar no navegador" para chegar aqui); na ficha,
 * o `iframe` só monta depois do clique em "Jogar agora".
 */
export default function JogarNoNavegador() {
  const router = useRouter();
  const { slug, build: buildId } = router.query;
  const frameRef = useRef(null);
  const { state, play } = useWebGamePlay(buildId, { autoStart: true });

  const session = state.status === "ready" ? state.session : null;
  const gameName = session?.game_name || "Jogo";
  const backHref = slug ? `/jogos/${slug}` : "/jogos";

  const goFullscreen = useCallback(() => {
    try {
      frameRef.current?.requestFullscreen?.().catch?.(() => {});
    } catch {
      // Navegador sem Fullscreen API: o jogo continua na página.
    }
  }, []);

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
        <WebGamePlayerView state={state} gameName={gameName} loginNext={router.asPath} variant="page" frameRef={frameRef} onPlay={play} />
      </main>
    </div>
  );
}
