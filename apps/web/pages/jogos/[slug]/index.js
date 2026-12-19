import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import Image from "next/image";
import { useUser } from "@/context/UserContext";
import SeoHead from "@/components/SeoHead";
import ContentRatingBadge from "@/components/ContentRatingBadge";
import AiUsageBadge from "@/components/AiUsageBadge";
import GameMediaPlayer from "@/components/GameMedia/GameMediaPlayer";
import GameWebPlayer from "@/components/GameWebPlayer/GameWebPlayer";
import GameReviews from "@/components/GameReviews/GameReviews";
import ContentEngagement from "@/components/ContentEngagement/ContentEngagement";
import IconSvg from "@/components/IconSvg/IconSvg";
import PressKitButton from "@/components/PressKit/PressKitButton";
import GooglePlayCard from "@/components/StoreLinks/GooglePlayCard";
import { ogImageSizeFromPreset, SITE_NAME, SITE_URL } from "@/lib/seo";
import { formatAiLevelName } from "@/lib/ai-usage";
import { formatDateBR } from "@/lib/dateFormat";
import { formatBytesPtBr } from "@/lib/bytes";
import { BUILD_ACCESS, BUILD_KINDS, BUILD_STATUS, buildPlatformLabel } from "@/lib/gameBuilds";
import { googlePlayPackageId, storeCtaLabel } from "@/lib/storeLinks";
import { breadcrumbList, graph, videoGame } from "@/lib/structured-data";

import styles from "./game.module.css";

const STAGES = {
  concept: "Conceito",
  prototype: "Protótipo",
  alpha: "Alpha",
  beta: "Beta",
  early_access: "Acesso Antecipado",
  released: "Lançado",
  cancelled: "Cancelado",
};

const PLATFORM_ICONS = {
  windows: "🖥️",
  macos: "🍎",
  linux: "🐧",
  ps5: "🎮",
  ps4: "🎮",
  xbox_series: "🎮",
  xbox_one: "🎮",
  switch: "🕹️",
  ios: "📱",
  android: "📱",
  browser: "🌐",
};

const PLATFORM_LABELS = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  ps5: "PS5",
  ps4: "PS4",
  xbox_series: "Xbox Series",
  xbox_one: "Xbox One",
  switch: "Switch",
  ios: "iOS",
  android: "Android",
  browser: "Navegador",
};

// Logotipos das lojas — mesmo padrão dos contatos
// (`contact_type.icon_img` -> /public/images/contacts/<slug>.svg).
const STORE_LOGO_SLUGS = {
  steam: "steam",
  "itch.io": "itchdotio",
};

function getStoreLogoSrc(storeName) {
  if (!storeName) return null;
  const slug = STORE_LOGO_SLUGS[String(storeName).trim().toLowerCase()];
  return slug ? `/images/contacts/${slug}.svg` : null;
}

/** URL da página do jogo na itch.io, quando houver (metadados da loja). */
function getItchStoreUrl(storePages) {
  if (!Array.isArray(storePages)) return null;

  const page = storePages.find((sp) => {
    if (!sp?.page_url) return false;
    try {
      const { hostname } = new URL(sp.page_url);
      return hostname === "itch.io" || hostname.endsWith(".itch.io");
    } catch {
      return false;
    }
  });

  return page?.page_url ?? null;
}

