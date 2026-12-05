import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import Link from "next/link";
import Image from "next/image";
import { Avatar, Spinner } from "@primer/react";
import {
  OrganizationIcon,
  PeopleIcon,
  DownloadIcon,
  GearIcon,
  PencilIcon,
  PlusIcon,
  VideoIcon,
  BroadcastIcon,
  PackageIcon,
  CalendarIcon,
} from "@primer/octicons-react";

import { useUser } from "@/context/UserContext";
import SeoHead from "@/components/SeoHead";
import FollowButton from "@/components/FollowButton";
import AddressDisplay from "@/components/Address/AddressDisplay";
import ContatoItem from "@/components/Portfolio/Contatos/ContatoItem";
import StudioQrCode from "@/components/Portfolio/StudioQrCode";
import SectionPanel from "@/components/Panels/SectionPanel/SectionPanel";
import StatusMessageComponent from "@/components/StatusMessage/StatusMessageComponent";
import GameCard from "@/components/Card/GameCard";
import BoardGameCard from "@/components/Card/BoardGameCard";
import BookCard from "@/components/Card/BookCard";
import AssetCard from "@/components/Card/AssetCard";
import CreatePost from "@/components/CreatePost/CreatePost";
import PostCardComponent from "@/components/PostCard/PostCardComponent";
import ImageUploader from "@/components/ImageTools/ImageUploader/ImageUploader";
import MessagesPanel from "@/components/Messages/MessagesPanel";
import SendMessageButton from "@/components/Messages/SendMessageButton";
import VerificationBadge from "@/components/Verification/VerificationBadge";
import { formatPriceWithNote } from "@/lib/price";
import { embedHostname, OG_CARD_SIZE, SITE_NAME, SITE_URL } from "@/lib/seo";
import { resolveOrgNotificationTitle, resolveOrgNotificationMessage, resolveOrgNotificationHref } from "@/lib/notifications";
import { formatDateBR } from "@/lib/dateFormat";
import styles from "./studio.module.css";
// O estilo dos botões de ação mora junto do componente (ver o comentário lá);
// a página importa o mesmo módulo para os dois botões que não passam por ele.
import actionStyles from "@/components/Studio/StudioActionButton.module.css";
import StudioActionButton from "@/components/Studio/StudioActionButton";
import StudioAddMenu from "@/components/Studio/StudioAddMenu/StudioAddMenu";
import { uploadWithProgress } from "@/utils/uploadWithProgress";
import { STORE_SALES_ENABLED } from "@/lib/store-constants";

// Abas válidas do estúdio, usadas para validar `?tab=` do endereço.
const STUDIO_TABS = ["perfil", "postagens", "mensagens", "notificacoes"];

/* "Fundado em 29 de novembro de 2026" — o formato que a página já usava. A
   formatação em si mora em `lib/dateFormat.js`: o `Intl` sem `timeZone` aqui
   formatava no fuso do processo (UTC no SSR) e a fundação no dia 1º aparecia
   como dia 31 para quem abria a página de Brasília. */
const LONG_DATE = { day: "2-digit", month: "long", year: "numeric" };

/** Extrai URL de embed para YouTube a partir de uma URL fornecida pelo usuário. */
function getVideoEmbedUrl(url) {
  if (!url) return null;
  let m = url.match(/[?&]v=([^&]+)/);
  if (m) return `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}`;
  m = url.match(/youtu\.be\/([^?]+)/);
  if (m) return `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}`;
  m = url.match(/youtube\.com\/shorts\/([^?]+)/);
  if (m) return `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1&loop=1&playlist=${m[1]}`;
  return null;
}

function getLiveEmbedSrc(streamData) {
  if (!streamData?.is_live) return null;
  if (streamData.active_platform === "twitch" && streamData.twitch_channel) {
    // `embedHostname` devolve só o host — sem porta e sem esquema —, que é o que
    // o player da Twitch valida em `parent`. A conta estava escrita aqui à mão,
    // e `NEXT_PUBLIC_BASE_URL` com esquema produzia `parent=http://localhost:3000`
    // (embed recusado) em vez de `localhost`.
    return `https://player.twitch.tv/?channel=${streamData.twitch_channel}&parent=${embedHostname()}&muted=1`;
  }
  if (streamData.active_platform === "youtube" && streamData.youtube_channel_id) {
    return `https://www.youtube.com/embed/live_stream?channel=${streamData.youtube_channel_id}&autoplay=1&mute=1`;
  }
  return null;
}

function renderBanner(embedUrl, bannerUrl, studioName, styles) {
  if (embedUrl) {
    return (
      <iframe src={embedUrl} className={styles.bannerVideo} allow="autoplay; encrypted-media" allowFullScreen title={`Vídeo de ${studioName}`} />
    );
  }
  if (bannerUrl) {
    return (
      <div style={{ position: "relative", width: "100%", height: "100%" }}>
        <Image
          src={bannerUrl}
          alt={`Banner de ${studioName}`}
          fill
          priority
          className={styles.bannerImg}
          sizes="(max-width: 1032px) calc(100vw - 34px), 966px"
        />
      </div>
    );
  }
  return <div className={styles.bannerPlaceholder} />;
}

/**
 * Seção de produto sem nenhum item, visível só para quem pode publicar.
 *
 * Antes a seção inteira era escondida quando vazia (`studioGames.length > 0 &&
 * …`), então o dono de um estúdio recém-criado não via onde um jogo entraria —
 * a área de publicação simplesmente não existia na tela dele. Para o visitante
 * nada muda: seção vazia continua fora, porque ali não há o que fazer.
 */
