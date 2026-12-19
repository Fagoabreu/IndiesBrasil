import { useCallback, useEffect, useRef, useState } from "react";

import styles from "./GameWebPlayer.module.css";

/**
 * Player de build web — o `iframe` que roda o jogo dentro do IndiesBrasil.
 *
 * A conta nunca é feita aqui: o componente pede o endereço em
 * `/api/v1/builds/<id>/play`, e é essa rota que checa bloqueio, `ready` e
 * licença (`models/gameBuild.js`). Se a tela decidisse sozinha, a regra viveria
 * em dois lugares e o `iframe` continuaria abrindo depois de uma licença ser
 * revogada — o endereço só é emitido quando alguém autoriza.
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
 *
 * ## Duas formas, um componente
 *
 * `variant="embed"` é a ficha do jogo (estilo itch.io): nasce fechado, e o
 * `iframe` só é montado quando a pessoa clica em **Jogar agora** — quem veio só
 * ler a descrição não baixa o pacote. `variant="page"` é `/jogos/[slug]/jogar`,
 * a tela cheia de quem escolheu jogar e o retorno do login, que já começa
 * pedindo a sessão (`autoStart`).
 */

const SANDBOX = "allow-scripts allow-forms allow-pointer-lock allow-popups allow-downloads";

const ALLOW = "fullscreen; autoplay; gamepad; clipboard-write";

const IDLE = { status: "idle", session: null, error: null };

const NETWORK_ERROR = {
  message: "Não foi possível abrir o jogo.",
  action: "Verifique a conexão e tente de novo.",
};

function initialState(autoStart) {
  return autoStart ? { status: "loading", session: null, error: null } : IDLE;
}

/** Traduz a resposta da rota de sessão para o estado do player. */
function playStateFrom(response, body, buildId) {
  if (response.ok) return { status: "ready", session: body, error: null, buildId };

  return {
    status: "error",
    session: null,
    error: body || { message: "Não foi possível abrir o jogo.", action: "Tente de novo em instantes." },
    buildId,
  };
}

function requestFullscreen(frameRef) {
  try {
    frameRef.current?.requestFullscreen?.().catch?.(() => {});
  } catch {
    // Navegador sem Fullscreen API (ou permissão negada): o jogo continua no
    // tamanho normal, que já é jogável — não vale avisar.
  }
}

/**
 * Busca a sessão de jogo e devolve estado + ações.
 *
 * `autoStart` é da **página** do player (ela existe para jogar). O cartão da
 * ficha não usa: abrir o jogo é um clique, não o carregamento da ficha.
 */
export function useWebGamePlay(buildId, { autoStart = false } = {}) {
  // O estado carrega de qual build ele fala: quando a URL/lista troca de build,
  // a sessão antiga deixa de casar e a tela volta ao convite em vez de abrir o
  // jogo errado por um instante — sem `setState` dentro de efeito.
  const [state, setState] = useState(() => ({ ...initialState(autoStart), buildId }));
  const aliveRef = useRef(true);
  // Cada carga ganha um número: resposta de uma carga antiga (build trocado,
  // jogo fechado, "Tentar de novo" apertado duas vezes) é descartada em vez de
  // reabrir o `iframe` que a pessoa acabou de fechar.
  const requestRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!buildId) return;

    const requestId = (requestRef.current += 1);

    try {
      const response = await fetch(`/api/v1/builds/${buildId}/play`, { credentials: "include" });
      const body = await response.json().catch(() => null);

      if (!aliveRef.current || requestId !== requestRef.current) return;

      setState(playStateFrom(response, body, buildId));
    } catch {
      if (!aliveRef.current || requestId !== requestRef.current) return;

      setState({ status: "error", session: null, error: NETWORK_ERROR, buildId });
    }
  }, [buildId]);

  const play = useCallback(() => {
    if (!buildId) return;

    setState({ status: "loading", session: null, error: null, buildId });
    load();
  }, [buildId, load]);

  const close = useCallback(() => {
    requestRef.current += 1;
    setState({ ...IDLE, buildId });
  }, [buildId]);

  // Na página do player, abrir o jogo é o que a rota faz: dispara a sessão
  // quando o build chega na URL (o estado inicial dela já é "loading"). O
  // cartão da ficha não entra aqui — lá quem manda é o clique em "Jogar agora".
  // O `fetch` fica inline (e não em `load`) porque a regra
  // `react-hooks/set-state-in-effect` barra `setState` alcançável do efeito.
  useEffect(() => {
    if (!autoStart || !buildId) return undefined;

    let cancelled = false;
    const requestId = (requestRef.current += 1);

    fetch(`/api/v1/builds/${buildId}/play`, { credentials: "include" })
      .then((response) =>
        response
          .json()
          .catch(() => null)
          .then((body) => ({ response, body })),
      )
      .then(({ response, body }) => {
        if (cancelled || requestId !== requestRef.current) return;
        setState(playStateFrom(response, body, buildId));
      })
      .catch(() => {
        if (cancelled || requestId !== requestRef.current) return;
        setState({ status: "error", session: null, error: NETWORK_ERROR, buildId });
      });

    return () => {
      cancelled = true;
    };
  }, [autoStart, buildId]);

  return { state: state.buildId === buildId ? state : initialState(autoStart), play, close };
}