export async function getServerSideProps(context) {
  const { slug } = context.params;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://jogos.social.br";

  // Mesmo gate da rota `/api/v1/games/[slug]`: `getServerSideProps` não passa
  // pelo middleware (`controller.canRequest`), então consulta a mesma lista do
  // controller (ver `infra/controller.js`). Negado vira 404, e não 403 — o
  // projeto já prefere não confirmar a existência do que o visitante não pode
  // ver (ver `models/conversation.js`).
  const { anonymousCan } = await import("@/infra/controller");
  if (!anonymousCan("read:game")) return { notFound: true };

  try {
    const game = (await import("@/models/game")).default;
    const gameData = await game.findBySlug(slug);
    // Jogo inexistente é **404 de verdade**. Antes a página respondia 200 com a
    // casca e o cliente redirecionava para /jogos — o Google registrava isso
    // como "Página com redirecionamento" e o endereço não era indexado.
    if (!gameData) return { notFound: true };

    // node-pg retorna TIMESTAMP como Date — Next.js não serializa.
    const serialized = JSON.parse(JSON.stringify(gameData));

    return { props: { initialGame: serialized, siteUrl } };
  } catch (error) {
    // `findBySlug` **lança** `NotFoundError` (jogo inexistente ou bloqueado pela
    // moderação). Engolir isso no catch era o que fazia a página responder 200
    // com a casca e redirecionar no cliente — "Página com redirecionamento" no
    // Search Console. Só falha de infraestrutura mantém a casca.
    if (error?.name === "NotFoundError") return { notFound: true };
    return { props: { initialGame: null, siteUrl } };
  }
}