function EmptyProductSection({ label, tab, slug, styles }) {
  return (
    <div className={styles.emptySection}>
      <p className={styles.emptySectionText}>Nenhum {label} publicado ainda.</p>
      <Link href={`/estudios/${slug}/configuracoes?tab=${tab}`} className={styles.emptySectionBtn}>
        <PlusIcon size={14} /> Adicionar {label}
      </Link>
    </div>
  );
}

export async function getServerSideProps(context) {
  const { slug } = context.params;

  // Mesmo gate da rota do tipo — ver `pages/jogos/[slug]/index.js`. O que a
  // página embute é o mesmo objeto de `GET /api/v1/studios/[slug]`... que não
  // existe: o detalhe do estúdio é servido **só** aqui, então a feature da
  // listagem é a referência.
  const { anonymousCan } = await import("@/infra/controller");
  if (!anonymousCan("read:studio")) return { notFound: true };

  try {
    const organization = (await import("@/models/organization")).default;
    const studio = await organization.findBySlug(slug);
    // Estúdio inexistente é **404 de verdade**. Antes a página respondia 200
    // com "Estúdio não encontrado." e o Search Console classificava como soft
    // 404 (slug de estúdio renomeado ou excluído, como `medalha-zero`).
    if (!studio) return { notFound: true };

    // Normalize address (same logic as the API handler)
    const { street, number, complement, neighborhood, city, state, zip_code, country, ...studioData } = studio;
    const address = city || street ? { street, number, complement, neighborhood, city, state, zip_code, country } : null;

    // Serialize Date objects to ISO strings — node-pg returns TIMESTAMP
    // columns as Date objects, which Next.js cannot serialize in props.
    const serialized = JSON.parse(JSON.stringify(studioData));

    return {
      props: {
        initialStudio: { ...serialized, address },
      },
    };
  } catch (error) {
    // `findBySlug` **lança** `NotFoundError` (estúdio inexistente ou bloqueado
    // pela moderação). Responder 200 com "Estúdio não encontrado." é o soft 404
    // que o Search Console reportava em `/estudios/medalha-zero`.
    if (error?.name === "NotFoundError") return { notFound: true };
    return { props: { initialStudio: null } };
  }
}