/**
 * Parte visual, sem estado. Existe separada para ser testável com
 * `renderToStaticMarkup` (o projeto não tem `@testing-library/react`) e para a
 * página do player reaproveitar o mesmo desenho com o estado dela.
 *
 * Props:
 *   state        — `{ status, session, error }` (vem de `useWebGamePlay`)
 *   gameName     — nome exibido na barra e no título do `iframe`
 *   loginNext    — caminho para onde voltar depois do login
 *   variant      — "embed" (ficha) | "page" (tela cheia)
 *   frameRef     — ref do `iframe`, quando quem chama tem o botão de tela cheia
 *   onPlay       — abre o jogo (busca a sessão)
 *   onClose      — desmonta o jogo e volta ao convite
 *   onFullscreen — tela cheia (só no cartão; na página o botão fica na barra)
 */
export function WebGamePlayerView({ state, gameName = "Jogo", loginNext, variant = "embed", frameRef, onPlay, onClose, onFullscreen, className }) {
  const isPage = variant === "page";
  const status = state?.status ?? "idle";
  const session = status === "ready" ? state.session : null;
  const error = status === "error" ? state.error : null;
  const needsLogin = error?.name === "UnauthorizedError";
  const loginHref = `/login?next=${encodeURIComponent(loginNext || "/jogos")}`;
  const rootClass = [styles.player, isPage ? styles.playerPage : styles.playerEmbed, className].filter(Boolean).join(" ");
  const stageClass = isPage ? styles.stagePage : styles.stageEmbed;
  const frameClass = isPage ? styles.framePage : styles.frameEmbed;
  const displayName = session?.game_name || gameName;

  if (session) {
    return (
      <div className={rootClass}>
        {!isPage && (
          <div className={styles.toolbar}>
            <span className={styles.toolbarTitle}>{displayName}</span>
            <div className={styles.toolbarActions}>
              <button type="button" className={styles.toolButton} onClick={onFullscreen}>
                Tela cheia
              </button>
              <button type="button" className={styles.toolButton} onClick={onClose}>
                Fechar
              </button>
            </div>
          </div>
        )}

        <iframe
          ref={frameRef}
          className={frameClass}
          src={session.url}
          title={`Jogar ${displayName}`}
          // Sem `allow-same-origin`: origem opaca é o que impede o build de
          // ler a sessão de quem joga (ver o comentário do módulo).
          sandbox={SANDBOX}
          allow={ALLOW}
          referrerPolicy="no-referrer"
          allowFullScreen
        />

        <p className={isPage ? styles.footerNote : styles.frameNote}>
          O jogo roda isolado neste espaço e não acessa sua conta. Progresso salvo pelo próprio jogo no navegador pode não ser mantido entre sessões.
        </p>
      </div>
    );
  }

  return (
    <div className={rootClass}>
      <div className={stageClass}>
        {status === "idle" && (
          <>
            <p className={styles.teaserTitle}>{displayName}</p>
            <p className={styles.teaserHint}>Roda direto no navegador, sem instalar nada.</p>
            <button type="button" className={styles.playNowButton} onClick={onPlay}>
              Jogar agora
            </button>
          </>
        )}

        {status === "loading" && (
          <>
            <div className={styles.spinner} />
            <p>Preparando o jogo…</p>
          </>
        )}

        {status === "error" && error && (
          <>
            <p className={styles.noticeTitle}>{error.message}</p>
            {error.action && <p className={styles.noticeAction}>{error.action}</p>}
            <div className={styles.noticeActions}>
              {needsLogin && (
                <a href={loginHref} className={styles.primaryLink}>
                  Entrar
                </a>
              )}
              <button type="button" className={styles.secondaryButton} onClick={onPlay}>
                Tentar de novo
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Cartão embutido da ficha do jogo (estilo itch.io).
 *
 * O `iframe` nasce fechado: o clique em **Jogar agora** é o que pede a sessão e
 * monta o jogo. Assim a ficha de quem só quer ler a descrição não paga o custo
 * de abrir o pacote web.
 */
export default function GameWebPlayer({ buildId, gameName, loginNext, variant = "embed", frameRef, className }) {
  const internalFrameRef = useRef(null);
  const activeFrameRef = frameRef || internalFrameRef;
  const { state, play, close } = useWebGamePlay(buildId);

  const goFullscreen = useCallback(() => requestFullscreen(activeFrameRef), [activeFrameRef]);

  return (
    <WebGamePlayerView
      state={state}
      gameName={gameName}
      loginNext={loginNext}
      variant={variant}
      frameRef={activeFrameRef}
      onPlay={play}
      onClose={close}
      onFullscreen={goFullscreen}
      className={className}
    />
  );
}