export default function GamePage({ initialGame, siteUrl }) {
  const router = useRouter();
  const { slug } = router.query;
  const { user, loadingUser } = useUser();

  const [gameData, setGameData] = useState(initialGame ?? null);
  const [loading, setLoading] = useState(!initialGame);
  const [following, setFollowing] = useState(false);
  const [followLoading, setFollowLoading] = useState(false);
  const [websitePreview, setWebsitePreview] = useState(null); // {url, data} | null
  const displayPreview = websitePreview && websitePreview.url === gameData?.website_url ? websitePreview.data : null;

  // Widget da itch.io: a URL da loja não inclui o id numérico do widget, então
  // ele é resolvido no servidor (/api/v1/itch-widget) a partir dos metadados.
  const [itchWidget, setItchWidget] = useState(null); // {storeUrl, embedUrl} | null
  const itchStoreUrl = getItchStoreUrl(gameData?.store_pages);
  const displayItchEmbedUrl = itchWidget && itchWidget.storeUrl === itchStoreUrl ? itchWidget.embedUrl : null;
  const [activeTab, setActiveTab] = useState("overview");
  const [analisesList, setAnalisesList] = useState(null); // {gameId, data} | null
  // Arquivos publicados pelo estúdio. A rota devolve só `ready` para quem não
  // administra o jogo — o `status` continua na lista porque o dono, olhando a
  // própria página, vê o envio em curso.
  const [builds, setBuilds] = useState([]);
  const displayAnalisesList = analisesList && analisesList.gameId === gameData?.id ? analisesList.data : null;
  const analisesLoading = displayAnalisesList === null && !!gameData?.id;

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/v1/games/${slug}`, {
          credentials: "include",
        });

        // Só 404 justifica sair da página, e só quando o SSR não entregou nada.
        // Qualquer outra falha (429, 500, rede) antes mandava para /jogos e
        // transformava uma página válida em redirecionamento — era o que o
        // Search Console reportava. Agora o conteúdo do SSR permanece.
        if (res.status === 404 && !initialGame) {
          router.replace("/jogos");
          return;
        }
        if (!res.ok) return;

        const data = await res.json();
        if (!cancelled) {
          setGameData(data);
          setFollowing(data.viewer?.isFollowing ?? false);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, router, initialGame]);

  useEffect(() => {
    if (!gameData?.website_url) return;
    const url = gameData.website_url;
    let cancelled = false;
    fetch(`/api/v1/link-preview?url=${encodeURIComponent(url)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setWebsitePreview({ url, data });
      })
      .catch(() => {
        if (!cancelled) setWebsitePreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [gameData?.website_url]);

  useEffect(() => {
    if (!itchStoreUrl) return;
    const url = itchStoreUrl;
    let cancelled = false;
    fetch(`/api/v1/itch-widget?url=${encodeURIComponent(url)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setItchWidget({ storeUrl: url, embedUrl: data?.embedUrl ?? null });
      })
      .catch(() => {
        if (!cancelled) setItchWidget({ storeUrl: url, embedUrl: null });
      });
    return () => {
      cancelled = true;
    };
  }, [itchStoreUrl]);

  useEffect(() => {
    if (!gameData?.id) return;
    const gameId = gameData.id;
    let cancelled = false;
    fetch(`/api/v1/analises/by-content?content_type=game&content_id=${encodeURIComponent(gameId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setAnalisesList({ gameId, data: Array.isArray(data) ? data : [] });
      })
      .catch(() => {
        if (!cancelled) setAnalisesList({ gameId, data: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [gameData?.id]);

  /**
   * Arquivos do jogo, buscados no cliente.
   *
   * Fora do `getServerSideProps` de propósito: a lista depende de sessão
   * (`can_manage` inclui os `pending`), e o SSR desta página é compartilhado
   * entre visitantes. Falha em silêncio deixa a seção fora do HTML, que é o
   * certo — sem arquivos publicados a página fica igual.
   */
  useEffect(() => {
    const gameSlug = gameData?.slug;
    if (!gameSlug) return;
    let cancelled = false;

    fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { builds: [] }))
      .then((data) => {
        if (!cancelled) setBuilds(Array.isArray(data?.builds) ? data.builds : []);
      })
      .catch(() => {
        if (!cancelled) setBuilds([]);
      });

    return () => {
      cancelled = true;
    };
  }, [gameData?.slug]);

  async function handleFollow() {
    if (!user) {
      router.push("/login");
      return;
    }
    setFollowLoading(true);
    try {
      const method = following ? "DELETE" : "POST";
      const res = await fetch(`/api/v1/games/${slug}/follow`, {
        method,
        credentials: "include",
      });
      if (res.ok) setFollowing(!following);
    } finally {
      setFollowLoading(false);
    }
  }

  if (!initialGame && (loadingUser || loading)) {
    return (
      <div className={styles.loadingPage}>
        <div className={styles.spinner} />
      </div>
    );
  }

  if (!gameData) return null;

  const { viewer } = gameData;

  // Só `ready` **e não bloqueado** vira botão: `pending` é envio ainda no
  // navegador e um arquivo retirado do ar pela moderação responderia 404 — o
  // estúdio o vê no editor de arquivos, não como download na página pública.
  const downloadBuilds = builds.filter((build) => build.status === BUILD_STATUS.ready && !build.blocked);

  // Player embutido na ficha (estilo itch.io): prefere a versão completa; sem
  // ela, a demo. Só entra build com `entry_path` — pacote web recusado na
  // extração continua aparecendo na lista de download e não como player.
  const playableBuild =
    downloadBuilds.find((build) => build.playable && build.kind === BUILD_KINDS.full) ?? downloadBuilds.find((build) => build.playable);

  const coverImage = gameData.banner_url || gameData.cover_url;
  const canonicalUrl = `${siteUrl}/jogos/${slug}`;
  // A capa é o arquivo do preset `mediaCover` (16:9): declarar as medidas do
  // preset em vez de um número fixo é o que evita a rede dimensionar o card
  // errado antes de baixar a imagem.
  const ogSize = ogImageSizeFromPreset("mediaCover");

  return (
    <>
      <SeoHead
        title={`${gameData.name} — ${SITE_NAME}`}
        description={gameData.short_description || gameData.name}
        canonical={canonicalUrl}
        ogImage={coverImage}
        ogImageWidth={ogSize.width}
        ogImageHeight={ogSize.height}
        ogType="article"
        jsonLd={graph(
          breadcrumbList([
            { name: "Jogos", path: "/jogos" },
            { name: gameData.name, path: `/jogos/${slug}` },
          ]),
          videoGame({
            name: gameData.name,
            description: gameData.short_description || gameData.description,
            image: coverImage,
            url: canonicalUrl,
            studioName: gameData.studio_name,
            studioUrl: gameData.studio_slug ? `${SITE_URL}/estudios/${gameData.studio_slug}` : null,
            genre: gameData.genre,
            platforms: (gameData.platforms || []).map((platform) => PLATFORM_LABELS[platform] ?? platform),
            releaseDate: gameData.release_date,
            rating: gameData.avg_rating,
            ratingCount: gameData.review_count,
          }),
        )}
      />

      <div className={styles.page}>
        <div className={styles.content}>
          {/* ── Breadcrumb ── */}
          <nav className={styles.breadcrumb}>
            <Link href="/jogos">Jogos</Link>
            <span> / </span>
            <span>{gameData.name}</span>
          </nav>

          {/* ── Hero ao estilo Steam ── */}
          <div className={styles.gameHero}>
            {/* Painel esquerdo: player de mídia */}
            <GameMediaPlayer media={gameData.media || []} trailerUrl={gameData.trailer_url} bannerUrl={gameData.banner_url} name={gameData.name} />

            {/* Painel direito: informações do jogo */}
            <div className={styles.heroInfo}>
              {(gameData.banner_url || gameData.cover_url) && (
                <div className={styles.heroCoverWrap}>
                  <Image
                    src={gameData.banner_url || gameData.cover_url}
                    alt={gameData.name}
                    fill
                    sizes="320px"
                    priority
                    className={styles.heroCoverImg}
                  />
                </div>
              )}
              <h1 className={styles.heroGameName}>{gameData.name}</h1>
              {gameData.short_description && <p className={styles.heroTagline}>{gameData.short_description}</p>}
              <hr className={styles.heroDivider} />
              <dl className={styles.heroMeta}>
                <div className={styles.heroMetaRow}>
                  <dt className={styles.heroMetaLabel}>Todas as análises</dt>
                  <dd className={styles.heroMetaValue}>
                    {gameData.review_count > 0
                      ? `${Number(gameData.avg_rating).toFixed(1)} ★ (${gameData.review_count})`
                      : "Nenhuma análise de usuário"}
                  </dd>
                </div>
                <div className={styles.heroMetaRow}>
                  <dt className={styles.heroMetaLabel}>Lançamento</dt>
                  <dd className={styles.heroMetaValue}>
                    {gameData.release_date ? formatDateBR(gameData.release_date) : (STAGES[gameData.stage] ?? gameData.stage)}
                  </dd>
                </div>
              </dl>

              <hr className={styles.heroDivider} />

              {/* Estúdio */}
              {gameData.studio_slug && (
                <Link href={`/estudios/${gameData.studio_slug}`} className={styles.heroStudio}>
                  {gameData.studio_logo_url && (
                    <Image src={gameData.studio_logo_url} alt={gameData.studio_name} width={28} height={28} className={styles.heroStudioLogo} />
                  )}
                  <div className={styles.heroStudioInfo}>
                    <span className={styles.heroStudioLabel}>Desenvolvido por</span>
                    <span className={styles.heroStudioName}>{gameData.studio_name}</span>
                  </div>
                </Link>
              )}

              <hr className={styles.heroDivider} />

              {/* Status */}
              <div className={styles.heroDetails}>
                <div className={styles.heroDetailRow}>
                  <span className={styles.heroDetailLabel}>Status</span>
                  <span className={`${styles.stagePill} ${styles[`stage_${gameData.stage}`]}`}>{STAGES[gameData.stage] ?? gameData.stage}</span>
                </div>
                {/*
                 * Cada gênero é um link para o filtro. O caminho completo
                 * (`Ação › Shooter`) é exibido porque só o nome do subgênero
                 * esconde a hierarquia — e é o pai que a pessoa reconhece
                 * primeiro. `genre_paths` vem pronto do model.
                 */}
                {gameData.genres?.length > 0 && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Gêneros</span>
                    <div className={styles.platformsList}>
                      {gameData.genres.map((genre) => (
                        <Link
                          key={genre.name}
                          href={`/jogos?genre=${encodeURIComponent(genre.name)}`}
                          className={styles.platformPill}
                          title={
                            genre.parent_name
                              ? `Ver todos os jogos de ${genre.name} (dentro de ${genre.parent_name})`
                              : `Ver todos os jogos de ${genre.name}`
                          }
                        >
                          {genre.parent_name ? `${genre.parent_name} › ${genre.name}` : genre.name}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                {gameData.tags?.length > 0 && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Tags</span>
                    <div className={styles.platformsList}>
                      {gameData.tags.map((tagName) => (
                        <Link
                          key={tagName}
                          href={`/jogos?tag=${encodeURIComponent(tagName)}`}
                          className={styles.platformPill}
                          title={`Ver todos os jogos marcados com #${tagName}`}
                        >
                          #{tagName}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
                {gameData.content_rating && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Classificação</span>
                    <span className={styles.heroDetailValue}>
                      <ContentRatingBadge rating={gameData.content_rating} size="sm" />
                    </span>
                  </div>
                )}
                <div className={styles.heroDetailRow}>
                  <span className={styles.heroDetailLabel}>Uso de IA</span>
                  <span className={styles.heroDetailValue} title={gameData.ai_level_notes || undefined}>
                    <AiUsageBadge level={gameData.ai_level} size="sm" /> {formatAiLevelName(gameData.ai_level)}
                  </span>
                </div>
                {gameData.engine && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Engine</span>
                    <span className={styles.heroDetailValue}>{gameData.engine}</span>
                  </div>
                )}
                {gameData.release_date && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Lançamento</span>
                    <span className={styles.heroDetailValue}>{formatDateBR(gameData.release_date)}</span>
                  </div>
                )}
                {gameData.platforms?.length > 0 && (
                  <div className={styles.heroDetailRow}>
                    <span className={styles.heroDetailLabel}>Plataformas</span>
                    <div className={styles.platformsList}>
                      {gameData.platforms.map((p) => (
                        <span key={p} className={styles.platformPill} title={PLATFORM_LABELS[p] ?? p}>
                          {PLATFORM_ICONS[p] ?? "🎮"} {PLATFORM_LABELS[p] ?? p}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {gameData.tags?.length > 0 && (
                <div className={styles.heroTagsSection}>
                  <p className={styles.heroTagsLabel}>Marcadores populares para este produto:</p>
                  <div className={styles.heroTags}>
                    {gameData.tags.map((t) => (
                      <Link key={t.id} href={`/jogos?search=${encodeURIComponent(t.name)}`} className={styles.heroTag}>
                        {t.name}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── Layout principal ── */}
          <div className={styles.layout}>
            {/* ── Coluna esquerda: conteúdo principal ── */}
            <main className={styles.main}>
              {/* ── Tabs ── */}
              <nav className={styles.tabs}>
                <button
                  type="button"
                  className={`${styles.tab} ${activeTab === "overview" ? styles.tabActive : ""}`}
                  onClick={() => setActiveTab("overview")}
                >
                  Visão geral
                </button>
                <button
                  type="button"
                  className={`${styles.tab} ${activeTab === "analises" ? styles.tabActive : ""}`}
                  onClick={() => setActiveTab("analises")}
                >
                  Análises
                  {displayAnalisesList?.length > 0 && <span className={styles.tabCount}>{displayAnalisesList.length}</span>}
                </button>
              </nav>

              {activeTab === "overview" && (
                <>
                  {/* Jogar no navegador (build web), antes da descrição: quem
                      abriu a ficha para jogar não deveria rolar até o fim */}
                  {playableBuild && (
                    <section className={styles.section}>
                      <h2 className={styles.sectionTitle}>Jogar no navegador</h2>
                      <GameWebPlayer buildId={playableBuild.id} gameName={gameData.name} loginNext={`/jogos/${gameData.slug}`} />
                    </section>
                  )}

                  {/* Descrição */}
                  {gameData.description && (
                    <section className={styles.section}>
                      <h2 className={styles.sectionTitle}>Sobre o jogo</h2>
                      <div className={styles.description}>
                        {gameData.description.split("\n").map((p, i) => (
                          <p key={i}>{p}</p>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Lojas */}
                  {gameData.store_pages?.length > 0 && (
                    <section className={styles.section}>
                      <h2 className={styles.sectionTitle}>Onde comprar</h2>
                      <div className={styles.storeLinks}>
                        {gameData.store_pages.map((sp) => {
                          const steamMatch = sp.page_url?.match(/store\.steampowered\.com\/app\/(\d+)/);
                          const steamAppId = steamMatch ? steamMatch[1] : null;
                          const storeLogoSrc = getStoreLogoSrc(sp.store_name);
                          const itchEmbedUrl = Boolean(itchStoreUrl) && sp.page_url === itchStoreUrl ? displayItchEmbedUrl : null;
                          const playPackageId = googlePlayPackageId(sp.page_url);
                          const widgetTitle = `${sp.store_name} widget`;

                          let storeEmbed;
                          if (steamAppId) {
                            storeEmbed = (
                              <iframe
                                src={`https://store.steampowered.com/widget/${steamAppId}/`}
                                className={styles.storeSteamWidget}
                                title={widgetTitle}
                                sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-top-navigation-by-user-activation"
                                loading="lazy"
                              />
                            );
                          } else if (itchEmbedUrl) {
                            storeEmbed = <iframe src={itchEmbedUrl} className={styles.storeItchWidget} title={widgetTitle} loading="lazy" />;
                          } else if (playPackageId) {
                            // A Play não tem widget para incorporar. O card nasce
                            // com o nome do jogo e só se enriquece se o preview
                            // responder (429/anti-bot é comum e não quebra o card).
                            storeEmbed = <GooglePlayCard url={sp.page_url} gameName={gameData.name} logoSrc={storeLogoSrc} />;
                          } else {
                            storeEmbed = (
                              <a href={sp.page_url} target="_blank" rel="noopener noreferrer" className={styles.storeSimpleLink}>
                                {storeCtaLabel(sp.store_name)} ↗
                              </a>
                            );
                          }

                          return (
                            <div key={sp.id} className={styles.storeCard}>
                              <div className={styles.storeCardHeader}>
                                <div className={styles.storeHeaderRow}>
                                  {/* Logo decorativo: o nome da loja já aparece ao lado. */}
                                  {storeLogoSrc && <IconSvg src={storeLogoSrc} alt="" />}
                                  <span className={styles.storeName}>{sp.store_name}</span>
                                </div>
                                {sp.price != null && (
                                  <span className={`${styles.storePrice} ${Number(sp.price) === 0 ? styles.storePriceFree : ""}`}>
                                    {Number(sp.price) === 0 ? "Grátis" : `R$ ${Number(sp.price).toFixed(2)}`}
                                  </span>
                                )}
                              </div>
                              {storeEmbed}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Arquivos para baixar */}
                  {downloadBuilds.length > 0 && (
                    <section className={styles.section}>
                      <h2 className={styles.sectionTitle}>Baixar o jogo</h2>
                      <ul className={styles.downloadList}>
                        {downloadBuilds.map((build) => {
                          const needsLicense = build.access === BUILD_ACCESS.entitled;
                          // Sem sessão, "só para quem comprou" não pode virar um
                          // clique que devolve JSON de erro na tela: o botão leva
                          // ao login e volta para cá.
                          const requiresLogin = needsLicense && !user;
                          const href = requiresLogin ? `/login?next=${encodeURIComponent(`/jogos/${slug}`)}` : `/api/v1/builds/${build.id}/download`;
                          // O player pede licença igual ao download, mas volta
                          // direto para o jogo depois do login — daí o `next`
                          // próprio. `playable` só vem quando a extração do
                          // pacote web deu certo (`models/gameBuild.js`).
                          const playNext = `/jogos/${slug}/jogar?build=${build.id}`;
                          const playHref = requiresLogin ? `/login?next=${encodeURIComponent(playNext)}` : playNext;

                          return (
                            <li key={build.id} className={styles.downloadRow}>
                              <div className={styles.downloadInfo}>
                                <span className={styles.downloadPlatform}>
                                  {build.kind === BUILD_KINDS.demo ? "Demo" : buildPlatformLabel(build.platform)}
                                </span>
                                <span className={styles.downloadMeta}>
                                  {build.file_name} · {formatBytesPtBr(build.size_bytes)}
                                  {needsLicense ? " · liberado para quem comprou" : ""}
                                </span>
                              </div>
                              <div className={styles.downloadActions}>
                                {build.playable && (
                                  <a className={styles.playButton} href={playHref}>
                                    {requiresLogin ? "Entrar para jogar" : "Jogar no navegador"}
                                  </a>
                                )}
                                <a className={styles.downloadButton} href={href}>
                                  {requiresLogin ? "Entrar para baixar" : "Baixar"}
                                </a>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}

                  {/* Avaliações */}
                  <GameReviews
                    reviewsApiUrl={`/api/v1/games/${slug}/reviews`}
                    avgRating={gameData.avg_rating}
                    reviewCount={Number(gameData.review_count ?? 0)}
                    userReview={viewer?.userReview ?? null}
                    user={user}
                    onReviewChange={async () => {
                      const res = await fetch(`/api/v1/games/${slug}`, {
                        credentials: "include",
                      });
                      if (res.ok) {
                        const data = await res.json();
                        setGameData(data);
                        setFollowing(data.viewer?.isFollowing ?? false);
                      }
                    }}
                  />

                  <ContentEngagement
                    key={viewer ? "viewer-ready" : "viewer-pending"}
                    apiBase={`/api/v1/games/${slug}`}
                    initialLikesCount={viewer?.likesCount ?? 0}
                    initialCommentsCount={viewer?.commentsCount ?? 0}
                    initialLiked={viewer?.likedByUser ?? false}
                    user={user}
                  />
                </>
              )}

              {activeTab === "analises" && (
                <>
                  {analisesLoading ? (
                    <div className={styles.analisesLoading}>
                      <div className={styles.spinner} />
                    </div>
                  ) : displayAnalisesList?.length === 0 ? (
                    <div className={styles.analisesEmpty}>
                      <p>Nenhuma análise publicada para este jogo ainda.</p>
                      <Link href={`/analises/novo?tipo=game&content_id=${gameData.id}`} className={styles.analisesEmptyLink}>
                        📝 Seja o primeiro a publicar uma análise
                      </Link>
                    </div>
                  ) : (
                    <div className={styles.analisesGrid}>
                      {displayAnalisesList?.map((a) => (
                        <Link key={a.id} href={`/analises/${a.slug}`} className={styles.analiseCard}>
                          <div className={styles.analiseCardCover}>
                            {a.cover_url ? (
                              <Image
                                src={a.cover_url}
                                alt={a.title}
                                fill
                                sizes="280px"
                                className={styles.analiseCardCoverImg}
                                unoptimized={a.cover_url.startsWith("data:") || a.cover_url.startsWith("blob:")}
                              />
                            ) : (
                              <div className={styles.analiseCardCoverPlaceholder}>
                                <span>📝</span>
                              </div>
                            )}
                          </div>
                          <div className={styles.analiseCardBody}>
                            <h3 className={styles.analiseCardTitle}>{a.title}</h3>
                            {a.rating && (
                              <div className={styles.analiseCardStars}>
                                {[1, 2, 3, 4, 5].map((s) => (
                                  <span key={s} className={a.rating >= s ? styles.starFilled : styles.starEmpty}>
                                    ★
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className={styles.analiseCardMeta}>
                              {a.author_avatar_url ? (
                                <Image
                                  src={a.author_avatar_url}
                                  alt={a.author_username}
                                  width={16}
                                  height={16}
                                  className={styles.analiseCardAvatar}
                                  unoptimized={a.author_avatar_url.startsWith("data:") || a.author_avatar_url.startsWith("blob:")}
                                />
                              ) : (
                                <span className={styles.analiseCardAvatarPlaceholder}>👤</span>
                              )}
                              <span>Por {a.author_username}</span>
                              <span>{formatDateBR(a.published_at)}</span>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              )}
            </main>

            {/* ── Coluna direita: sidebar ── */}
            <aside className={styles.sidebar}>
              {/* Follow */}
              <button
                type="button"
                className={`${styles.btnFollow} ${following ? styles.btnFollowing : ""}`}
                onClick={handleFollow}
                disabled={followLoading}
              >
                {followLoading ? "..." : following ? "✓ Seguindo" : "♥ Seguir"}
              </button>
              {gameData.follower_count > 0 && (
                <p className={styles.followerCount}>
                  {gameData.follower_count} seguidor
                  {gameData.follower_count !== 1 ? "es" : ""}
                </p>
              )}

              {/* Editar jogo */}
              {viewer?.canEdit && (
                <Link href={`/estudios/${gameData.studio_slug}/configuracoes?tab=games`} className={styles.editLink}>
                  ⚙️ Gerenciar jogo
                </Link>
              )}

              {/* Criar Análise */}
              <Link href={`/analises/novo?tipo=game&content_id=${gameData.id}`} className={styles.btnAnalise}>
                📝 Criar Análise
              </Link>

              {/* Press kit do produto — abre em outra aba: o documento é para
                  consultar/baixar sem sair da página do jogo. */}
              <PressKitButton href={`/jogos/${gameData.slug}/press-kit`} />

              {/* Site */}
              {gameData.website_url && (
                <a href={gameData.website_url} target="_blank" rel="noopener noreferrer" className={styles.websitePanel}>
                  {displayPreview?.image ? (
                    <div className={styles.websitePanelImgWrap}>
                      <Image
                        src={displayPreview.image}
                        alt={displayPreview.title || "Site oficial"}
                        fill
                        sizes="400px"
                        className={styles.websitePanelImg}
                        unoptimized
                      />
                      <span className={styles.websitePanelBadge}>🌐 Site oficial</span>
                    </div>
                  ) : (
                    <div className={styles.websitePanelFallback}>
                      <span className={styles.websitePanelIcon}>🌐</span>
                      <span className={styles.websitePanelLabel}>Site oficial</span>
                    </div>
                  )}
                  {(displayPreview?.title || displayPreview?.description) && (
                    <div className={styles.websitePanelContent}>
                      {displayPreview.title && <strong className={styles.websitePanelTitle}>{displayPreview.title}</strong>}
                      {displayPreview.description && <p className={styles.websitePanelDesc}>{displayPreview.description}</p>}
                    </div>
                  )}
                </a>
              )}

              {/* Equipe */}
              {gameData.team?.length > 0 && (
                <div className={styles.teamBox}>
                  <p className={styles.teamLabel}>Equipe</p>
                  <ul className={styles.teamList}>
                    {gameData.team.map((member) => (
                      <li key={member.id} className={styles.teamMember}>
                        <Link href={`/perfil/${member.username}`} className={styles.teamMemberLink}>
                          {member.avatar_url ? (
                            <Image src={member.avatar_url} alt={member.username} width={28} height={28} className={styles.teamAvatar} />
                          ) : (
                            <span className={styles.teamAvatarPlaceholder}>{member.username[0].toUpperCase()}</span>
                          )}
                          <div>
                            <span className={styles.teamName}>{member.display_name || member.username}</span>
                            {member.roles && <span className={styles.teamRole}>{member.roles}</span>}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>
          </div>
        </div>
      </div>
    </>
  );
}