export default function StudioPage({ initialStudio }) {
  const router = useRouter();
  const { slug } = router.query;
  const { user: authUser, loadingUser } = useUser();

  const [studio, setStudio] = useState(initialStudio ?? null);
  const [viewer, setViewer] = useState({
    isFollowing: false,
    isMember: false,
    isAdmin: false,
    isOwner: false,
  });
  const [loading, setLoading] = useState(!initialStudio);
  const [statusMsg, setStatusMsg] = useState({ type: null, text: "" });

  // Games
  const [studioGames, setStudioGames] = useState([]);

  // Board games
  const [studioBoardGames, setStudioBoardGames] = useState([]);

  // Books (quadrinhos/livros)
  const [studioBooks, setStudioBooks] = useState([]);

  // Assets (referenciados externamente)
  const [studioAssets, setStudioAssets] = useState([]);

  // Stream status
  const [studioStream, setStudioStream] = useState(null);

  // Aba no endereço (`?tab=`), e só nele — como no perfil: o link de uma
  // notificação de mensagem precisa abrir direto na caixa de entrada, e um
  // estado paralelo exigiria um efeito só para se manter sincronizado.
  const queryTab = router.query.tab;
  const activeTab = typeof queryTab === "string" && STUDIO_TABS.includes(queryTab) ? queryTab : "perfil";

  /** Troca de aba espelhando o endereço sem reexecutar o SSR. */
  function selectTab(tab) {
    const query = { ...router.query };
    if (tab === "perfil") {
      delete query.tab;
    } else {
      query.tab = tab;
    }
    router.replace({ query }, undefined, { shallow: true });
  }

  // Posts
  const [studioPosts, setStudioPosts] = useState(null);
  const loadingPosts = studioPosts === null;

  // Notificações do estúdio (apenas membros)
  const [studioNotifs, setStudioNotifs] = useState(null);
  const loadingNotifs = studioNotifs === null;

  // Relacionamentos
  const [relationships, setRelationships] = useState({
    accepted: [],
    pending_incoming: [],
    pending_outgoing: [],
  });
  const [relForm, setRelForm] = useState({ targetSlug: "", type: "partner" });
  const [relFormOpen, setRelFormOpen] = useState(false);
  const [relFormLoading, setRelFormLoading] = useState(false);

  // Video URL editing
  const [editingVideoUrl, setEditingVideoUrl] = useState(false);
  const [videoUrlDraft, setVideoUrlDraft] = useState("");
  const [savingVideo, setSavingVideo] = useState(false);

  async function fetchStudio() {
    if (!slug) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}`, {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok || data.status_code) {
        setStudio(null);
      } else {
        setStudio(data);
        setViewer(data.viewer ?? {});
      }
    } catch {
      setStudio(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    const loadStudio = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/v1/studios/${slug}`, {
          credentials: "include",
        });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok || data.status_code) {
          setStudio(null);
        } else {
          setStudio(data);
          setViewer(data.viewer ?? {});
        }
      } catch {
        if (!cancelled) setStudio(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    // Sub-fetches triggered after studio loads
    const loadSubData = async () => {
      // Games
      fetch(`/api/v1/studios/${slug}/games`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setStudioGames(Array.isArray(d) ? d : (d.games ?? []));
            }),
        )
        .catch(() => {});
      // Boardgames
      fetch(`/api/v1/studios/${slug}/boardgames`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setStudioBoardGames(Array.isArray(d) ? d : []);
            }),
        )
        .catch(() => {});
      // Books
      fetch(`/api/v1/studios/${slug}/books`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setStudioBooks(Array.isArray(d) ? d : []);
            }),
        )
        .catch(() => {});
      // Assets
      fetch(`/api/v1/studios/${slug}/assets`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setStudioAssets(Array.isArray(d) ? d : []);
            }),
        )
        .catch(() => {});
      // Stream
      fetch("/api/v1/streams", { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setStudioStream((d || []).find((s) => s.slug === slug) ?? null);
            }),
        )
        .catch(() => {});
      // Relationships
      fetch(`/api/v1/studios/${slug}/relationships`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setRelationships(d);
            }),
        )
        .catch(() => {});
    };

    loadStudio().then(() => {
      if (!cancelled) loadSubData();
    });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!slug || activeTab !== "postagens") return;
    let cancelled = false;
    fetch(`/api/v1/studios/${slug}/posts`, { credentials: "include" })
      .then((r) => r.ok && r.json())
      .then((data) => {
        if (!cancelled) setStudioPosts(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setStudioPosts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, activeTab]);

  useEffect(() => {
    if (!slug || activeTab !== "notificacoes") return;
    const isMember = viewer.isMember || viewer.isAdmin || viewer.isOwner;
    if (!isMember) return;
    let cancelled = false;
    fetch(`/api/v1/studios/${slug}/notifications`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setStudioNotifs(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setStudioNotifs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, activeTab, viewer.isMember, viewer.isAdmin, viewer.isOwner]);

  async function handleMarkStudioNotifRead(n) {
    if (n.is_read) {
      const href = resolveOrgNotificationHref(n);
      if (href) router.push(href);
      return;
    }
    await fetch(`/api/v1/studios/${slug}/notifications`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ notification_id: n.id }),
    });
    setStudioNotifs((prev) => prev.map((o) => (o.id === n.id ? { ...o, is_read: true } : o)));
    const href = resolveOrgNotificationHref(n);
    if (href) router.push(href);
  }

  async function fetchRelationships() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/relationships`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        setRelationships(data);
      }
    } catch {
      // ignore
    }
  }

  const handleAddPost = async (content, file = null, existingFormData = null, onProgress = null) => {
    const formData = existingFormData || new FormData();
    if (!existingFormData) {
      formData.append("content", content);
      if (file) formData.append("file", file);
    }
    const created = await uploadWithProgress(`/api/v1/studios/${slug}/posts`, {
      body: formData,
      onProgress,
    });
    setStudioPosts((prev) => [created, ...(prev || [])]);
  };

  const handleDeletePost = async (postId) => {
    const res = await fetch(`/api/v1/posts/${postId}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) return false;

    setStudioPosts((prev) => (prev || []).filter((p) => p.id !== postId));
    return true;
  };

  const handleEditPost = (updatedPost) => {
    setStudioPosts((prev) => (prev || []).map((p) => (p.id === updatedPost.id ? { ...p, ...updatedPost } : p)));
  };

  const handleFollowChange = useCallback((nowFollowing) => {
    setViewer((v) => ({ ...v, isFollowing: nowFollowing }));
    setStudio((s) =>
      s
        ? {
            ...s,
            follower_count: (s.follower_count ?? 0) + (nowFollowing ? 1 : -1),
          }
        : s,
    );
  }, []);

  const [respondingInvite, setRespondingInvite] = useState(false);
  async function handleInviteRespond(accept) {
    const inv = viewer.pendingInvitation;
    if (!inv) return;
    setRespondingInvite(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/invitations/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ accept }),
      });
      if (res.ok) {
        setViewer((v) => ({ ...v, pendingInvitation: null, isMember: accept }));
        if (accept) fetchStudio();
      } else {
        const err = await res.json();
        setStatusMsg({
          type: "error",
          text: err.message || "Erro ao responder convite.",
        });
      }
    } catch {
      setStatusMsg({ type: "error", text: "Erro ao responder convite." });
    } finally {
      setRespondingInvite(false);
    }
  }

  // ── Upload de imagem ─────────────────────────────────────────────────
  // O recorte fica com o ImageUploader; aqui só subimos o blob resultante.
  async function uploadStudioImage(blob, imgType) {
    const formData = new FormData();
    formData.append("file", blob);
    formData.append("imgType", imgType);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/images`, {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) throw new Error("Falha no upload");
      await fetchStudio();
    } catch {
      setStatusMsg({ type: "error", text: "Erro ao enviar imagem." });
    }
  }

  // ── Video URL helpers ─────────────────────────────────────────────────
  function startEditVideoUrl() {
    setVideoUrlDraft(studio?.banner_video_url ?? "");
    setEditingVideoUrl(true);
  }

  async function saveVideoUrl() {
    setSavingVideo(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          banner_video_url: videoUrlDraft.trim() || null,
        }),
      });
      if (!res.ok) throw new Error("Falha ao salvar URL do vídeo.");
      await fetchStudio();
      setEditingVideoUrl(false);
    } catch {
      setStatusMsg({ type: "error", text: "Erro ao salvar URL do vídeo." });
    } finally {
      setSavingVideo(false);
    }
  }

  if (!initialStudio && (loading || loadingUser)) {
    return (
      <div className={styles.loadingWrapper}>
        <Spinner size="large" />
      </div>
    );
  }

  if (!studio) {
    return (
      <div className={styles.notFound}>
        <OrganizationIcon size={48} />
        <p>Estúdio não encontrado.</p>
        <Link href="/estudios" className={actionStyles.btnOutline}>
          Ver todos os estúdios
        </Link>
      </div>
    );
  }

  const canEdit = viewer.isAdmin || viewer.isOwner;
  const canPost = viewer.isMember || viewer.isAdmin || viewer.isOwner;

  const RELATIONSHIP_TYPE_LABELS = {
    partner: "Parceiro",
    distributor: "Distribuidora",
    cooperative: "Cooperativa",
    workers_association: "Assoc. de trabalhadores",
    collective: "Coletivo",
    publisher: "Publicadora",
    incubator: "Incubadora",
    investor: "Investidora",
    other: "Outro",
  };

  const handleRequestRelationship = async (e) => {
    e.preventDefault();
    if (!relForm.targetSlug.trim()) return;
    setRelFormLoading(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/relationships`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_slug: relForm.targetSlug.trim(),
          type: relForm.type,
        }),
      });
      if (res.ok) {
        setRelForm({ targetSlug: "", type: "partner" });
        setRelFormOpen(false);
        await fetchRelationships();
      } else {
        const err = await res.json();
        alert(err.message || "Erro ao solicitar relacionamento.");
      }
    } finally {
      setRelFormLoading(false);
    }
  };

  const handleRespondRelationship = async (id, action) => {
    const res = await fetch(`/api/v1/studios/${slug}/relationships/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      await fetchRelationships();
    } else {
      const err = await res.json();
      alert(err.message || "Erro ao responder solicitação.");
    }
  };

  const handleRemoveRelationship = async (id) => {
    if (!confirm("Tem certeza que deseja encerrar este relacionamento?")) return;
    const res = await fetch(`/api/v1/studios/${slug}/relationships/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (res.ok) {
      await fetchRelationships();
    } else {
      const err = await res.json();
      alert(err.message || "Erro ao encerrar relacionamento.");
    }
  };
  const liveEmbedSrc = getLiveEmbedSrc(studioStream);
  const pageTitle = `${studio.name} — ${SITE_NAME}`;
  const pageUrl = `${SITE_URL}/estudios/${studio.slug}`;
  const embedUrl = getVideoEmbedUrl(studio.banner_video_url);
  const studioLogoUrl = studio.logo_url?.startsWith("http") ? studio.logo_url : `${SITE_URL}${studio.logo_url || "/images/studio.jpg"}`;

  // JSON-LD Organization — melhora a renderização do cartão no WhatsApp e outros rich previews.
  const orgJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: studio.name,
    url: pageUrl,
    logo: studioLogoUrl,
    image: studio.banner_url || studioLogoUrl,
    description: studio.pitch || `Estúdio indie brasileiro: ${studio.name}`,
    foundingDate: studio.founded_at || undefined,
    ...(studio.address
      ? {
          address: {
            "@type": "PostalAddress",
            ...(studio.address.street ? { streetAddress: studio.address.street } : {}),
            ...(studio.address.city ? { addressLocality: studio.address.city } : {}),
            ...(studio.address.state ? { addressRegion: studio.address.state } : {}),
            ...(studio.address.country ? { addressCountry: studio.address.country } : {}),
          },
        }
      : {}),
  };

  return (
    <>
      <SeoHead
        title={pageTitle}
        description={studio.pitch || `Conheça ${studio.name}, estúdio indie brasileiro.`}
        canonical={pageUrl}
        // Card gerado no servidor, com o mesmo fundo dos cards do site. Antes o
        // preview usava o logo cru (512x512): um quadrado solto, sem nome nem
        // contexto, e cortado/letterboxed na maioria das redes.
        ogImage={`${SITE_URL}/api/og/studio/${encodeURIComponent(studio.slug)}`}
        ogImageWidth={OG_CARD_SIZE.width}
        ogImageHeight={OG_CARD_SIZE.height}
        ogType="business.business"
        jsonLd={orgJsonLd}
      />

      {/* Inputs ocultos e recorte ficam a cargo do ImageUploader. */}

      <div className={styles.pageWrapper}>
        {statusMsg.text && <StatusMessageComponent type={statusMsg.type} message={statusMsg.text} />}

        {viewer.pendingInvitation && (
          <div className={styles.inviteBanner}>
            <span className={styles.inviteBannerText}>
              <strong>{viewer.pendingInvitation.invited_by_username}</strong> convidou você para fazer parte deste estúdio
              {viewer.pendingInvitation.role ? ` como ${viewer.pendingInvitation.role}` : ""}.
            </span>
            <div className={styles.inviteBannerActions}>
              <button className={styles.btnAccept} onClick={() => handleInviteRespond(true)} disabled={respondingInvite}>
                {respondingInvite ? <Spinner size="small" /> : "Aceitar"}
              </button>
              <button className={styles.btnDecline} onClick={() => handleInviteRespond(false)} disabled={respondingInvite}>
                Recusar
              </button>
            </div>
          </div>
        )}

        {/* HEADER CARD */}
        <div className={styles.headerCard}>
          {/* BANNER */}
          <div className={styles.bannerWrapper}>
            {renderBanner(embedUrl, studio.banner_url, studio.name, styles)}
            {canEdit && (
              <div className={styles.bannerActions}>
                {editingVideoUrl ? (
                  <div className={styles.videoUrlEditor}>
                    <input
                      type="url"
                      className={styles.videoUrlInput}
                      value={videoUrlDraft}
                      onChange={(e) => setVideoUrlDraft(e.target.value)}
                      placeholder="URL do YouTube (deixe vazio para remover)"
                      autoFocus
                    />
                    <button className={styles.bannerBtn} onClick={saveVideoUrl} disabled={savingVideo}>
                      {savingVideo ? <Spinner size="small" /> : "Salvar"}
                    </button>
                    <button className={styles.bannerBtn} onClick={() => setEditingVideoUrl(false)}>
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <>
                    <ImageUploader preset="studioBanner" onCropped={({ blob }) => uploadStudioImage(blob, "banner")}>
                      {({ open, disabled }) => (
                        <button className={styles.bannerBtn} onClick={open} disabled={disabled}>
                          <PencilIcon size={12} /> Imagem
                        </button>
                      )}
                    </ImageUploader>
                    <button className={styles.bannerBtn} onClick={startEditVideoUrl}>
                      <VideoIcon size={12} /> Vídeo
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* LOGO */}
          <div className={styles.logoWrapper}>
            {canEdit ? (
              <ImageUploader preset="studioLogo" onCropped={({ blob }) => uploadStudioImage(blob, "logo")}>
                {({ open, disabled }) => (
                  <button onClick={open} className={styles.logoBtn} title="Alterar logo" disabled={disabled}>
                    <Avatar src={studio.logo_url || "/images/studio.jpg"} size={72} alt={studio.name} className={styles.studioLogo} />
                    <span className={styles.logoBtnOverlay}>
                      <PencilIcon size={12} />
                    </span>
                  </button>
                )}
              </ImageUploader>
            ) : (
              <Avatar src={studio.logo_url || "/images/studio.jpg"} size={72} alt={studio.name} className={styles.studioLogo} />
            )}
          </div>

          {/* CONTENT ROW */}
          <div className={styles.profileHeaderRow}>
            <div className={styles.profileContent}>
              <div className={styles.profileMeta}>
                <h1 className={styles.studioName}>
                  {studio.name}
                  {studio.cnpj_verified && (
                    <>
                      {" "}
                      <VerificationBadge kind="cnpj" size={18} />
                    </>
                  )}
                  {studio.domain_verified && (
                    <>
                      {" "}
                      <VerificationBadge kind="site_domain" size={18} />
                    </>
                  )}
                </h1>
                {studio.pitch && <p className={styles.studioPitch}>{studio.pitch}</p>}
                <div className={styles.metaRow}>
                  {studio.founded_at && <span className={styles.metaItem}>Fundado em {formatDateBR(studio.founded_at, LONG_DATE)}</span>}
                  <span className={styles.metaItem}>
                    <PeopleIcon size={14} /> {studio.member_count ?? 0} membros
                  </span>
                  {(studio.follower_count ?? 0) > 0 && <span className={styles.metaItem}>{studio.follower_count} seguidores</span>}
                </div>
              </div>

              <div className={styles.profileActions}>
                {!viewer.isOwner && !viewer.isMember && authUser?.id && (
                  <FollowButton endpoint={`/api/v1/studios/${slug}/follow`} isFollowing={viewer.isFollowing} onToggle={handleFollowChange} />
                )}
                {/* Membro j谩 fala com o est煤dio por dentro: a conversa existe pelo
                    lado de fora, e o servidor recusa abrir uma com o pr贸prio est煤dio. */}
                {!viewer.isMember && !viewer.isAdmin && !viewer.isOwner && studio?.id && (
                  <SendMessageButton targetType="studio" targetId={studio.id} className={actionStyles.btnOutline} />
                )}
                <StudioActionButton href={`/estudios/${slug}/press-kit`} icon={<DownloadIcon size={14} />} label="Press Kit" external />

                {canPost && <StudioActionButton href={`/estudios/${slug}/reunioes`} icon={<VideoIcon size={14} />} label="Reuniões" />}
                {(viewer.isMember || viewer.isAdmin || viewer.isOwner) && (
                  <StudioActionButton href={`/estudios/${slug}/eventos`} icon={<CalendarIcon size={14} />} label="Eventos" />
                )}
                {canEdit && (
                  <>
                    {/* Publicar é a ação mais frequente de quem tem estúdio — por
                        isso ela vem do menu, e não de um botão "Editar" que abria
                        a aba "Perfil". */}
                    <StudioAddMenu slug={slug} />
                    <StudioActionButton href={`/estudios/${slug}/configuracoes`} icon={<GearIcon size={14} />} label="Gerenciar" />
                  </>
                )}
                {canEdit && (
                  <StudioActionButton
                    href={`/estudios/${slug}/loja`}
                    icon={<PackageIcon size={14} />}
                    label="Loja"
                    disabled={!STORE_SALES_ENABLED}
                    disabledHint="Loja em construção — disponível em breve."
                  />
                )}
                {(viewer.isMember || viewer.isAdmin || viewer.isOwner) && (
                  <StudioActionButton
                    href={`/estudios/${slug}/pedidos`}
                    icon={<PackageIcon size={14} />}
                    label="Pedidos"
                    disabled={!STORE_SALES_ENABLED}
                    disabledHint="Os pedidos ficam disponíveis quando a loja entrar no ar."
                  />
                )}
              </div>
            </div>

            <div className={styles.profileRight}>
              <StudioQrCode slug={slug} canEdit={canEdit} />
            </div>
          </div>
        </div>

        {/* ABAS */}
        <div className={styles.tabBar}>
          <button className={`${styles.tabBtn} ${activeTab === "perfil" ? styles.tabBtnActive : ""}`} onClick={() => selectTab("perfil")}>
            Perfil
          </button>
          <button className={`${styles.tabBtn} ${activeTab === "postagens" ? styles.tabBtnActive : ""}`} onClick={() => selectTab("postagens")}>
            Postagens
          </button>
          {(viewer.isMember || viewer.isAdmin || viewer.isOwner) && (
            <button className={`${styles.tabBtn} ${activeTab === "mensagens" ? styles.tabBtnActive : ""}`} onClick={() => selectTab("mensagens")}>
              Mensagens
            </button>
          )}
          {(viewer.isMember || viewer.isAdmin || viewer.isOwner) && (
            <button
              className={`${styles.tabBtn} ${activeTab === "notificacoes" ? styles.tabBtnActive : ""}`}
              onClick={() => selectTab("notificacoes")}
            >
              Notificações
            </button>
          )}
        </div>

        {/* ABA: MENSAGENS — caixa compartilhada do estúdio. Qualquer membro lê e
            responde; a mensagem sai como do estúdio e o autor humano fica gravado. */}
        {activeTab === "mensagens" && (viewer.isMember || viewer.isAdmin || viewer.isOwner) && studio?.id && (
          <div className={styles.messagesTab}>
            <MessagesPanel partyType="studio" partyId={studio.id} />
          </div>
        )}

        {/* ABA: POSTAGENS */}
        {activeTab === "postagens" && (
          <div className={styles.postsTab}>
            {canPost && authUser?.id && <CreatePost user={authUser} onPost={handleAddPost} />}
            {loadingPosts ? (
              <div className={styles.postsLoading}>
                <Spinner size="medium" />
              </div>
            ) : (studioPosts || []).length === 0 ? (
              <p className={styles.emptyHint}>Nenhuma postagem ainda.</p>
            ) : (
              <div className={styles.postList}>
                {(studioPosts || []).map((p) => (
                  <PostCardComponent key={p.id} post={p} canInteract={!!authUser?.id} onDelete={handleDeletePost} onEdit={handleEditPost} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* ABA: NOTIFICAÇÕES */}
        {activeTab === "notificacoes" && (viewer.isMember || viewer.isAdmin || viewer.isOwner) && (
          <div className={styles.notifTab}>
            {loadingNotifs ? (
              <div className={styles.postsLoading}>
                <Spinner size="medium" />
              </div>
            ) : (studioNotifs || []).length === 0 ? (
              <p className={styles.emptyHint}>Nenhuma notificação ainda.</p>
            ) : (
              <ul className={styles.notifList}>
                {(studioNotifs || []).map((n) => (
                  <li key={n.id} className={`${styles.notifItem} ${!n.is_read ? styles.notifUnread : ""}`}>
                    <button className={styles.notifBtn} onClick={() => handleMarkStudioNotifRead(n)}>
                      <span className={styles.notifBody}>
                        <span className={styles.notifTitleRow}>
                          <span className={styles.notifTitle}>{resolveOrgNotificationTitle(n)}</span>
                          {!n.is_read && <span className={styles.notifDot} aria-hidden="true" />}
                        </span>
                        <span className={styles.notifText}>{resolveOrgNotificationMessage(n)}</span>
                      </span>
                      <span className={styles.notifWhen}>
                        {formatDateBR(n.created_at, {
                          day: "2-digit",
                          month: "2-digit",
                        })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* ABA: PERFIL */}
        {activeTab === "perfil" && (
          <div className={styles.contentGrid}>
            {/* COLUNA PRINCIPAL */}
            <main className={styles.mainCol}>
              {studio.description && (
                <SectionPanel title="Sobre">
                  <p className={styles.bodyText}>{studio.description}</p>
                </SectionPanel>
              )}

              {studio.history && (
                <SectionPanel title="História">
                  <p className={styles.bodyText}>{studio.history}</p>
                </SectionPanel>
              )}

              {/* STREAM AO VIVO */}
              {liveEmbedSrc && (
                <SectionPanel title="Ao Vivo">
                  <iframe
                    src={liveEmbedSrc}
                    className={styles.streamEmbed}
                    allow="autoplay; encrypted-media"
                    allowFullScreen
                    title={`Stream ao vivo de ${studio.name}`}
                  />
                </SectionPanel>
              )}

              {/* CANAL OFFLINE */}
              {studioStream && !liveEmbedSrc && (
                <SectionPanel title="Streaming">
                  <div className={styles.channelCards}>
                    {studioStream.twitch_channel && (
                      <a
                        href={`https://twitch.tv/${studioStream.twitch_channel}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${styles.channelCard} ${styles.channelCardTwitch}`}
                      >
                        <BroadcastIcon size={20} />
                        <div className={styles.channelCardInfo}>
                          <span className={styles.channelCardPlatform}>Twitch</span>
                          <span className={styles.channelCardName}>{studioStream.twitch_channel}</span>
                        </div>
                        <span className={styles.channelCardOffline}>Offline</span>
                      </a>
                    )}
                    {studioStream.youtube_channel_id && (
                      <a
                        href={`https://youtube.com/channel/${studioStream.youtube_channel_id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`${styles.channelCard} ${styles.channelCardYoutube}`}
                      >
                        <BroadcastIcon size={20} />
                        <div className={styles.channelCardInfo}>
                          <span className={styles.channelCardPlatform}>YouTube</span>
                          <span className={styles.channelCardName}>Ver canal</span>
                        </div>
                        <span className={styles.channelCardOffline}>Offline</span>
                      </a>
                    )}
                  </div>
                </SectionPanel>
              )}

              {/* JOGOS — a seção existe para quem publica mesmo sem nenhum
                  item, senão o dono de estúdio novo não vê onde o jogo entra. */}
              {(studioGames.length > 0 || canEdit) && (
                <SectionPanel title="Jogos">
                  {studioGames.length === 0 ? (
                    <EmptyProductSection label="jogo" tab="games" slug={slug} styles={styles} />
                  ) : (
                    <div className={styles.gameCardList}>
                      {studioGames.map((g, idx) => (
                        <GameCard key={g.id} game={g} priority={idx === 0} />
                      ))}
                    </div>
                  )}
                </SectionPanel>
              )}

              {/* JOGOS DE TABULEIRO */}
              {(studioBoardGames.length > 0 || canEdit) && (
                <SectionPanel title="Jogos de Tabuleiro">
                  {studioBoardGames.length === 0 ? (
                    <EmptyProductSection label="jogo de mesa" tab="boardgames" slug={slug} styles={styles} />
                  ) : (
                    <div className={styles.gameCardList}>
                      {studioBoardGames.map((bg) => (
                        <BoardGameCard key={bg.id} boardgame={bg} />
                      ))}
                    </div>
                  )}
                </SectionPanel>
              )}

              {/* LIVROS E QUADRINHOS */}
              {(studioBooks.length > 0 || canEdit) && (
                <SectionPanel title="Livros e Quadrinhos">
                  {studioBooks.length === 0 ? (
                    <EmptyProductSection label="livro ou quadrinho" tab="books" slug={slug} styles={styles} />
                  ) : (
                    <div className={styles.gameCardList}>
                      {studioBooks.map((b) => (
                        <BookCard key={b.id} book={b} />
                      ))}
                    </div>
                  )}
                </SectionPanel>
              )}

              {/* ASSETS */}
              {(studioAssets.length > 0 || canEdit) && (
                <SectionPanel title="Assets">
                  {studioAssets.length === 0 ? (
                    <EmptyProductSection label="asset" tab="assets" slug={slug} styles={styles} />
                  ) : (
                    <div className={styles.gameCardList}>
                      {studioAssets.map((item) => (
                        <AssetCard key={item.id} asset={item} />
                      ))}
                    </div>
                  )}
                </SectionPanel>
              )}
            </main>

            {/* BARRA LATERAL */}
            <aside className={styles.sideCol}>
              {studio.address && (
                <SectionPanel title="Endereço">
                  <AddressDisplay address={studio.address} />
                </SectionPanel>
              )}

              {studio.contacts?.length > 0 && (
                <SectionPanel title="Contatos">
                  <ul className={styles.contactList}>
                    {studio.contacts.map((c) => (
                      <ContatoItem key={c.id ?? c.type} item={c} />
                    ))}
                  </ul>
                </SectionPanel>
              )}

              {/* Serviços prestados: o que o estúdio faz para outros times. O
                  card fica aqui, na barra lateral, porque é informação de
                  "contratar" — não de "conhecer a equipe". */}
              {(studio.services?.length > 0 || canEdit) && (
                <SectionPanel title="Serviços">
                  {studio.services?.length > 0 ? (
                    <>
                      <ul className={styles.serviceList}>
                        {studio.services.map((service) => {
                          const price = formatPriceWithNote(service.price, service.price_note);
                          return (
                            <li key={service.id} className={styles.serviceItem}>
                              <span className={styles.serviceName}>{service.name}</span>
                              {service.summary && <span className={styles.serviceSummary}>{service.summary}</span>}
                              {price && <span className={styles.servicePrice}>{price}</span>}
                            </li>
                          );
                        })}
                      </ul>
                      {studio.id && viewer.isMember && (
                        <div className={styles.serviceContact}>
                          <SendMessageButton targetType="studio" targetId={studio.id} className={actionStyles.btnOutline} />
                        </div>
                      )}
                    </>
                  ) : (
                    <p className={styles.emptyHint}>
                      Nenhum serviço declarado.{" "}
                      <Link href={`/estudios/${slug}/configuracoes?tab=services`} className={styles.inlineLink}>
                        Declarar serviços
                      </Link>
                    </p>
                  )}
                </SectionPanel>
              )}

              {studio.cnpj && (
                <SectionPanel title="CNPJ">
                  <span className={styles.bodyText}>{studio.cnpj}</span>
                </SectionPanel>
              )}

              {canEdit && !studio.address && !studio.cnpj && (studio.contacts?.length ?? 0) === 0 && (
                <SectionPanel title="Informações">
                  <p className={styles.emptyHint}>
                    Adicione endereço, CNPJ e contatos nas{" "}
                    <Link href={`/estudios/${slug}/configuracoes`} className={styles.inlineLink}>
                      configurações do estúdio
                    </Link>
                    .
                  </p>
                </SectionPanel>
              )}

              {/* MEMBROS */}
              <SectionPanel title={`Membros (${studio.members?.length ?? 0})`}>
                {studio.members?.length > 0 ? (
                  <ul className={styles.memberList}>
                    {studio.members.map((m) => (
                      <li key={m.user_id ?? m.id} className={styles.memberItem}>
                        <Link href={`/perfil/${m.username}`} className={styles.memberLink}>
                          <Avatar src={m.avatar_url || "/images/avatar.png"} size={32} alt={m.username} />
                          <div className={styles.memberInfo}>
                            <span className={styles.memberName}>{m.display_name || m.username}</span>
                            {m.roles?.length > 0 && <span className={styles.memberRoles}>{m.roles.join(", ")}</span>}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.emptyHint}>
                    Nenhum membro ainda.{" "}
                    {canEdit && (
                      <Link href={`/estudios/${slug}/configuracoes`} className={styles.inlineLink}>
                        Convidar membros
                      </Link>
                    )}
                  </p>
                )}
              </SectionPanel>

              {/* RELACIONAMENTOS */}
              {(relationships.accepted.length > 0 ||
                relationships.pending_incoming.length > 0 ||
                relationships.pending_outgoing.length > 0 ||
                canEdit) && (
                <SectionPanel title="Relacionamentos">
                  {/* Aceitos */}
                  {relationships.accepted.length > 0 && (
                    <ul className={styles.relList}>
                      {relationships.accepted.map((r) => (
                        <li key={r.id} className={styles.relCard}>
                          <Link href={`/estudios/${r.other_slug}`} className={styles.relCardLink}>
                            {r.other_logo_url ? (
                              <Image src={r.other_logo_url} alt={r.other_name} width={32} height={32} className={styles.relCardLogo} />
                            ) : (
                              <span className={styles.relCardInitial}>{r.other_name?.[0]?.toUpperCase() ?? "?"}</span>
                            )}
                            <div className={styles.relCardInfo}>
                              <span className={styles.relCardName}>{r.other_name}</span>
                              <span className={styles.relTypeBadge}>{RELATIONSHIP_TYPE_LABELS[r.relationship_type] ?? r.relationship_type}</span>
                            </div>
                          </Link>
                          {canEdit && (
                            <button className={styles.relRemoveBtn} title="Encerrar relacionamento" onClick={() => handleRemoveRelationship(r.id)}>
                              ✕
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* Pendentes recebidas (só para admin) */}
                  {canEdit && relationships.pending_incoming.length > 0 && (
                    <div className={styles.relPendingSection}>
                      <p className={styles.relPendingLabel}>Solicitações recebidas</p>
                      <ul className={styles.relList}>
                        {relationships.pending_incoming.map((r) => (
                          <li key={r.id} className={styles.relPendingCard}>
                            <Link href={`/estudios/${r.other_slug}`} className={styles.relCardLink}>
                              {r.other_logo_url ? (
                                <Image src={r.other_logo_url} alt={r.other_name} width={32} height={32} className={styles.relCardLogo} />
                              ) : (
                                <span className={styles.relCardInitial}>{r.other_name?.[0]?.toUpperCase() ?? "?"}</span>
                              )}
                              <div className={styles.relCardInfo}>
                                <span className={styles.relCardName}>{r.other_name}</span>
                                <span className={styles.relTypeBadge}>{RELATIONSHIP_TYPE_LABELS[r.relationship_type] ?? r.relationship_type}</span>
                              </div>
                            </Link>
                            <div className={styles.relRespondBtns}>
                              <button className={styles.relAcceptBtn} onClick={() => handleRespondRelationship(r.id, "accept")}>
                                Aceitar
                              </button>
                              <button className={styles.relRejectBtn} onClick={() => handleRespondRelationship(r.id, "reject")}>
                                Recusar
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Pendentes enviadas */}
                  {relationships.pending_outgoing.length > 0 && (
                    <div className={styles.relPendingSection}>
                      <p className={styles.relPendingLabel}>Aguardando aprovação</p>
                      <ul className={styles.relList}>
                        {relationships.pending_outgoing.map((r) => (
                          <li key={r.id} className={styles.relPendingCard}>
                            <Link href={`/estudios/${r.other_slug}`} className={styles.relCardLink}>
                              {r.other_logo_url ? (
                                <Image src={r.other_logo_url} alt={r.other_name} width={32} height={32} className={styles.relCardLogo} />
                              ) : (
                                <span className={styles.relCardInitial}>{r.other_name?.[0]?.toUpperCase() ?? "?"}</span>
                              )}
                              <div className={styles.relCardInfo}>
                                <span className={styles.relCardName}>{r.other_name}</span>
                                <span className={styles.relTypeBadge}>{RELATIONSHIP_TYPE_LABELS[r.relationship_type] ?? r.relationship_type}</span>
                              </div>
                            </Link>
                            <span className={styles.relPendingChip}>pendente</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Formulário de solicitação (só admin) */}
                  {canEdit && (
                    <div className={styles.relRequestSection}>
                      {relFormOpen ? (
                        <form className={styles.relForm} onSubmit={handleRequestRelationship}>
                          <input
                            type="text"
                            className={styles.relFormInput}
                            placeholder="Slug do estúdio (ex: acme-games)"
                            value={relForm.targetSlug}
                            onChange={(e) =>
                              setRelForm((f) => ({
                                ...f,
                                targetSlug: e.target.value,
                              }))
                            }
                            required
                          />
                          <select
                            className={styles.relFormSelect}
                            value={relForm.type}
                            onChange={(e) =>
                              setRelForm((f) => ({
                                ...f,
                                type: e.target.value,
                              }))
                            }
                          >
                            {Object.entries(RELATIONSHIP_TYPE_LABELS).map(([val, label]) => (
                              <option key={val} value={val}>
                                {label}
                              </option>
                            ))}
                          </select>
                          <div className={styles.relFormActions}>
                            <button type="submit" className={styles.relFormBtn} disabled={relFormLoading}>
                              {relFormLoading ? "Enviando…" : "Enviar solicitação"}
                            </button>
                            <button
                              type="button"
                              className={styles.relCancelFormBtn}
                              onClick={() => {
                                setRelFormOpen(false);
                                setRelForm({ targetSlug: "", type: "partner" });
                              }}
                            >
                              Cancelar
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button className={styles.relRequestToggle} onClick={() => setRelFormOpen(true)}>
                          + Solicitar relacionamento
                        </button>
                      )}
                    </div>
                  )}

                  {!canEdit &&
                    relationships.accepted.length === 0 &&
                    relationships.pending_incoming.length === 0 &&
                    relationships.pending_outgoing.length === 0 && <p className={styles.emptyHint}>Nenhum relacionamento ainda.</p>}
                </SectionPanel>
              )}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}
