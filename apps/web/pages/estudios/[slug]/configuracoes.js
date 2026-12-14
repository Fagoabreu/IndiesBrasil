"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import Image from "next/image";
import Link from "next/link";
import { Spinner } from "@primer/react";
import {
  ArrowLeftIcon,
  PersonIcon,
  PeopleIcon,
  MailIcon,
  PackageIcon,
  TableIcon,
  BookIcon,
  BroadcastIcon,
  ArchiveIcon,
  ToolsIcon,
} from "@primer/octicons-react";

import { useUser } from "@/context/UserContext";
import SeoHead from "@/components/SeoHead";
import AddressFormFields from "@/components/Address/AddressFormFields";
import ContactValueFields from "@/components/Portfolio/Contatos/ContactValueFields";
import ContatoItem from "@/components/Portfolio/Contatos/ContatoItem";
import StatusMessageComponent from "@/components/StatusMessage/StatusMessageComponent";
import ImageUploader from "@/components/ImageTools/ImageUploader/ImageUploader";
import ContentRatingBadge from "@/components/ContentRatingBadge";
import ContentRatingModal from "@/components/ContentRatingModal";
import AiUsageBadge from "@/components/AiUsageBadge";
import AiUsageModal from "@/components/AiUsageModal";
import ConfirmDialog from "@/components/ConfirmDialog/ConfirmDialog";
import InviteMemberField from "@/components/Studio/InviteMemberField";
import AssetEditor from "@/components/Studio/AssetEditor/AssetEditor";
import StudioServicesEditor from "@/components/Studio/StudioServicesEditor/StudioServicesEditor";
import GameBuildsEditor from "@/components/Studio/GameBuildsEditor/GameBuildsEditor";
import VerificationBadge from "@/components/Verification/VerificationBadge";
import { normalizeMemberQuery } from "@/context/dataHooks/UseUserSuggest";
import { MAX_GAME_GENRES, normalizeSelection } from "@/lib/gameGenres";
import { MAX_GAME_TAGS, parseTagInput } from "@/lib/gameTags";
import GenreSuggest from "@/components/Studio/GenreSuggest/GenreSuggest";
import { PageShell } from "@/components/ui/organisms";
import styles from "./configuracoes.module.css";
import { SITE_NAME } from "@/lib/seo";
import { formatDateBR } from "@/lib/dateFormat";

const PLATFORM_OPTIONS = [
  ["windows", "Windows"],
  ["macos", "macOS"],
  ["linux", "Linux"],
  ["ps5", "PlayStation 5"],
  ["ps4", "PlayStation 4"],
  ["xbox_series", "Xbox Series"],
  ["xbox_one", "Xbox One"],
  ["switch", "Nintendo Switch"],
  ["ios", "iOS"],
  ["android", "Android"],
  ["browser", "Navegador"],
];

const STORE_TYPES = [
  { id: 1, name: "Steam" },
  { id: 2, name: "itch.io" },
  { id: 3, name: "Epic Games Store" },
  { id: 4, name: "GOG" },
  { id: 5, name: "Google Play" },
  { id: 6, name: "App Store" },
  { id: 7, name: "Xbox" },
  { id: 8, name: "PlayStation" },
];

const STAGE_LABELS = {
  concept: "Conceito",
  prototype: "Protótipo",
  alpha: "Alpha",
  beta: "Beta",
  early_access: "Acesso Antecipado",
  released: "Lançado",
  cancelled: "Cancelado",
};

const BG_CATEGORY_LABELS = {
  board_game: "Tabuleiro",
  card_game: "Cartas",
  rpg: "RPG de Mesa",
  dice_game: "Dados",
  miniature: "Miniaturas",
  party_game: "Party Game",
};

const BG_STAGE_LABELS = {
  concept: "Conceito",
  prototype: "Protótipo",
  crowdfunding: "Financiamento Coletivo",
  production: "Em Produção",
  released: "Lançado",
  cancelled: "Cancelado",
};

const BOOK_TYPE_LABELS = {
  book: "Livro",
  comic: "Quadrinho",
  manga: "Mangá",
  graphic_novel: "Romance Gráfico",
  zine: "Zine",
  artbook: "Artbook",
  rpg_manual: "Manual de RPG",
  other: "Outro",
};

const BOOK_STAGE_LABELS = {
  concept: "Conceito",
  writing: "Escrevendo",
  crowdfunding: "Financiamento Coletivo",
  production: "Em Produção",
  released: "Publicado",
  cancelled: "Cancelado",
};

const BOOK_STORE_TYPES = [
  { id: 1, name: "Amazon" },
  { id: 2, name: "Submarino" },
  { id: 3, name: "Americanas" },
  { id: 4, name: "Magazine Luíza" },
  { id: 5, name: "Mercado Livre" },
  { id: 6, name: "Livraria Cultura" },
  { id: 7, name: "Martins Fontes" },
  { id: 8, name: "Estante Virtual" },
  { id: 9, name: "Travessa" },
  { id: 10, name: "Saraiva" },
  { id: 11, name: "Loja própria" },
  { id: 12, name: "Catarse" },
  { id: 13, name: "Apoia.se" },
  { id: 14, name: "Kickante" },
  { id: 15, name: "Loja física" },
];

const EMPTY_ADDRESS = {
  street: "",
  number: "",
  complement: "",
  neighborhood: "",
  city: "",
  state: "",
  zip_code: "",
  country: "Brasil",
};

/**
 * Seções das configurações — a lista única que o painel de botões desenha.
 *
 * A lista é fixa e curta, mas vive fora do componente por dois motivos: o
 * `activeTab` inicial valida `?tab=` contra ela (o botão "Editar" da página do
 * asset abre `?tab=assets`), e as descrições ficam ao lado do rótulo em vez de
 * espalhadas no JSX.
 *
 * Painel em vez de abas: eram oito itens numa faixa com `overflow-x: auto`, e
 * numa tela estreita as últimas seções ficavam para fora da área visível sem
 * nenhuma pista de que existiam.
 */
const STUDIO_TABS = [
  { id: "profile", label: "Perfil", description: "Dados, descrição e endereço", icon: PersonIcon },
  { id: "team", label: "Equipe", description: "Membros, papéis e convites", icon: PeopleIcon },
  { id: "contacts", label: "Contatos", description: "Canais e redes sociais", icon: MailIcon },
  { id: "games", label: "Jogos", description: "Jogos digitais", icon: PackageIcon },
  { id: "boardgames", label: "Jogos de Mesa", description: "Tabuleiro, cartas e RPG", icon: TableIcon },
  { id: "books", label: "Publicações", description: "Livros, quadrinhos e PDFs", icon: BookIcon },
  { id: "streaming", label: "Streaming", description: "Canais da Twitch e YouTube", icon: BroadcastIcon },
  { id: "assets", label: "Assets", description: "Pacotes para game dev", icon: ArchiveIcon },
  { id: "services", label: "Serviços", description: "O que o estúdio presta", icon: ToolsIcon },
];

const STUDIO_TAB_IDS = STUDIO_TABS.map((tab) => tab.id);

/** "29 de novembro de 2026" — datas do selo, no formato que a ficha usa. */
const LONG_DATE = { day: "2-digit", month: "long", year: "numeric" };

function addrToForm(addr) {
  if (!addr) return EMPTY_ADDRESS;
  return {
    street: addr.street || "",
    number: addr.number || "",
    complement: addr.complement || "",
    neighborhood: addr.neighborhood || "",
    city: addr.city || "",
    state: addr.state || "",
    zip_code: addr.zip_code || "",
    country: addr.country || "Brasil",
  };
}

export default function ConfiguracoesPage() {
  const router = useRouter();
  const { slug } = router.query;
  const { loadingUser } = useUser();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState({ type: null, text: "" });

  // Campos básicos
  const [name, setName] = useState("");
  const [pitch, setPitch] = useState("");
  const [description, setDescription] = useState("");
  const [history, setHistory] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [foundedAt, setFoundedAt] = useState("");
  const [website, setWebsite] = useState("");

  // Selo "CNPJ conferido": pedido e estado da conferência. Separado dos campos
  // do formulário porque não é um campo — é o resultado de uma decisão da
  // administração sobre o CNPJ já cadastrado.
  const [cnpjVerification, setCnpjVerification] = useState(null);
  const [requestingSeal, setRequestingSeal] = useState(false);
  const [sealMsg, setSealMsg] = useState({ type: null, text: "" });

  // Selo "Domínio verificado": desafio `TXT` e estado da conferência no DNS.
  // Fica à parte do selo de CNPJ porque o caminho é outro (automático) e o
  // painel precisa mostrar duas linhas de registro para copiar.
  const [domainVerification, setDomainVerification] = useState(null);
  const [domainSealBusy, setDomainSealBusy] = useState(null);
  const [domainSealMsg, setDomainSealMsg] = useState({ type: null, text: "" });

  // Endereço
  const [hasAddress, setHasAddress] = useState(false);
  const [address, setAddress] = useState(EMPTY_ADDRESS);

  // Membros
  const [members, setMembers] = useState([]);
  const [ownerId, setOwnerId] = useState(null);
  const [removingUsername, setRemovingUsername] = useState(null);
  const [roleUsername, setRoleUsername] = useState(null);
  const [memberMsg, setMemberMsg] = useState({ type: null, text: "" });

  // Os controles de permissão só aparecem para o responsável. A API também
  // recusa qualquer outro — aqui é só para não oferecer um botão que falha.
  const [viewerIsOwner, setViewerIsOwner] = useState(false);

  // Seção ativa
  // `?tab=` permite abrir direto numa seção (o botão "Editar" da página do asset
  // aponta para `?tab=assets`). Lido na montagem, não por efeito: espelhar o
  // endereço em estado por efeito disparia `react-hooks/set-state-in-effect`
  // por um valor que já está disponível no primeiro render.
  const [activeTab, setActiveTab] = useState(() => {
    const requested = typeof router.query.tab === "string" ? router.query.tab : "";
    return STUDIO_TAB_IDS.includes(requested) ? requested : "profile";
  });

  // Vindo de `/estudios/novo?welcome=1` — ver o aviso no topo da página.
  const welcome = router.query.welcome === "1";
  const [activeGameTab, setActiveGameTab] = useState("info");

  // Convites
  const [inviteUsername, setInviteUsername] = useState("");
  const [inviteMsg, setInviteMsg] = useState({ type: null, text: "" });
  const [inviting, setInviting] = useState(false);
  const [pendingInvites, setPendingInvites] = useState([]);
  const [cancellingId, setCancellingId] = useState(null);

  // Contatos
  const [contacts, setContacts] = useState([]);
  const [contactTypes, setContactTypes] = useState([]);
  const [newContactTypeId, setNewContactTypeId] = useState("");
  const [newContactValue, setNewContactValue] = useState("");
  const [contactMsg, setContactMsg] = useState({ type: null, text: "" });
  const [addingContact, setAddingContact] = useState(false);
  const [deletingContactId, setDeletingContactId] = useState(null);

  // Jogos
  const [games, setGames] = useState([]);
  const [newGameName, setNewGameName] = useState("");
  const [newGameGenre, setNewGameGenre] = useState("");
  const [newGameStage, setNewGameStage] = useState("concept");
  const [creatingGame, setCreatingGame] = useState(false);
  const [gameMsg, setGameMsg] = useState({ type: null, text: "" });
  // Exclusão de jogo: o diálogo guarda o jogo-alvo (slug + nome); o erro da
  // própria ação fica no diálogo, e `deletingGame` bloqueia o fechamento
  // enquanto o DELETE corre.
  const [gameToDelete, setGameToDelete] = useState(null);
  const [deletingGame, setDeletingGame] = useState(false);
  const [deleteGameError, setDeleteGameError] = useState(null);

  // Catálogo de gêneros (árvore gênero › subgênero). Carregado uma vez: é o
  // mesmo para todos os jogos do estúdio, e o `<optgroup>` precisa dos filhos
  // aninhados.
  const [gameGenreTree, setGameGenreTree] = useState([]);
  const genreNodes = gameGenreTree.flatMap((parent) => [parent, ...parent.children]);

  // Jogos de Mesa
  const [boardgames, setBoardgames] = useState([]);
  const [newBoardgameName, setNewBoardgameName] = useState("");
  const [newBoardgameCategory, setNewBoardgameCategory] = useState("board_game");
  const [newBoardgameStage, setNewBoardgameStage] = useState("concept");
  const [creatingBoardgame, setCreatingBoardgame] = useState(false);
  const [boardgameMsg, setBoardgameMsg] = useState({ type: null, text: "" });
  // Exclusão de jogo de mesa: mesmo desenho da exclusão de jogo — o diálogo
  // guarda o alvo (slug + nome) e o erro da ação fica nele, não na lista.
  const [boardgameToDelete, setBoardgameToDelete] = useState(null);
  const [deletingBoardgame, setDeletingBoardgame] = useState(false);
  const [deleteBoardgameError, setDeleteBoardgameError] = useState(null);

  // Publicações (livros/quadrinhos)
  const [books, setBooks] = useState([]);
  const [newBookTitle, setNewBookTitle] = useState("");
  const [newBookType, setNewBookType] = useState("book");
  const [newBookStage, setNewBookStage] = useState("concept");
  const [creatingBook, setCreatingBook] = useState(false);
  const [bookMsg, setBookMsg] = useState({ type: null, text: "" });
  const [deletingBookSlug, setDeletingBookSlug] = useState(null);

  // Edição de publicação
  const [editingBookSlug, setEditingBookSlug] = useState(null);
  const [editBookForm, setEditBookForm] = useState(null);
  const [loadingBookEdit, setLoadingBookEdit] = useState(false);
  const [savingBook, setSavingBook] = useState(false);
  const [editBookMsg, setEditBookMsg] = useState({ type: null, text: "" });
  const [activeBookTab, setActiveBookTab] = useState("info");

  // Upload de PDF do livro
  const [uploadingBookPdf, setUploadingBookPdf] = useState(false);
  const bookPdfInputRef = useRef(null);
  const [pendingBookPdfSlug, setPendingBookPdfSlug] = useState(null);

  // Streaming
  const [twitchChannel, setTwitchChannel] = useState("");
  const [youtubeChannelId, setYoutubeChannelId] = useState("");

  // Edição de jogo de mesa
  const [editingBoardgameSlug, setEditingBoardgameSlug] = useState(null);
  const [editBoardgameForm, setEditBoardgameForm] = useState(null);
  const [loadingBoardgameEdit, setLoadingBoardgameEdit] = useState(false);
  const [savingBoardgame, setSavingBoardgame] = useState(false);
  const [editBoardgameMsg, setEditBoardgameMsg] = useState({
    type: null,
    text: "",
  });

  // Mídia de jogo de mesa
  const [activeBgTab, setActiveBgTab] = useState("info");
  const [bgVideos, setBgVideos] = useState([]);
  const [bgNewVideoUrl, setBgNewVideoUrl] = useState("");
  const [bgNewVideoCaption, setBgNewVideoCaption] = useState("");
  const [bgAddingVideo, setBgAddingVideo] = useState(false);
  const [bgRemovingVideoId, setBgRemovingVideoId] = useState(null);
  const [bgVideoMsg, setBgVideoMsg] = useState({ type: null, text: "" });

  // Edição de jogo
  const [editingGameSlug, setEditingGameSlug] = useState(null);
  const [editGameForm, setEditGameForm] = useState(null);
  const [loadingGameEdit, setLoadingGameEdit] = useState(false);
  const [savingGame, setSavingGame] = useState(false);
  const [editGameMsg, setEditGameMsg] = useState({ type: null, text: "" });

  // Vídeos do jogo
  const [gameVideos, setGameVideos] = useState([]);
  const [newVideoUrl, setNewVideoUrl] = useState("");
  const [newVideoCaption, setNewVideoCaption] = useState("");
  const [addingVideo, setAddingVideo] = useState(false);
  const [removingVideoId, setRemovingVideoId] = useState(null);
  const [videoMsg, setVideoMsg] = useState({ type: null, text: "" });

  // Classificação indicativa
  const [ratingModal, setRatingModal] = useState(null);

  // Declaração de uso de IA
  const [aiModal, setAiModal] = useState(null);

  /**
   * Carrega o estúdio e preenche o formulário.
   *
   * É o **único** lugar que popula estes campos. Antes existia uma segunda
   * cópia dentro do efeito de carregamento, e ela ficou para trás quando
   * `viewerIsOwner` foi acrescentado aqui: os controles de permissão passaram a
   * depender de um `fetchStudio()` que só rodava depois de remover um membro —
   * daí o botão "Conceder acesso" só aparecer após uma remoção. Duas cópias do
   * mesmo carregamento divergem em silêncio.
   *
   * `useCallback` porque o efeito de carregamento chama esta função e ela
   * precisa ser estável na lista de dependências.
   */
  const fetchStudio = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}`, {
        credentials: "include",
      });
      const data = await res.json();

      // Estúdio inexistente volta para a listagem; os outros erros, para a
      // página do estúdio.
      if (!res.ok || data.status_code) {
        const destino = data.status_code === 404 ? "/estudios" : `/estudios/${slug}`;
        router.replace(destino);
        return;
      }

      // A página é de edição: só responsável e administradores entram. Esta
      // checagem aceitava qualquer membro, enquanto `fetchStudio` já exigia
      // responsável/admin — a divergência entre as duas cópias.
      const isOwner = data.viewer?.isOwner;
      const isAdmin = data.viewer?.isAdmin;
      if (!isOwner && !isAdmin) {
        router.replace(`/estudios/${slug}`);
        return;
      }

      setViewerIsOwner(Boolean(isOwner));

      setName(data.name || "");
      setPitch(data.pitch || "");
      setDescription(data.description || "");
      setHistory(data.history || "");
      setCnpj(data.cnpj || "");
      setWebsite(data.website || "");
      setFoundedAt(data.founded_at ? data.founded_at.slice(0, 10) : "");
      setTwitchChannel(data.twitch_channel || "");
      setYoutubeChannelId(data.youtube_channel_id || "");
      if (data.address) {
        setHasAddress(true);
        setAddress(addrToForm(data.address));
      }
      setMembers(data.members || []);
      setOwnerId(data.owner_id ?? null);
    } finally {
      setLoading(false);
    }
  }, [slug, router]);

  /**
   * Estado dos dois selos do estúdio.
   *
   * Carregado à parte de `fetchStudio`: a rota exige administrar o estúdio, e um
   * 403 aqui não pode derrubar o formulário inteiro (é o que aconteceria se a
   * falha subisse pelo `fetchStudio`, que redireciona em erro).
   */
  const fetchVerifications = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/verification`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setCnpjVerification(data.cnpj ?? null);
        setDomainVerification(data.site_domain ?? null);
      }
    } catch {
      // Sem estado carregado a seção mostra "ainda não solicitado" — que é o
      // certo para quem nunca pediu e não bloqueia nada do formulário.
    }
  }, [slug]);

  /**
   * Pede a conferência do CNPJ.
   *
   * A tela não decide se o pedido é válido (CNPJ válido, endereço, contato): a
   * API responde 400 dizendo o que falta, e a mensagem é exibida como veio —
   * duplicar a regra aqui faria as duas divergirem.
   */
  async function requestCnpjSeal() {
    setSealMsg({ type: null, text: "" });
    setRequestingSeal(true);

    try {
      const res = await fetch(`/api/v1/studios/${slug}/verification`, { method: "POST", credentials: "include" });
      const data = await res.json();

      if (!res.ok) throw new Error(data.message || "Não foi possível solicitar a conferência.");

      setCnpjVerification(data.cnpj ?? null);
      setSealMsg({
        type: "success",
        text: "Pedido enviado. A administração confere o CNPJ e a resposta chega pelas notificações do estúdio.",
      });
    } catch (err) {
      setSealMsg({ type: "error", text: err.message });
    } finally {
      setRequestingSeal(false);
    }
  }

  /**
   * Cria (ou reaproveita) o desafio `TXT` do domínio declarado.
   *
   * `check` distingue os dois botões: gerar o desafio não toca no DNS, conferir
   * lê o registro. A tela não valida o site — quem normaliza e recusa domínio
   * improvável é a API, e a mensagem dela é a que aparece.
   */
  async function submitDomainSeal({ check = false } = {}) {
    setDomainSealMsg({ type: null, text: "" });
    setDomainSealBusy(check ? "check" : "request");

    try {
      const res = await fetch(`/api/v1/studios/${slug}/verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ kind: "site_domain", check }),
      });
      const data = await res.json();

      if (!res.ok) throw new Error(data.message || "Não foi possível conferir o domínio.");

      setDomainVerification(data.site_domain ?? null);
      setDomainSealMsg({
        type: "success",
        text: check
          ? "Registro encontrado. O selo Domínio verificado está valendo."
          : "Desafio criado. Publique o registro abaixo no DNS do domínio e clique em conferir.",
      });
    } catch (err) {
      setDomainSealMsg({ type: "error", text: err.message });
    } finally {
      setDomainSealBusy(null);
    }
  }

  /**
   * Copia uma linha do desafio.
   *
   * Sem `navigator.clipboard` (contexto não seguro, navegador antigo) o botão
   * avisa em vez de falhar calado: o valor continua na tela para seleção manual.
   */
  async function copyChallenge(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      setDomainSealMsg({ type: "success", text: `${label} copiado.` });
    } catch {
      setDomainSealMsg({ type: "error", text: "Não foi possível copiar. Selecione o texto e copie manualmente." });
    }
  }

  async function fetchInvites() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/invitations`, {
        credentials: "include",
      });
      if (res.ok) setPendingInvites(await res.json());
    } catch {
      // silently ignore
    }
  }

  async function fetchContacts() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/contacts`, {
        credentials: "include",
      });
      if (res.ok) setContacts(await res.json());
    } catch {
      // silently ignore
    }
  }

  async function fetchGames() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/games`, {
        credentials: "include",
      });
      if (res.ok) setGames(await res.json());
    } catch {
      // silently ignore
    }
  }

  async function fetchBoardgames() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/boardgames`, {
        credentials: "include",
      });
      if (res.ok) setBoardgames(await res.json());
    } catch {
      // silently ignore
    }
  }

  async function fetchBooks() {
    if (!slug) return;
    try {
      const res = await fetch(`/api/v1/studios/${slug}/books`, {
        credentials: "include",
      });
      if (res.ok) setBooks(await res.json());
    } catch {
      // silently ignore
    }
  }

  // Classificação indicativa — fechamento do modal (save + refresh)
  async function handleRatingClose(result) {
    if (!result || !ratingModal) {
      setRatingModal(null);
      return;
    }
    const { type, slug } = ratingModal;
    setRatingModal(null);
    try {
      const res = await fetch("/api/v1/content-rating", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action: "save",
          type,
          slug,
          rating: result.rating,
          reasons: result.reasons,
          monetizationFlags: result.monetizationFlags || undefined,
        }),
      });
      if (res.ok) {
        if (type === "game") fetchGames();
        else if (type === "boardgame") fetchBoardgames();
        else if (type === "book") fetchBooks();
      }
    } catch {
      // silently ignore
    }
  }

  /**
   * Fechamento do modal de uso de IA.
   *
   * O modal devolve `true` só quando salvou. Recarregamos a lista do tipo para
   * o selo e o nível exibido refletirem o que a API gravou — sem isso a linha
   * continuaria mostrando o valor anterior até a página recarregar.
   */
  async function handleAiUsageClose(saved) {
    const modal = aiModal;
    setAiModal(null);
    if (!saved || !modal) return;

    if (modal.type === "game") await fetchGames();
    else if (modal.type === "boardgame") await fetchBoardgames();
    else if (modal.type === "book") await fetchBooks();
  }

  useEffect(() => {
    fetch("/api/v1/contact-types", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => Array.isArray(d) && setContactTypes(d))
      .catch(() => {});
  }, []);

  // Catálogo de gêneros: uma vez para a tela inteira. Falha em silêncio deixa o
  // `<select>` vazio, mas não derruba o formulário — gênero é classificação, não
  // pré-requisito para salvar o jogo.
  useEffect(() => {
    fetch("/api/v1/game-genres", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => Array.isArray(data) && setGameGenreTree(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    // All sub-fetches
    const subFetches = () => {
      if (cancelled) return;
      fetchVerifications();
      fetch(`/api/v1/studios/${slug}/invitations`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setPendingInvites(d);
            }),
        )
        .catch(() => {});
      fetch(`/api/v1/studios/${slug}/contacts`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setContacts(d);
            }),
        )
        .catch(() => {});
      fetch(`/api/v1/studios/${slug}/games`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setGames(d);
            }),
        )
        .catch(() => {});
      fetch(`/api/v1/studios/${slug}/boardgames`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setBoardgames(d);
            }),
        )
        .catch(() => {});
      fetch(`/api/v1/studios/${slug}/books`, { credentials: "include" })
        .then(
          (r) =>
            r.ok &&
            r.json().then((d) => {
              if (!cancelled) setBooks(d);
            }),
        )
        .catch(() => {});
    };

    // Um só carregador. `fetchStudio` popula o estúdio inteiro, inclusive
    // `viewerIsOwner`, que decide os controles de permissão — antes este efeito
    // tinha a própria cópia do fetch e não preenchia esse estado.
    fetchStudio()
      .catch(() => {
        // Erro de rede: `fetchStudio` já cuida dos redirecionamentos e libera o
        // `loading`; aqui só evitamos a rejeição não tratada.
      })
      .finally(() => {
        if (!cancelled) subFetches();
      });

    return () => {
      cancelled = true;
    };
  }, [slug, router, fetchStudio, fetchVerifications]);

  function handleAddressChange(field, value) {
    setAddress((prev) => ({ ...prev, [field]: value }));
  }

  async function handleInvite(e) {
    e?.preventDefault?.();
    // O campo aceita `@username` (prefixo de exibição). O username no banco não
    // tem `@`, então ele é removido antes de enviar — mandá-lo devolvia
    // "usuário não encontrado" para algo que estava visivelmente certo na tela.
    const username = normalizeMemberQuery(inviteUsername);
    if (!username) return;
    setInviteMsg({ type: null, text: "" });
    setInviting(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/invitations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username }),
      });
      const data = await res.json();
      if (!res.ok) {
        setInviteMsg({
          type: "error",
          text: data.message || "Erro ao enviar convite.",
        });
        return;
      }
      setInviteUsername("");
      setInviteMsg({
        type: "success",
        text: `Convite enviado para @${username}.`,
      });
      fetchInvites();
    } catch {
      setInviteMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setInviting(false);
    }
  }

  async function handleCreateBook(e) {
    e.preventDefault();
    if (!newBookTitle.trim()) return;
    setBookMsg({ type: null, text: "" });
    setCreatingBook(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/books`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: newBookTitle.trim(),
          book_type: newBookType,
          stage: newBookStage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBookMsg({
          type: "error",
          text: data.message || "Erro ao criar publicação.",
        });
        return;
      }
      setNewBookTitle("");
      setNewBookType("book");
      setNewBookStage("concept");
      setBookMsg({
        type: "success",
        text: `Publicação "${data.title}" criada!`,
      });
      fetchBooks();
      handleOpenBookEdit(data.slug);
    } catch {
      setBookMsg({ type: "error", text: "Erro inesperado. Tente novamente." });
    } finally {
      setCreatingBook(false);
    }
  }

  async function handleDeleteBook(bookSlug, bookTitle) {
    if (
      !confirm(
        `Tem certeza que deseja excluir "${bookTitle}"?\n\nEsta ação removerá o livro/quadrinho, todas as imagens associadas (capa e PDF) e não poderá ser desfeita.`,
      )
    ) {
      return;
    }
    setDeletingBookSlug(bookSlug);
    setBookMsg({ type: null, text: "" });
    try {
      const res = await fetch(`/api/v1/books/${bookSlug}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Erro ao excluir publicação.");
      }
      setEditingBookSlug(null);
      setEditBookForm(null);
      setBookMsg({ type: "success", text: `"${bookTitle}" excluído com sucesso.` });
      fetchBooks();
    } catch (err) {
      setBookMsg({ type: "error", text: err.message });
    } finally {
      setDeletingBookSlug(null);
    }
  }

  /**
   * Exclui o jogo confirmado no `ConfirmDialog`.
   *
   * Em caso de falha o diálogo continua aberto com a mensagem: fechá-lo com erro
   * escondido faria a exclusão malsucedida parecer concluída. A rota já
   * responde 204 no sucesso e remove capa, banner, arquivos e avaliações.
   */
  async function handleConfirmDeleteGame() {
    if (!gameToDelete) return;

    const target = gameToDelete;
    setDeletingGame(true);
    setDeleteGameError(null);
    try {
      const res = await fetch(`/api/v1/games/${target.slug}`, {
        method: "DELETE",
        credentials: "include",
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Erro ao excluir jogo.");
      }

      setGameToDelete(null);
      setGameMsg({ type: "success", text: `Jogo "${target.name}" excluído.` });
      fetchGames();
    } catch (err) {
      setDeleteGameError(err.message);
    } finally {
      setDeletingGame(false);
    }
  }

  async function handleConfirmDeleteBoardgame() {
    if (!boardgameToDelete) return;

    const target = boardgameToDelete;
    setDeletingBoardgame(true);
    setDeleteBoardgameError(null);
    try {
      const res = await fetch(`/api/v1/boardgames/${target.slug}`, {
        method: "DELETE",
        credentials: "include",
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Erro ao excluir jogo de mesa.");
      }

      setBoardgameToDelete(null);
      setBoardgameMsg({ type: "success", text: `Jogo de mesa "${target.name}" excluído.` });
      fetchBoardgames();
    } catch (err) {
      setDeleteBoardgameError(err.message);
    } finally {
      setDeletingBoardgame(false);
    }
  }

  async function handleOpenBookEdit(bookSlug) {
    if (editingBookSlug === bookSlug) {
      setEditingBookSlug(null);
      setEditBookForm(null);
      setEditBookMsg({ type: null, text: "" });
      return;
    }
    setEditingBookSlug(bookSlug);
    setEditBookForm(null);
    setEditBookMsg({ type: null, text: "" });
    setActiveBookTab("info");
    setLoadingBookEdit(true);
    try {
      const res = await fetch(`/api/v1/books/${bookSlug}`, {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        setEditBookMsg({
          type: "error",
          text: data.message || "Erro ao carregar publicação.",
        });
        return;
      }
      setEditBookForm({
        title: data.title || "",
        subtitle: data.subtitle || "",
        short_description: data.short_description || "",
        description: data.description || "",
        book_type: data.book_type || "book",
        stage: data.stage || "concept",
        isbn: data.isbn || "",
        publisher: data.publisher || "",
        edition: data.edition || "",
        pages: data.pages ?? "",
        language: data.language || "Português",
        release_date: data.release_date ? data.release_date.slice(0, 10) : "",
        website_url: data.website_url || "",
        buy_url: data.buy_url || "",
        cover_url_external: data.cover_url_external || "",
        pdf_url: data.pdf_url || "",
        pdf_file_url: data.pdf_file_url || "",
        store_pages:
          data.store_pages?.map((sp) => ({
            store_type_id: sp.store_type_id,
            page_url: sp.page_url || "",
            price: sp.price == null ? "" : String(sp.price),
          })) || [],
      });
    } finally {
      setLoadingBookEdit(false);
    }
  }

  async function handleSaveBook(e) {
    e.preventDefault();
    if (!editBookForm.title.trim()) return;
    setEditBookMsg({ type: null, text: "" });
    setSavingBook(true);
    try {
      const payload = {
        ...editBookForm,
        title: editBookForm.title.trim(),
        pages: editBookForm.pages === "" ? null : Number.parseInt(editBookForm.pages, 10),
      };
      // Só incluir store_pages se o usuário interagiu com a aba Lojas
      if (Array.isArray(editBookForm.store_pages)) {
        const filledStores = editBookForm.store_pages
          .filter((sp) => sp.store_type_id && sp.page_url.trim())
          .map((sp) => ({
            store_type_id: Number(sp.store_type_id),
            page_url: sp.page_url.trim(),
            price: sp.price === "" ? null : Number(sp.price),
          }));
        payload.store_pages = filledStores;
      }
      const res = await fetch(`/api/v1/books/${editingBookSlug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditBookMsg({
          type: "error",
          text: data.message || "Erro ao salvar publicação.",
        });
        return;
      }
      setEditBookMsg({
        type: "success",
        text: "Publicação atualizada com sucesso!",
      });
      fetchBooks();
      if (data.slug && data.slug !== editingBookSlug) {
        setEditingBookSlug(data.slug);
      }
    } catch {
      setEditBookMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setSavingBook(false);
    }
  }

  /** Sobe a capa recortada do livro. O recorte e o modal ficam no ImageUploader. */
  async function uploadBookCover(bookSlug, blob) {
    try {
      const formData = new FormData();
      formData.append("file", blob);
      formData.append("imgType", "cover");
      const res = await fetch(`/api/v1/books/${bookSlug}/images`, {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) throw new Error("Falha no upload da imagem.");
      fetchBooks();
    } catch {
      setEditBookMsg({
        type: "error",
        text: "Erro ao enviar capa da publicação.",
      });
    }
  }

  /** ─── Upload de PDF da publicação ─── */

  function openBookPdfPicker(bookSlug) {
    setPendingBookPdfSlug(bookSlug);
    bookPdfInputRef.current?.click();
  }

  function handleBookPdfSelected(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    handleBookPdfUpload(pendingBookPdfSlug, file);
  }

  async function handleBookPdfUpload(bookSlug, file) {
    // Validacao client-side: limite de 50 MB
    const MAX_PDF_SIZE = 50 * 1024 * 1024;
    if (file.size > MAX_PDF_SIZE) {
      setEditBookMsg({
        type: "error",
        text: `O arquivo excede o limite de 50 MB. O PDF enviado tem ${(file.size / (1024 * 1024)).toFixed(1)} MB.`,
      });
      return;
    }

    setUploadingBookPdf(true);
    setEditBookMsg({ type: null, text: "" });
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`/api/v1/books/${bookSlug}/pdf`, {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Falha no upload do PDF.");
      setEditBookMsg({
        type: "success",
        text: "PDF enviado com sucesso.",
      });
      // Atualiza o formulário para exibir o novo PDF
      setEditBookForm((f) => (f ? { ...f, pdf_file_url: data.url } : f));
    } catch (err) {
      setEditBookMsg({
        type: "error",
        text: err.message || "Erro ao enviar o PDF.",
      });
    } finally {
      setUploadingBookPdf(false);
    }
  }

  async function handleCreateGame(e) {
    e.preventDefault();
    if (!newGameName.trim()) return;
    setGameMsg({ type: null, text: "" });
    setCreatingGame(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/games`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: newGameName.trim(),
          genre_names: newGameGenre ? [newGameGenre] : [],
          stage: newGameStage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGameMsg({
          type: "error",
          text: data.message || "Erro ao criar jogo.",
        });
        return;
      }
      setNewGameName("");
      setNewGameGenre("");
      setNewGameStage("concept");
      setGameMsg({ type: "success", text: `Jogo "${data.name}" criado!` });
      fetchGames();
      // Abrir o formulário de edição do jogo recém-criado
      handleOpenGameEdit(data.slug);
    } catch {
      setGameMsg({ type: "error", text: "Erro inesperado. Tente novamente." });
    } finally {
      setCreatingGame(false);
    }
  }

  async function handleOpenGameEdit(gameSlug) {
    if (editingGameSlug === gameSlug) {
      setEditingGameSlug(null);
      setEditGameForm(null);
      setGameVideos([]);
      setNewVideoUrl("");
      setNewVideoCaption("");
      setVideoMsg({ type: null, text: "" });
      return;
    }
    setEditingGameSlug(gameSlug);
    setEditGameForm(null);
    setGameVideos([]);
    setNewVideoUrl("");
    setNewVideoCaption("");
    setVideoMsg({ type: null, text: "" });
    setEditGameMsg({ type: null, text: "" });
    setActiveGameTab("info");
    setLoadingGameEdit(true);
    try {
      const [gameRes, mediaRes] = await Promise.all([
        fetch(`/api/v1/games/${gameSlug}`, { credentials: "include" }),
        fetch(`/api/v1/games/${gameSlug}/media`, { credentials: "include" }),
      ]);
      const data = await gameRes.json();
      if (!gameRes.ok) {
        setEditGameMsg({
          type: "error",
          text: data.message || "Erro ao carregar jogo.",
        });
        return;
      }
      setEditGameForm({
        // `id` é o que a sugestão de gênero usa como jogo de origem: aprovada,
        // o gênero novo é vinculado a ele.
        id: data.id,
        name: data.name || "",
        short_description: data.short_description || "",
        description: data.description || "",
        genre_names: (data.genres || []).map((genre) => genre.name),
        tag_names: data.tags || [],
        tag_draft: (data.tags || []).join(", "),
        engine: data.engine || "",
        stage: data.stage || "concept",
        release_date: data.release_date ? data.release_date.slice(0, 10) : "",
        website_url: data.website_url || "",
        trailer_url: data.trailer_url || "",
        platforms: data.platforms || [],
        store_pages:
          data.store_pages?.map((sp) => ({
            store_type_id: sp.store_type_id,
            page_url: sp.page_url || "",
            price: sp.price == null ? "" : String(sp.price),
          })) || [],
      });
      if (mediaRes.ok) {
        const mediaData = await mediaRes.json();
        setGameVideos(mediaData.filter((m) => m.media_type === "video"));
      }
    } finally {
      setLoadingGameEdit(false);
    }
  }

  async function handleAddVideo(e) {
    e?.preventDefault();
    if (!newVideoUrl.trim()) return;
    setVideoMsg({ type: null, text: "" });
    setAddingVideo(true);
    try {
      const res = await fetch(`/api/v1/games/${editingGameSlug}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          url: newVideoUrl.trim(),
          caption: newVideoCaption.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setVideoMsg({
          type: "error",
          text: data.message || "Erro ao adicionar vídeo.",
        });
        return;
      }
      setGameVideos((v) => [...v, data]);
      setNewVideoUrl("");
      setNewVideoCaption("");
    } finally {
      setAddingVideo(false);
    }
  }

  async function handleRemoveVideo(mediaId) {
    setRemovingVideoId(mediaId);
    try {
      const res = await fetch(`/api/v1/games/${editingGameSlug}/media/${mediaId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) {
        setGameVideos((v) => v.filter((m) => m.id !== mediaId));
      }
    } finally {
      setRemovingVideoId(null);
    }
  }

  async function handleSaveGame(e) {
    e.preventDefault();
    if (!editGameForm.name.trim()) return;
    setEditGameMsg({ type: null, text: "" });
    setSavingGame(true);
    try {
      const payload = {
        ...editGameForm,
        name: editGameForm.name.trim(),
        genre_names: editGameForm.genre_names,
        tag_names: parseTagInput(editGameForm.tag_draft || ""),
        trailer_url: editGameForm.trailer_url?.trim() || "",
        website_url: editGameForm.website_url?.trim() || "",
        store_pages: editGameForm.store_pages
          .filter((sp) => sp.store_type_id && sp.page_url.trim())
          .map((sp) => ({
            store_type_id: Number(sp.store_type_id),
            page_url: sp.page_url.trim(),
            price: sp.price === "" ? null : Number(sp.price),
          })),
      };
      const res = await fetch(`/api/v1/games/${editingGameSlug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditGameMsg({
          type: "error",
          text: data.message || "Erro ao salvar jogo.",
        });
        return;
      }
      setEditGameMsg({ type: "success", text: "Jogo atualizado com sucesso!" });
      fetchGames();
      // Atualizar slug se o nome mudou
      if (data.slug && data.slug !== editingGameSlug) {
        setEditingGameSlug(data.slug);
      }
    } catch {
      setEditGameMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setSavingGame(false);
    }
  }

  /** Sobe a capa recortada do jogo. O recorte e o modal ficam no ImageUploader. */
  async function uploadGameCover(gameSlug, blob) {
    try {
      const formData = new FormData();
      formData.append("file", blob);
      formData.append("imgType", "banner");
      const res = await fetch(`/api/v1/games/${gameSlug}/images`, {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) throw new Error("Falha no upload da imagem.");
      fetchGames();
    } catch {
      setEditGameMsg({ type: "error", text: "Erro ao enviar imagem do jogo." });
    }
  }

  async function handleAddBgVideo(e) {
    e?.preventDefault();
    if (!bgNewVideoUrl.trim()) return;
    setBgVideoMsg({ type: null, text: "" });
    setBgAddingVideo(true);
    try {
      const res = await fetch(`/api/v1/boardgames/${editingBoardgameSlug}/media`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          url: bgNewVideoUrl.trim(),
          caption: bgNewVideoCaption.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBgVideoMsg({
          type: "error",
          text: data.message || "Erro ao adicionar vídeo.",
        });
        return;
      }
      setBgVideos((v) => [...v, data]);
      setBgNewVideoUrl("");
      setBgNewVideoCaption("");
    } finally {
      setBgAddingVideo(false);
    }
  }

  async function handleRemoveBgVideo(mediaId) {
    setBgRemovingVideoId(mediaId);
    try {
      const res = await fetch(`/api/v1/boardgames/${editingBoardgameSlug}/media/${mediaId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) {
        setBgVideos((v) => v.filter((m) => m.id !== mediaId));
      }
    } finally {
      setBgRemovingVideoId(null);
    }
  }

  /** Sobe a capa recortada do jogo de mesa. O recorte fica no ImageUploader. */
  async function uploadBoardgameCover(bgSlug, blob) {
    try {
      const formData = new FormData();
      formData.append("file", blob);
      formData.append("imgType", "banner");
      const res = await fetch(`/api/v1/boardgames/${bgSlug}/images`, {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) throw new Error("Falha no upload da imagem.");
      fetchBoardgames();
    } catch {
      setEditBoardgameMsg({
        type: "error",
        text: "Erro ao enviar imagem do jogo de mesa.",
      });
    }
  }

  function togglePlatform(platform) {
    setEditGameForm((f) => ({
      ...f,
      platforms: f.platforms.includes(platform) ? f.platforms.filter((p) => p !== platform) : [...f.platforms, platform],
    }));
  }

  function addStorePage() {
    setEditGameForm((f) => ({
      ...f,
      store_pages: [...f.store_pages, { store_type_id: "", page_url: "", price: "" }],
    }));
  }

  function updateStorePage(idx, field, value) {
    setEditGameForm((f) => {
      const updated = f.store_pages.map((sp, i) => (i === idx ? { ...sp, [field]: value } : sp));
      return { ...f, store_pages: updated };
    });
  }

  function removeStorePage(idx) {
    setEditGameForm((f) => ({
      ...f,
      store_pages: f.store_pages.filter((_, i) => i !== idx),
    }));
  }

  // --- Book store page helpers ---
  function addBookStorePage() {
    setEditBookForm((f) => ({
      ...f,
      store_pages: [...f.store_pages, { store_type_id: "", page_url: "", price: "" }],
    }));
  }

  function updateBookStorePage(idx, field, value) {
    setEditBookForm((f) => {
      const updated = f.store_pages.map((sp, i) => (i === idx ? { ...sp, [field]: value } : sp));
      return { ...f, store_pages: updated };
    });
  }

  function removeBookStorePage(idx) {
    setEditBookForm((f) => ({
      ...f,
      store_pages: f.store_pages.filter((_, i) => i !== idx),
    }));
  }

  async function handleCreateBoardgame(e) {
    e.preventDefault();
    if (!newBoardgameName.trim()) return;
    setBoardgameMsg({ type: null, text: "" });
    setCreatingBoardgame(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/boardgames`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: newBoardgameName.trim(),
          category: newBoardgameCategory,
          stage: newBoardgameStage,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBoardgameMsg({
          type: "error",
          text: data.message || "Erro ao criar jogo de mesa.",
        });
        return;
      }
      setNewBoardgameName("");
      setNewBoardgameCategory("board_game");
      setNewBoardgameStage("concept");
      setBoardgameMsg({ type: "success", text: `Jogo "${data.name}" criado!` });
      fetchBoardgames();
      handleOpenBoardgameEdit(data.slug);
    } catch {
      setBoardgameMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setCreatingBoardgame(false);
    }
  }

  async function handleOpenBoardgameEdit(bgSlug) {
    if (editingBoardgameSlug === bgSlug) {
      setEditingBoardgameSlug(null);
      setEditBoardgameForm(null);
      setEditBoardgameMsg({ type: null, text: "" });
      setBgVideos([]);
      setBgNewVideoUrl("");
      setBgNewVideoCaption("");
      setBgVideoMsg({ type: null, text: "" });
      return;
    }
    setEditingBoardgameSlug(bgSlug);
    setEditBoardgameForm(null);
    setEditBoardgameMsg({ type: null, text: "" });
    setBgVideos([]);
    setBgNewVideoUrl("");
    setBgNewVideoCaption("");
    setBgVideoMsg({ type: null, text: "" });
    setActiveBgTab("info");
    setLoadingBoardgameEdit(true);
    try {
      const [bgRes, mediaRes] = await Promise.all([
        fetch(`/api/v1/boardgames/${bgSlug}`, { credentials: "include" }),
        fetch(`/api/v1/boardgames/${bgSlug}/media`, { credentials: "include" }),
      ]);
      const data = await bgRes.json();
      if (!bgRes.ok) {
        setEditBoardgameMsg({
          type: "error",
          text: data.message || "Erro ao carregar jogo de mesa.",
        });
        return;
      }
      setEditBoardgameForm({
        name: data.name || "",
        short_description: data.short_description || "",
        description: data.description || "",
        category: data.category || "board_game",
        stage: data.stage || "concept",
        player_count_min: data.player_count_min ?? "",
        player_count_max: data.player_count_max ?? "",
        play_time_min: data.play_time_min ?? "",
        play_time_max: data.play_time_max ?? "",
        age_rating: data.age_rating ?? "",
        weight: data.weight ?? "",
        release_date: data.release_date ? data.release_date.slice(0, 10) : "",
        website_url: data.website_url || "",
        mechanics: data.mechanics || [],
      });
      if (mediaRes.ok) {
        const mediaData = await mediaRes.json();
        setBgVideos(mediaData.filter((m) => m.media_type === "video"));
      }
    } finally {
      setLoadingBoardgameEdit(false);
    }
  }

  async function handleSaveBoardgame(e) {
    e.preventDefault();
    if (!editBoardgameForm.name.trim()) return;
    setEditBoardgameMsg({ type: null, text: "" });
    setSavingBoardgame(true);
    try {
      const payload = {
        ...editBoardgameForm,
        name: editBoardgameForm.name.trim(),
        player_count_min: editBoardgameForm.player_count_min === "" ? null : Number(editBoardgameForm.player_count_min),
        player_count_max: editBoardgameForm.player_count_max === "" ? null : Number(editBoardgameForm.player_count_max),
        play_time_min: editBoardgameForm.play_time_min === "" ? null : Number(editBoardgameForm.play_time_min),
        play_time_max: editBoardgameForm.play_time_max === "" ? null : Number(editBoardgameForm.play_time_max),
        age_rating: editBoardgameForm.age_rating === "" ? null : Number(editBoardgameForm.age_rating),
        weight: editBoardgameForm.weight === "" ? null : Number(editBoardgameForm.weight),
        mechanics: editBoardgameForm.mechanics.filter(Boolean),
      };
      const res = await fetch(`/api/v1/boardgames/${editingBoardgameSlug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditBoardgameMsg({
          type: "error",
          text: data.message || "Erro ao salvar jogo de mesa.",
        });
        return;
      }
      setEditBoardgameMsg({
        type: "success",
        text: "Jogo de mesa atualizado com sucesso!",
      });
      fetchBoardgames();
      if (data.slug && data.slug !== editingBoardgameSlug) {
        setEditingBoardgameSlug(data.slug);
      }
    } catch {
      setEditBoardgameMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setSavingBoardgame(false);
    }
  }

  async function handleRemoveMember(username) {
    if (!confirm(`Remover @${username} do estúdio?`)) return;
    setMemberMsg({ type: null, text: "" });
    setRemovingUsername(username);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/members/${username}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        setMemberMsg({
          type: "error",
          text: data.message || "Erro ao remover membro.",
        });
        return;
      }
      setMemberMsg({
        type: "success",
        text: `@${username} removido do estúdio.`,
      });
      fetchStudio();
    } catch {
      setMemberMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setRemovingUsername(null);
    }
  }

  /**
   * Concede ou revoga o acesso de administrador do estúdio.
   *
   * A resposta da API já devolve a lista de membros atualizada, então não é
   * preciso buscar o estúdio de novo.
   */
  async function handleSetRole(username, action) {
    setMemberMsg({ type: null, text: "" });
    setRoleUsername(username);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/members/${username}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(action === "grant" ? { addRole: "admin" } : { removeRole: "admin" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMemberMsg({
          type: "error",
          text: data.message || "Erro ao alterar a permissão.",
        });
        return;
      }

      setMembers(Array.isArray(data) ? data : []);
      setMemberMsg({
        type: "success",
        text: action === "grant" ? `@${username} agora pode administrar o estúdio.` : `Acesso de administrador removido de @${username}.`,
      });
    } catch {
      setMemberMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setRoleUsername(null);
    }
  }

  async function handleCancelInvite(id) {
    setCancellingId(id);
    try {
      await fetch(`/api/v1/studios/${slug}/invitations/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      fetchInvites();
    } finally {
      setCancellingId(null);
    }
  }

  async function handleAddContact(e) {
    e.preventDefault();
    if (!newContactTypeId || !newContactValue.trim()) return;
    setContactMsg({ type: null, text: "" });
    setAddingContact(true);
    try {
      const res = await fetch(`/api/v1/studios/${slug}/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          contact_type_id: Number(newContactTypeId),
          contact_value: newContactValue.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setContactMsg({
          type: "error",
          text: data.message || "Erro ao adicionar contato.",
        });
        return;
      }
      setNewContactTypeId("");
      setNewContactValue("");
      setContactMsg({ type: "success", text: "Contato adicionado." });
      fetchContacts();
    } catch {
      setContactMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setAddingContact(false);
    }
  }

  async function handleDeleteContact(id) {
    setDeletingContactId(id);
    try {
      await fetch(`/api/v1/studios/${slug}/contacts/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      fetchContacts();
    } finally {
      setDeletingContactId(null);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setStatusMsg({ type: null, text: "" });

    if (!name.trim()) {
      setStatusMsg({ type: "error", text: "O nome do estúdio é obrigatório." });
      return;
    }

    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        pitch: pitch.trim() || null,
        description: description.trim() || null,
        history: history.trim() || null,
        cnpj: cnpj.trim() || null,
        website: website.trim() || null,
        founded_at: foundedAt || null,
        address: hasAddress && address.city && address.state ? address : null,
        twitch_channel: twitchChannel.trim() || null,
        youtube_channel_id: youtubeChannelId.trim() || null,
      };

      const res = await fetch(`/api/v1/studios/${slug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        setStatusMsg({
          type: "error",
          text: data.message || "Erro ao salvar.",
        });
        return;
      }

      setStatusMsg({
        type: "success",
        text: "Informações salvas com sucesso!",
      });
    } catch {
      setStatusMsg({
        type: "error",
        text: "Erro inesperado. Tente novamente.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (loadingUser || loading) {
    return (
      <div className={styles.loading}>
        <Spinner size="large" />
      </div>
    );
  }

  return (
    <>
      <SeoHead title={`Configurações — ${name || "Estúdio"} — ${SITE_NAME}`} />

      <PageShell width="form">
        <div className={styles.topBar}>
          <Link href={`/estudios/${slug}`} className={styles.backLink}>
            <ArrowLeftIcon size={14} /> Voltar para o estúdio
          </Link>
          <h1 className={styles.pageTitle}>Configurações do Estúdio</h1>
        </div>

        {/* Chegada de `/estudios/novo?welcome=1`: sem esta linha, quem acabou de
            criar o estúdio cai numa tela chamada "Configurações" sem saber que é
            aqui que se publica. O aviso some na primeira troca de aba. */}
        {welcome && (
          <div className={styles.welcomeBanner} role="status">
            <span className={styles.welcomeIcon} aria-hidden="true">
              🎉
            </span>
            <div className={styles.welcomeBody}>
              <p className={styles.welcomeTitle}>Estúdio criado. Agora publique a primeira obra.</p>
              <p className={styles.welcomeText}>
                Escolha abaixo o tipo de conteúdo — Jogos, Jogos de Mesa, Publicações, Assets ou Streaming. Também dá para convidar a equipe na aba
                Equipe.
              </p>
            </div>
          </div>
        )}

        <nav className={styles.tabPanel} aria-label="Seções das configurações">
          {STUDIO_TABS.map((tab) => {
            const TabIcon = tab.icon;
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                className={`${styles.tabButton} ${isActive ? styles.tabButtonActive : ""}`}
                onClick={() => setActiveTab(tab.id)}
                aria-current={isActive ? "true" : undefined}
              >
                <span className={styles.tabButtonIcon}>
                  <TabIcon size={16} />
                </span>
                <span className={styles.tabButtonLabel}>{tab.label}</span>
                <span className={styles.tabButtonDescription}>{tab.description}</span>
              </button>
            );
          })}
        </nav>

        {activeTab === "profile" && (
          <>
            {statusMsg.text && <StatusMessageComponent type={statusMsg.type} message={statusMsg.text} />}
            <form onSubmit={handleSubmit} className={styles.form}>
              {/* Informações básicas */}
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Informações Básicas</h2>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-name">
                    Nome do estúdio <span className={styles.required}>*</span>
                  </label>
                  <input
                    id="cfg-name"
                    type="text"
                    className={styles.input}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={120}
                    required
                  />
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-pitch">
                    Tagline / Pitch
                  </label>
                  <input
                    id="cfg-pitch"
                    type="text"
                    className={styles.input}
                    value={pitch}
                    onChange={(e) => setPitch(e.target.value)}
                    maxLength={200}
                    placeholder="Uma frase curta que resume o estúdio"
                  />
                </div>

                <div className={styles.row}>
                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="cfg-founded">
                      Fundado em
                    </label>
                    <input id="cfg-founded" type="date" className={styles.input} value={foundedAt} onChange={(e) => setFoundedAt(e.target.value)} />
                  </div>

                  <div className={styles.field}>
                    <label className={styles.label} htmlFor="cfg-cnpj">
                      CNPJ
                    </label>
                    <input
                      id="cfg-cnpj"
                      type="text"
                      className={styles.input}
                      value={cnpj}
                      onChange={(e) => setCnpj(e.target.value)}
                      maxLength={18}
                      placeholder="00.000.000/0000-00"
                    />
                  </div>
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-website">
                    Site do estúdio
                  </label>
                  <input
                    id="cfg-website"
                    type="text"
                    inputMode="url"
                    className={styles.input}
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    maxLength={512}
                    placeholder="https://estudio.com.br"
                    autoComplete="url"
                    spellCheck={false}
                  />
                  <p className={styles.fieldHint}>
                    Aparece no press kit e é o endereço usado no selo <strong>Domínio verificado</strong>.
                  </p>
                </div>
              </section>

              {/* Selo do estúdio */}
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Selo do estúdio</h2>

                {sealMsg.text && <StatusMessageComponent type={sealMsg.type} message={sealMsg.text} />}

                <p className={styles.fieldHint}>
                  O selo <strong>CNPJ conferido</strong> significa que a administração conferiu este número na base pública da Receita. Não é um
                  atestado de qualidade nem prova que o estúdio é o titular do CNPJ: responde apenas &ldquo;este número existe e foi conferido&rdquo;.
                </p>

                {cnpjVerification?.is_active ? (
                  <p className={styles.sealStatus}>
                    <VerificationBadge kind="cnpj" size={16} showLabel />
                    <span className={styles.sealMeta}>
                      conferido em {formatDateBR(cnpjVerification.reviewed_at, LONG_DATE)}
                      {cnpjVerification.expires_at && ` · vale até ${formatDateBR(cnpjVerification.expires_at, LONG_DATE)}`}
                    </span>
                  </p>
                ) : cnpjVerification?.status === "pending" ? (
                  <p className={styles.sealStatus}>
                    Pedido enviado em {formatDateBR(cnpjVerification.requested_at, LONG_DATE)} · aguardando conferência da administração.
                  </p>
                ) : (
                  <>
                    {cnpjVerification?.status === "rejected" && (
                      <p className={styles.sealStatus}>
                        Conferência não aprovada
                        {cnpjVerification.review_note ? `: ${cnpjVerification.review_note}` : "."}
                      </p>
                    )}

                    {/* Aprovado mas inativo = o CNPJ atual não é o que foi
                        conferido (o estúdio trocou o número, ou o prazo venceu).
                        Dizer isso evita o "tinha o selo e sumiu" sem explicação. */}
                    {cnpjVerification?.status === "approved" && !cnpjVerification.is_active && (
                      <p className={styles.sealStatus}>
                        O CNPJ atual não é o que foi conferido (o número mudou ou o prazo venceu). Solicite a conferência de novo.
                      </p>
                    )}

                    <button type="button" className={styles.btnSave} onClick={requestCnpjSeal} disabled={requestingSeal}>
                      {requestingSeal ? <Spinner size="small" /> : "Solicitar conferência do CNPJ"}
                    </button>

                    <p className={styles.fieldHint}>
                      Para o pedido ser aceito o estúdio precisa de CNPJ válido, endereço completo e ao menos um contato cadastrado.
                    </p>
                  </>
                )}

                <div className={styles.sealDivider} />

                <h3 className={styles.sealSubtitle}>Domínio verificado</h3>

                {domainSealMsg.text && <StatusMessageComponent type={domainSealMsg.type} message={domainSealMsg.text} />}

                <p className={styles.fieldHint}>
                  O selo <strong>Domínio verificado</strong> prova que o estúdio controla o site que declarou: você publica um registro TXT no DNS do
                  domínio e nós conferimos. Não é atestado de qualidade e não pede documento nenhum.
                </p>

                {domainVerification?.is_active ? (
                  <p className={styles.sealStatus}>
                    <VerificationBadge kind="site_domain" size={16} showLabel />
                    <span className={styles.sealMeta}>
                      conferido em {formatDateBR(domainVerification.reviewed_at, LONG_DATE)}
                      {domainVerification.expires_at && ` · vale até ${formatDateBR(domainVerification.expires_at, LONG_DATE)}`}
                    </span>
                  </p>
                ) : (
                  <>
                    {/* Aprovado mas inativo = o site mudou (ou o prazo venceu):
                        mesma explicação do selo de CNPJ, para o selo não sumir
                        sem motivo na tela. */}
                    {domainVerification?.status === "approved" && !domainVerification.is_active && (
                      <p className={styles.sealStatus}>
                        O site atual não é o que foi verificado (o endereço mudou ou o prazo venceu). Gere um desafio novo.
                      </p>
                    )}

                    {domainVerification?.status === "rejected" && (
                      <p className={styles.sealStatus}>
                        Conferência não aprovada
                        {domainVerification.review_note ? `: ${domainVerification.review_note}` : "."}
                      </p>
                    )}

                    {domainVerification?.challenge ? (
                      <>
                        <p className={styles.fieldHint}>Publique este registro no painel de DNS do domínio:</p>

                        <dl className={styles.challenge}>
                          <dt className={styles.challengeTerm}>Tipo</dt>
                          <dd className={styles.challengeValue}>
                            <code>TXT</code>
                          </dd>

                          <dt className={styles.challengeTerm}>Nome</dt>
                          <dd className={styles.challengeValue}>
                            <code>{domainVerification.challenge.name}</code>
                            <button
                              type="button"
                              className={styles.challengeCopy}
                              onClick={() => copyChallenge(domainVerification.challenge.name, "Nome")}
                            >
                              Copiar
                            </button>
                          </dd>

                          <dt className={styles.challengeTerm}>Valor</dt>
                          <dd className={styles.challengeValue}>
                            <code>{domainVerification.challenge.value}</code>
                            <button
                              type="button"
                              className={styles.challengeCopy}
                              onClick={() => copyChallenge(domainVerification.challenge.value, "Valor")}
                            >
                              Copiar
                            </button>
                          </dd>
                        </dl>

                        <div className={styles.formActions}>
                          <button type="button" className={styles.btnCancel} onClick={() => submitDomainSeal()} disabled={domainSealBusy !== null}>
                            Gerar novo desafio
                          </button>
                          <button
                            type="button"
                            className={styles.btnSave}
                            onClick={() => submitDomainSeal({ check: true })}
                            disabled={domainSealBusy !== null}
                          >
                            {domainSealBusy === "check" ? <Spinner size="small" /> : "Já publiquei, conferir agora"}
                          </button>
                        </div>

                        <p className={styles.fieldHint}>
                          A propagação do DNS pode levar alguns minutos. Se a conferência falhar, espere um pouco e tente de novo — o desafio continua
                          o mesmo.
                        </p>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={styles.btnSave}
                          onClick={() => submitDomainSeal()}
                          disabled={domainSealBusy !== null || !website.trim()}
                        >
                          {domainSealBusy === "request" ? <Spinner size="small" /> : "Gerar desafio do domínio"}
                        </button>

                        <p className={styles.fieldHint}>
                          {website.trim()
                            ? "O desafio é um registro TXT no DNS do domínio. Nada é publicado no site."
                            : "Preencha o site do estúdio no topo desta aba para gerar o desafio."}
                        </p>
                      </>
                    )}
                  </>
                )}
              </section>

              {/* Descrição */}
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Descrição</h2>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-description">
                    Sobre o estúdio
                  </label>
                  <textarea
                    id="cfg-description"
                    className={styles.textarea}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={5}
                    placeholder="Descreva o estúdio, seus objetivos e projetos..."
                  />
                </div>
              </section>

              {/* História */}
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>História</h2>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-history">
                    História do estúdio
                  </label>
                  <textarea
                    id="cfg-history"
                    className={styles.textarea}
                    value={history}
                    onChange={(e) => setHistory(e.target.value)}
                    rows={5}
                    placeholder="Como o estúdio foi fundado, marcos importantes..."
                  />
                </div>
              </section>

              {/* Endereço */}
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Endereço</h2>
                <label className={styles.checkboxLabel}>
                  <input type="checkbox" checked={hasAddress} onChange={(e) => setHasAddress(e.target.checked)} /> Adicionar endereço físico
                </label>

                {hasAddress && (
                  <div className={styles.addressBlock}>
                    <AddressFormFields value={address} onChange={handleAddressChange} />
                    {hasAddress && (!address.city || !address.state) && (
                      <p className={styles.fieldHint}>Cidade e Estado são obrigatórios para salvar o endereço.</p>
                    )}
                  </div>
                )}
              </section>

              <div className={styles.formActions}>
                <Link href={`/estudios/${slug}`} className={styles.btnCancel}>
                  Cancelar
                </Link>
                <button type="submit" className={styles.btnSave} disabled={saving}>
                  {saving ? <Spinner size="small" /> : "Salvar alterações"}
                </button>
              </div>
            </form>
          </>
        )}

        {/* CONTATOS */}
        {activeTab === "contacts" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Contatos</h2>

            {contacts.length > 0 && (
              <ul className={styles.pendingList}>
                {contacts.map((c) => (
                  <li key={c.id} className={styles.pendingItem}>
                    {/* Mesmo componente que exibe o contato no perfil e no
                        estúdio: antes esta lista escrevia o `icon_key` e o
                        valor cru, então a prévia do que estava salvo não batia
                        com o que o visitante veria. */}
                    <ContatoItem item={c} />
                    <button
                      type="button"
                      className={styles.btnCancelInvite}
                      onClick={() => handleDeleteContact(c.id)}
                      disabled={deletingContactId === c.id}
                    >
                      {deletingContactId === c.id ? "…" : "Remover"}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleAddContact} className={styles.contactForm}>
              <ContactValueFields
                contactTypes={contactTypes}
                value={{ contact_type_id: newContactTypeId, contact_value: newContactValue }}
                onChange={(field, val) => {
                  if (field === "contact_type_id") setNewContactTypeId(val);
                  else setNewContactValue(val);
                }}
                idPrefix="estudio-contato"
              />
              <button type="submit" className={styles.btnSave} disabled={addingContact || !newContactTypeId || !newContactValue.trim()}>
                {addingContact ? <Spinner size="small" /> : "Adicionar"}
              </button>
            </form>

            {contactMsg.text && <StatusMessageComponent type={contactMsg.type} message={contactMsg.text} />}
          </section>
        )}

        {/* GERENCIAR MEMBROS */}
        {activeTab === "team" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Membros ({members.length})</h2>

            {members.length > 0 && (
              <ul className={styles.pendingList}>
                {members.map((m) => {
                  // `findMembers` devolve `u.id`. Comparar com `m.user_id` — que
                  // é sempre undefined — fazia o selo de dono nunca aparecer e
                  // o botão "Remover" aparecer para o próprio responsável, cujo
                  // clique a API recusa.
                  const isOwnerMember = m.id === ownerId;
                  const isAdminMember = Array.isArray(m.roles) && m.roles.includes("admin");
                  // Só o responsável mexe no papel de um administrador; um admin
                  // com este botão à vista receberia 403.
                  const canRemoveThis = viewerIsOwner || !isAdminMember;
                  const roleActionLabel = isAdminMember ? "Revogar acesso" : "Conceder acesso";
                  // O responsável não tem ação nesta lista; sem esta checagem a
                  // linha dele renderizava um `.memberActions` vazio, que no
                  // celular ocupa uma faixa inteira por causa do `flex-basis`.
                  const hasActions = (viewerIsOwner && !isOwnerMember) || (!isOwnerMember && canRemoveThis);

                  return (
                    <li key={m.id} className={styles.memberItem}>
                      {/* Identidade primeiro: `@username` é o que a pessoa
                          reconhece e é o que os botões usam (a API recebe
                          username). O `resumo` do perfil fica como segunda
                          linha — ele era o texto principal e, no celular,
                          truncava justamente o nome de quem era. */}
                      <div className={styles.memberIdentity}>
                        <span className={styles.memberHeadline}>
                          {/* Link para o perfil: é o "ver os dados do membro".
                              O `@username` é o identificador que a API usa nos
                              botões, então ele é o texto principal. */}
                          <Link href={`/perfil/${m.username}`} className={styles.memberUsername}>
                            @{m.username}
                          </Link>
                          {isOwnerMember && <span className={styles.ownerBadge}>(dono)</span>}
                          {isAdminMember && !isOwnerMember && <span className={styles.roleBadge}>Administrador</span>}
                        </span>
                        {m.display_name && <span className={styles.memberDisplayName}>{m.display_name}</span>}
                      </div>

                      {hasActions && (
                        <span className={styles.memberActions}>
                          {viewerIsOwner && !isOwnerMember && (
                            <button
                              type="button"
                              className={styles.btnRole}
                              onClick={() => handleSetRole(m.username, isAdminMember ? "revoke" : "grant")}
                              disabled={roleUsername === m.username}
                            >
                              {roleUsername === m.username ? "…" : roleActionLabel}
                            </button>
                          )}
                          {!isOwnerMember && canRemoveThis && (
                            <button
                              type="button"
                              className={styles.btnCancelInvite}
                              onClick={() => handleRemoveMember(m.username)}
                              disabled={removingUsername === m.username}
                            >
                              {removingUsername === m.username ? "…" : "Remover"}
                            </button>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {memberMsg.text && <StatusMessageComponent type={memberMsg.type} message={memberMsg.text} />}
          </section>
        )}

        {/* JOGOS */}
        {activeTab === "games" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Jogos</h2>

            {/* Lista de jogos existentes */}
            {games.length > 0 && (
              <ul className={styles.gameList}>
                {games.map((g) => (
                  <li key={g.id} className={styles.gameListItem}>
                    <div className={styles.gameListRow}>
                      <Link href={`/jogos/${g.slug}`} className={styles.gameLink} target="_blank" rel="noopener noreferrer">
                        {g.name}
                      </Link>
                      <span className={styles.gameStageBadge}>{STAGE_LABELS[g.stage] ?? g.stage}</span>
                      {/* Faixa etária ao lado do nível de IA: os dois selos são
                          resultado de um "Classificar" desta mesma linha e o
                          valor exibido é o que a API gravou — `handleRatingClose`
                          recarrega a lista depois do salvamento. Sem esta tag o
                          dono só descobria a faixa abrindo a ficha publicada. */}
                      <ContentRatingBadge rating={g.content_rating} size="sm" inline />
                      <AiUsageBadge level={g.ai_level} size="sm" />
                      <button
                        type="button"
                        className={`${styles.btnEditGame} ${editingGameSlug === g.slug ? styles.btnEditGameActive : ""}`}
                        onClick={() => handleOpenGameEdit(g.slug)}
                      >
                        {editingGameSlug === g.slug ? "Fechar" : "Editar"}
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setRatingModal({
                            type: "game",
                            slug: g.slug,
                            name: g.name,
                          })
                        }
                      >
                        Classificar
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setAiModal({
                            type: "game",
                            slug: g.slug,
                            name: g.name,
                            level: g.ai_level,
                            notes: g.ai_level_notes,
                          })
                        }
                      >
                        Classificar IA
                      </button>
                      <button
                        type="button"
                        className={styles.btnDeleteGame}
                        onClick={() => {
                          setDeleteGameError(null);
                          setGameToDelete({ slug: g.slug, name: g.name });
                        }}
                      >
                        Excluir
                      </button>
                    </div>

                    {/* Formulário de edição expandido */}
                    {editingGameSlug === g.slug && (
                      <div className={styles.gameEditPanel}>
                        {loadingGameEdit && (
                          <div className={styles.gameEditLoading}>
                            <Spinner size="small" />
                          </div>
                        )}
                        {!loadingGameEdit && editGameForm && (
                          <form onSubmit={handleSaveGame} className={styles.gameEditForm}>
                            <div className={styles.gameEditTabs}>
                              {[
                                { id: "info", label: "Informações" },
                                { id: "media", label: "Mídia" },
                                { id: "distribution", label: "Lojas" },
                                { id: "builds", label: "Arquivos" },
                              ].map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className={`${styles.gameEditTab} ${activeGameTab === t.id ? styles.gameEditTabActive : ""}`}
                                  onClick={() => setActiveGameTab(t.id)}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>

                            {activeGameTab === "info" && (
                              <div className={styles.gameEditGrid}>
                                {/* Nome */}
                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Nome do jogo *</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    value={editGameForm.name}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        name: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                    required
                                  />
                                </label>

                                {/* Tagline */}
                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Tagline</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Frase curta sobre o jogo"
                                    value={editGameForm.short_description}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        short_description: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                  />
                                </label>

                                {/*
                                 * Gênero › subgênero, em `<optgroup>`.
                                 *
                                 * Texto livre foi removido de propósito: o
                                 * filtro da listagem só funciona com vocabulário
                                 * comum, e foi o texto livre que produziu valores
                                 * como "2D Topdown, Puzzle, Emocional" numa
                                 * coluna só.
                                 *
                                 * O `<select>` fica sempre em `""` — ele é o
                                 * gatilho de adicionar, não o valor. Cada escolha
                                 * vira um chip removível abaixo, e
                                 * `normalizeSelection` (cliente e servidor) tira o
                                 * pai quando um filho dele está presente.
                                 */}
                                <div className={styles.fieldLabel}>
                                  <span>Gêneros (até {MAX_GAME_GENRES})</span>
                                  <select
                                    className={styles.input}
                                    value=""
                                    aria-label="Adicionar gênero"
                                    onChange={(e) => {
                                      const name = e.target.value;
                                      if (!name) return;
                                      setEditGameForm((form) => {
                                        const next = normalizeSelection([...(form.genre_names || []), name], genreNodes);
                                        return { ...form, genre_names: next };
                                      });
                                    }}
                                  >
                                    <option value="">Adicionar gênero...</option>
                                    {gameGenreTree.map((parent) => (
                                      <optgroup key={parent.name} label={parent.name}>
                                        <option value={parent.name}>{parent.name} (gênero)</option>
                                        {parent.children.map((child) => (
                                          <option key={child.name} value={child.name}>
                                            {child.name}
                                          </option>
                                        ))}
                                      </optgroup>
                                    ))}
                                  </select>

                                  <div className={styles.genreChips}>
                                    {(editGameForm.genre_names || []).map((name) => {
                                      const node = genreNodes.find((genre) => genre.name === name);
                                      return (
                                        <span key={name} className={styles.genreChip}>
                                          {node?.parent_name ? `${node.parent_name} › ${name}` : name}
                                          <button
                                            type="button"
                                            aria-label={`Remover gênero ${name}`}
                                            onClick={() =>
                                              setEditGameForm((form) => ({
                                                ...form,
                                                genre_names: (form.genre_names || []).filter((item) => item !== name),
                                              }))
                                            }
                                          >
                                            ×
                                          </button>
                                        </span>
                                      );
                                    })}
                                  </div>
                                </div>

                                {/*
                                 * Tags: campo LIVRE, separado por vírgula.
                                 * Perspectiva ("2D Topdown"), modo ("Multiplayer")
                                 * e tom ("Emocional") não são gênero — é aqui que
                                 * eles entram. O `#` é prefixo de exibição; o
                                 * valor gravado é minúsculo e sem `#`.
                                 */}
                                <label className={styles.fieldLabel}>
                                  <span>Tags (até {MAX_GAME_TAGS})</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="ex: coop, pixel art, 2d topdown"
                                    value={editGameForm.tag_draft || ""}
                                    onChange={(e) => setEditGameForm((form) => ({ ...form, tag_draft: e.target.value }))}
                                    maxLength={200}
                                  />
                                </label>

                                {/* Engine */}
                                <label className={styles.fieldLabel}>
                                  <span>Engine</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Ex: Unity, Godot, Unreal"
                                    value={editGameForm.engine}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        engine: e.target.value,
                                      }))
                                    }
                                    maxLength={50}
                                  />
                                </label>

                                {/*
                                 * Sugestão de gênero FORA do formulário do jogo:
                                 * o componente tem `<form>` próprio, e formulário
                                 * dentro de formulário é HTML inválido — o
                                 * navegador descarta o interno e o envio
                                 * dispararia o de edição do jogo.
                                 */}
                                <GenreSuggest
                                  gameId={editGameForm.id}
                                  onSubmitted={() => {
                                    fetch("/api/v1/game-genres", { credentials: "include" })
                                      .then((response) => response.json())
                                      .then((data) => Array.isArray(data) && setGameGenreTree(data))
                                      .catch(() => {});
                                  }}
                                />

                                {/* Status */}
                                <label className={styles.fieldLabel}>
                                  <span>Status de desenvolvimento</span>
                                  <select
                                    className={styles.input}
                                    value={editGameForm.stage}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        stage: e.target.value,
                                      }))
                                    }
                                  >
                                    <option value="concept">Conceito</option>
                                    <option value="prototype">Protótipo</option>
                                    <option value="alpha">Alpha</option>
                                    <option value="beta">Beta</option>
                                    <option value="early_access">Acesso Antecipado</option>
                                    <option value="released">Lançado</option>
                                    <option value="cancelled">Cancelado</option>
                                  </select>
                                </label>

                                {/* Data de lançamento */}
                                <label className={styles.fieldLabel}>
                                  <span>Data de lançamento</span>
                                  <input
                                    type="date"
                                    className={styles.input}
                                    value={editGameForm.release_date}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        release_date: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                {/* Website */}
                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Site oficial</span>
                                  <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://"
                                    value={editGameForm.website_url}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        website_url: e.target.value,
                                      }))
                                    }
                                    maxLength={512}
                                  />
                                </label>

                                {/* Descrição completa */}
                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Sobre o jogo</span>
                                  <textarea
                                    className={`${styles.input} ${styles.textarea}`}
                                    placeholder="Descreva o jogo em detalhes..."
                                    value={editGameForm.description}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        description: e.target.value,
                                      }))
                                    }
                                    rows={8}
                                  />
                                </label>

                                {/* Plataformas */}
                                <fieldset className={`${styles.fieldset} ${styles.fieldsetFull}`}>
                                  <legend className={styles.fieldsetLegend}>Plataformas</legend>
                                  <div className={styles.platformsGrid}>
                                    {PLATFORM_OPTIONS.map(([key, label]) => (
                                      <label key={key} className={styles.checkboxLabel}>
                                        <input type="checkbox" checked={editGameForm.platforms.includes(key)} onChange={() => togglePlatform(key)} />
                                        {label}
                                      </label>
                                    ))}
                                  </div>
                                </fieldset>
                              </div>
                            )}

                            {activeGameTab === "media" && (
                              <>
                                {/* Capa do jogo — 16:9, igual ao card que a exibe */}
                                <div className={styles.gameImgUpload}>
                                  <span className={styles.gameImgLabel}>Capa do jogo (16:9)</span>
                                  <div className={styles.gameImgPreviewWrap}>
                                    {games.find((g) => g.slug === editingGameSlug)?.banner_url ? (
                                      <Image
                                        src={games.find((g) => g.slug === editingGameSlug).banner_url}
                                        alt="Card atual"
                                        fill
                                        className={styles.gameImgPreview}
                                        sizes="300px"
                                      />
                                    ) : (
                                      <div className={styles.gameImgPlaceholder}>Sem imagem</div>
                                    )}
                                  </div>
                                  <ImageUploader preset="mediaCover" onCropped={({ blob }) => uploadGameCover(editingGameSlug, blob)}>
                                    {({ open, disabled, busy }) => (
                                      <button type="button" className={styles.btnOutlineSmall} onClick={open} disabled={disabled}>
                                        {busy ? <Spinner size="small" /> : "Enviar imagem"}
                                      </button>
                                    )}
                                  </ImageUploader>
                                </div>
                                {/* Trailer */}
                                <label className={styles.fieldLabel}>
                                  <span>URL do trailer</span>
                                  <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://youtube.com/..."
                                    value={editGameForm.trailer_url}
                                    onChange={(e) =>
                                      setEditGameForm((f) => ({
                                        ...f,
                                        trailer_url: e.target.value,
                                      }))
                                    }
                                    maxLength={512}
                                  />
                                </label>

                                {/* Vídeos adicionais */}
                                <fieldset className={styles.fieldset}>
                                  <legend className={styles.fieldsetLegend}>Vídeos</legend>
                                  {gameVideos.length > 0 && (
                                    <ul className={styles.videoList}>
                                      {gameVideos.map((v) => (
                                        <li key={v.id} className={styles.videoItem}>
                                          <span className={styles.videoUrl} title={v.url}>
                                            {v.caption || v.url}
                                          </span>
                                          <button
                                            type="button"
                                            className={styles.btnRemoveStore}
                                            aria-label="Remover vídeo"
                                            disabled={removingVideoId === v.id}
                                            onClick={() => handleRemoveVideo(v.id)}
                                          >
                                            {removingVideoId === v.id ? <Spinner size="small" /> : "✕"}
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                  <div className={styles.videoAddForm}>
                                    <input
                                      type="url"
                                      className={styles.input}
                                      placeholder="URL do vídeo (YouTube, Vimeo…)"
                                      value={newVideoUrl}
                                      onChange={(e) => setNewVideoUrl(e.target.value)}
                                      maxLength={512}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          if (!addingVideo && newVideoUrl.trim()) handleAddVideo(e);
                                        }
                                      }}
                                    />
                                    <input
                                      type="text"
                                      className={styles.input}
                                      placeholder="Legenda (opcional)"
                                      value={newVideoCaption}
                                      onChange={(e) => setNewVideoCaption(e.target.value)}
                                      maxLength={120}
                                    />
                                    <button
                                      type="button"
                                      className={styles.btnAddStore}
                                      disabled={addingVideo || !newVideoUrl.trim()}
                                      onClick={handleAddVideo}
                                    >
                                      {addingVideo ? <Spinner size="small" /> : "+ Adicionar vídeo"}
                                    </button>
                                  </div>
                                  {videoMsg.text && <StatusMessageComponent type={videoMsg.type} message={videoMsg.text} />}
                                </fieldset>
                              </>
                            )}

                            {activeGameTab === "distribution" && (
                              <>
                                {/* Links de lojas */}
                                <fieldset className={styles.fieldset}>
                                  <legend className={styles.fieldsetLegend}>Links de lojas</legend>
                                  {editGameForm.store_pages.map((sp, idx) => (
                                    <div key={`store-${sp.store_type_id ?? ""}-${idx}`} className={styles.storePageRow}>
                                      <select
                                        className={styles.input}
                                        value={sp.store_type_id}
                                        onChange={(e) => updateStorePage(idx, "store_type_id", e.target.value)}
                                      >
                                        <option value="">Selecione a loja</option>
                                        {STORE_TYPES.map((st) => (
                                          <option key={st.id} value={st.id}>
                                            {st.name}
                                          </option>
                                        ))}
                                      </select>
                                      <input
                                        type="url"
                                        className={styles.input}
                                        placeholder="URL da página na loja"
                                        value={sp.page_url}
                                        onChange={(e) => updateStorePage(idx, "page_url", e.target.value)}
                                      />
                                      <input
                                        type="number"
                                        className={`${styles.input} ${styles.priceInput}`}
                                        placeholder="Preço (0 = grátis)"
                                        value={sp.price}
                                        min="0"
                                        step="0.01"
                                        onChange={(e) => updateStorePage(idx, "price", e.target.value)}
                                      />
                                      <button
                                        type="button"
                                        className={styles.btnRemoveStore}
                                        onClick={() => removeStorePage(idx)}
                                        aria-label="Remover"
                                      >
                                        ✕
                                      </button>
                                    </div>
                                  ))}
                                  <button type="button" className={styles.btnAddStore} onClick={addStorePage}>
                                    + Adicionar loja
                                  </button>
                                </fieldset>
                              </>
                            )}

                            {/*
                              Arquivos do jogo. O componente vive dentro deste
                              `<form>`, mas não abre um `<form>` próprio: um
                              aninhado é descartado pelo navegador ao interpretar
                              o HTML do SSR, e a hidratação divergiria. O envio
                              tem fluxo próprio — pedir URL, `PUT` no bucket,
                              confirmar.

                              `platforms` vem do formulário da aba
                              **Informações**: ali estão as plataformas do jogo, e
                              o cartão de uma plataforma sem arquivo e fora da
                              ficha não aparece. É o estado do formulário (e não o
                              salvo) porque marcar a plataforma e trocar de aba já
                              deve mostrar o slot — salvar continua sendo o que
                              publica a mudança na ficha.
                            */}
                            {activeGameTab === "builds" && <GameBuildsEditor gameSlug={g.slug} platforms={editGameForm.platforms} />}

                            {editGameMsg.text && <StatusMessageComponent type={editGameMsg.type} message={editGameMsg.text} />}

                            <div className={styles.gameEditActions}>
                              <Link href={`/jogos/${g.slug}`} target="_blank" rel="noopener noreferrer" className={styles.btnOutlineSmall}>
                                Ver página
                              </Link>
                              <button type="submit" className={styles.btnSave} disabled={savingGame || !editGameForm.name.trim()}>
                                {savingGame ? <Spinner size="small" /> : "Salvar alterações"}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {/* Criar novo jogo */}
            <form onSubmit={handleCreateGame} className={styles.gameForm}>
              <p className={styles.pendingTitle}>Criar novo jogo</p>
              <input
                type="text"
                className={styles.input}
                placeholder="Nome do jogo"
                value={newGameName}
                onChange={(e) => setNewGameName(e.target.value)}
                maxLength={120}
                required
              />
              <div className={styles.gameFormRow}>
                {/*
                 * Criação rápida: um gênero só. O formulário completo (aba
                 * Informações → Gêneros) permite vários; aqui o objetivo é criar
                 * o jogo e abrir a edição, então um `<select>` do catálogo basta
                 * — e já impede o texto livre que quebrava o filtro.
                 */}
                <select className={styles.input} value={newGameGenre} onChange={(e) => setNewGameGenre(e.target.value)} aria-label="Gênero do jogo">
                  <option value="">Gênero (opcional)</option>
                  {gameGenreTree.map((parent) => (
                    <optgroup key={parent.name} label={parent.name}>
                      <option value={parent.name}>{parent.name}</option>
                      {parent.children.map((child) => (
                        <option key={child.name} value={child.name}>
                          {child.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <select className={styles.input} value={newGameStage} onChange={(e) => setNewGameStage(e.target.value)}>
                  <option value="concept">Conceito</option>
                  <option value="prototype">Protótipo</option>
                  <option value="alpha">Alpha</option>
                  <option value="beta">Beta</option>
                  <option value="early_access">Acesso Antecipado</option>
                  <option value="released">Lançado</option>
                </select>
              </div>
              <button type="submit" className={styles.btnSave} disabled={creatingGame || !newGameName.trim()}>
                {creatingGame ? <Spinner size="small" /> : "Criar jogo"}
              </button>
            </form>

            {gameMsg.text && <StatusMessageComponent type={gameMsg.type} message={gameMsg.text} />}

            {gameToDelete && (
              <ConfirmDialog
                title="Excluir jogo"
                description={`Tem certeza de que quer excluir "${gameToDelete.name}"?`}
                details="O jogo, as imagens de capa e banner, os arquivos enviados e as avaliações serão removidos. Esta ação não pode ser desfeita."
                error={deleteGameError}
                confirmLabel="Excluir"
                danger
                loading={deletingGame}
                onConfirm={handleConfirmDeleteGame}
                onClose={() => {
                  setGameToDelete(null);
                  setDeleteGameError(null);
                }}
              />
            )}
          </section>
        )}

        {/* JOGOS DE MESA */}
        {activeTab === "boardgames" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Jogos de Mesa</h2>

            {boardgames.length > 0 && (
              <ul className={styles.gameList}>
                {boardgames.map((bg) => (
                  <li key={bg.id} className={styles.gameListItem}>
                    <div className={styles.gameListRow}>
                      <Link href={`/jogos-de-mesa/${bg.slug}`} className={styles.gameLink} target="_blank" rel="noopener noreferrer">
                        {bg.name}
                      </Link>
                      <span className={styles.gameStageBadge}>{BG_STAGE_LABELS[bg.stage] ?? bg.stage}</span>
                      <span className={styles.gameStageBadge}>{BG_CATEGORY_LABELS[bg.category] ?? bg.category}</span>
                      <ContentRatingBadge rating={bg.content_rating} size="sm" inline />
                      <AiUsageBadge level={bg.ai_level} size="sm" />
                      <button
                        type="button"
                        className={`${styles.btnEditGame} ${editingBoardgameSlug === bg.slug ? styles.btnEditGameActive : ""}`}
                        onClick={() => handleOpenBoardgameEdit(bg.slug)}
                      >
                        {editingBoardgameSlug === bg.slug ? "Fechar" : "Editar"}
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setRatingModal({
                            type: "boardgame",
                            slug: bg.slug,
                            name: bg.name,
                          })
                        }
                      >
                        Classificar
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setAiModal({
                            type: "boardgame",
                            slug: bg.slug,
                            name: bg.name,
                            level: bg.ai_level,
                            notes: bg.ai_level_notes,
                          })
                        }
                      >
                        Classificar IA
                      </button>
                      <button
                        type="button"
                        className={styles.btnDeleteGame}
                        onClick={() => {
                          setDeleteBoardgameError(null);
                          setBoardgameToDelete({ slug: bg.slug, name: bg.name });
                        }}
                      >
                        Excluir
                      </button>
                    </div>

                    {editingBoardgameSlug === bg.slug && (
                      <div className={styles.gameEditPanel}>
                        {loadingBoardgameEdit && (
                          <div className={styles.gameEditLoading}>
                            <Spinner size="small" />
                          </div>
                        )}
                        {!loadingBoardgameEdit && editBoardgameForm && (
                          <form onSubmit={handleSaveBoardgame} className={styles.gameEditForm}>
                            <div className={styles.gameEditTabs}>
                              {[
                                { id: "info", label: "Informações" },
                                { id: "media", label: "Mídia" },
                              ].map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className={`${styles.gameEditTab} ${activeBgTab === t.id ? styles.gameEditTabActive : ""}`}
                                  onClick={() => setActiveBgTab(t.id)}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>

                            {activeBgTab === "info" && (
                              <div className={styles.gameEditGrid}>
                                <label className={styles.fieldLabel}>
                                  <span>Nome *</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    value={editBoardgameForm.name}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        name: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                    required
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Tagline</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Frase curta sobre o jogo"
                                    value={editBoardgameForm.short_description}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        short_description: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Categoria</span>
                                  <select
                                    className={styles.input}
                                    value={editBoardgameForm.category}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        category: e.target.value,
                                      }))
                                    }
                                  >
                                    {Object.entries(BG_CATEGORY_LABELS).map(([k, v]) => (
                                      <option key={k} value={k}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Fase</span>
                                  <select
                                    className={styles.input}
                                    value={editBoardgameForm.stage}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        stage: e.target.value,
                                      }))
                                    }
                                  >
                                    {Object.entries(BG_STAGE_LABELS).map(([k, v]) => (
                                      <option key={k} value={k}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Jogadores mín.</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    value={editBoardgameForm.player_count_min}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        player_count_min: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Jogadores máx.</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    value={editBoardgameForm.player_count_max}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        player_count_max: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Duração mín. (min)</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    value={editBoardgameForm.play_time_min}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        play_time_min: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Duração máx. (min)</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    value={editBoardgameForm.play_time_max}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        play_time_max: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Idade mínima</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="0"
                                    max="99"
                                    value={editBoardgameForm.age_rating}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        age_rating: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Peso (1.0 – 5.0)</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    max="5"
                                    step="0.1"
                                    value={editBoardgameForm.weight}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        weight: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Data de lançamento</span>
                                  <input
                                    type="date"
                                    className={styles.input}
                                    value={editBoardgameForm.release_date}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        release_date: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Site oficial</span>
                                  <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://"
                                    value={editBoardgameForm.website_url}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        website_url: e.target.value,
                                      }))
                                    }
                                    maxLength={512}
                                  />
                                </label>

                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Sobre o jogo</span>
                                  <textarea
                                    className={`${styles.input} ${styles.textarea}`}
                                    placeholder="Descreva o jogo em detalhes..."
                                    value={editBoardgameForm.description}
                                    onChange={(e) =>
                                      setEditBoardgameForm((f) => ({
                                        ...f,
                                        description: e.target.value,
                                      }))
                                    }
                                    rows={4}
                                  />
                                </label>
                              </div>
                            )}

                            {activeBgTab === "media" && (
                              <>
                                {/* Vídeos */}
                                <fieldset className={styles.fieldset}>
                                  <legend className={styles.fieldsetLegend}>Vídeos</legend>
                                  {bgVideos.length > 0 && (
                                    <ul className={styles.videoList}>
                                      {bgVideos.map((v) => (
                                        <li key={v.id} className={styles.videoItem}>
                                          <span className={styles.videoUrl} title={v.url}>
                                            {v.caption || v.url}
                                          </span>
                                          <button
                                            type="button"
                                            className={styles.btnRemoveStore}
                                            aria-label="Remover vídeo"
                                            disabled={bgRemovingVideoId === v.id}
                                            onClick={() => handleRemoveBgVideo(v.id)}
                                          >
                                            {bgRemovingVideoId === v.id ? <Spinner size="small" /> : "✕"}
                                          </button>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                  <div className={styles.videoAddForm}>
                                    <input
                                      type="url"
                                      className={styles.input}
                                      placeholder="URL do vídeo (YouTube, Vimeo…)"
                                      value={bgNewVideoUrl}
                                      onChange={(e) => setBgNewVideoUrl(e.target.value)}
                                      maxLength={512}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          if (!bgAddingVideo && bgNewVideoUrl.trim()) handleAddBgVideo(e);
                                        }
                                      }}
                                    />
                                    <input
                                      type="text"
                                      className={styles.input}
                                      placeholder="Legenda (opcional)"
                                      value={bgNewVideoCaption}
                                      onChange={(e) => setBgNewVideoCaption(e.target.value)}
                                      maxLength={120}
                                    />
                                    <button
                                      type="button"
                                      className={styles.btnAddStore}
                                      disabled={bgAddingVideo || !bgNewVideoUrl.trim()}
                                      onClick={handleAddBgVideo}
                                    >
                                      {bgAddingVideo ? <Spinner size="small" /> : "+ Adicionar vídeo"}
                                    </button>
                                  </div>
                                  {bgVideoMsg.text && <StatusMessageComponent type={bgVideoMsg.type} message={bgVideoMsg.text} />}
                                </fieldset>

                                {/* Capa do jogo de mesa — 16:9, igual ao card que a exibe */}
                                <div className={styles.gameImgUpload}>
                                  <span className={styles.gameImgLabel}>Capa do jogo de mesa (16:9)</span>
                                  <div className={styles.gameImgPreviewWrap}>
                                    {boardgames.find((b) => b.slug === editingBoardgameSlug)?.banner_url ? (
                                      <Image
                                        src={boardgames.find((b) => b.slug === editingBoardgameSlug).banner_url}
                                        alt="Card atual"
                                        fill
                                        className={styles.gameImgPreview}
                                        sizes="300px"
                                      />
                                    ) : (
                                      <div className={styles.gameImgPlaceholder}>Sem imagem</div>
                                    )}
                                  </div>
                                  <ImageUploader preset="mediaCover" onCropped={({ blob }) => uploadBoardgameCover(editingBoardgameSlug, blob)}>
                                    {({ open, disabled, busy }) => (
                                      <button type="button" className={styles.btnOutlineSmall} onClick={open} disabled={disabled}>
                                        {busy ? <Spinner size="small" /> : "Enviar imagem"}
                                      </button>
                                    )}
                                  </ImageUploader>
                                </div>
                              </>
                            )}

                            {editBoardgameMsg.text && <StatusMessageComponent type={editBoardgameMsg.type} message={editBoardgameMsg.text} />}

                            <div className={styles.gameEditActions}>
                              <Link href={`/jogos-de-mesa/${bg.slug}`} target="_blank" rel="noopener noreferrer" className={styles.btnOutlineSmall}>
                                Ver página
                              </Link>
                              <button type="submit" className={styles.btnSave} disabled={savingBoardgame || !editBoardgameForm.name.trim()}>
                                {savingBoardgame ? <Spinner size="small" /> : "Salvar alterações"}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {/* Criar novo jogo de mesa */}
            <form onSubmit={handleCreateBoardgame} className={styles.gameForm}>
              <p className={styles.pendingTitle}>Criar novo jogo de mesa</p>
              <input
                type="text"
                className={styles.input}
                placeholder="Nome do jogo"
                value={newBoardgameName}
                onChange={(e) => setNewBoardgameName(e.target.value)}
                maxLength={255}
                required
              />
              <div className={styles.gameFormRow}>
                <select className={styles.input} value={newBoardgameCategory} onChange={(e) => setNewBoardgameCategory(e.target.value)}>
                  {Object.entries(BG_CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select className={styles.input} value={newBoardgameStage} onChange={(e) => setNewBoardgameStage(e.target.value)}>
                  {Object.entries(BG_STAGE_LABELS)
                    .filter(([k]) => k !== "cancelled")
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </div>
              <button type="submit" className={styles.btnSave} disabled={creatingBoardgame || !newBoardgameName.trim()}>
                {creatingBoardgame ? <Spinner size="small" /> : "Criar jogo de mesa"}
              </button>
            </form>

            {boardgameMsg.text && <StatusMessageComponent type={boardgameMsg.type} message={boardgameMsg.text} />}

            {boardgameToDelete && (
              <ConfirmDialog
                title="Excluir jogo de mesa"
                description={`Tem certeza de que quer excluir "${boardgameToDelete.name}"?`}
                details="O jogo de mesa, as imagens de capa e banner, as mídias, as avaliações e as análises dele serão removidos. Esta ação não pode ser desfeita."
                error={deleteBoardgameError}
                confirmLabel="Excluir"
                danger
                loading={deletingBoardgame}
                onConfirm={handleConfirmDeleteBoardgame}
                onClose={() => {
                  setBoardgameToDelete(null);
                  setDeleteBoardgameError(null);
                }}
              />
            )}
          </section>
        )}

        {/* CONVIDAR MEMBROS */}
        {activeTab === "team" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Convidar Membros</h2>

            <form onSubmit={handleInvite} className={styles.inviteRow}>
              <InviteMemberField
                value={inviteUsername}
                onChange={setInviteUsername}
                members={members}
                pendingInvites={pendingInvites}
                disabled={inviting}
                onSubmit={handleInvite}
              />
              <button type="submit" className={styles.btnSave} disabled={inviting || !normalizeMemberQuery(inviteUsername)}>
                {inviting ? <Spinner size="small" /> : "Convidar"}
              </button>
            </form>

            {inviteMsg.text && <StatusMessageComponent type={inviteMsg.type} message={inviteMsg.text} />}

            {pendingInvites.length > 0 && (
              <>
                <p className={styles.pendingTitle}>Convites pendentes</p>
                <ul className={styles.pendingList}>
                  {pendingInvites.map((inv) => (
                    <li key={inv.id} className={styles.pendingItem}>
                      <span className={styles.pendingUsername}>@{inv.invited_username}</span>
                      <button
                        type="button"
                        className={styles.btnCancelInvite}
                        onClick={() => handleCancelInvite(inv.id)}
                        disabled={cancellingId === inv.id}
                      >
                        {cancellingId === inv.id ? "…" : "Cancelar convite"}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {/* PUBLICAÇÕES (livros/quadrinhos) */}
        {activeTab === "books" && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Publicações</h2>

            {books.length > 0 && (
              <ul className={styles.gameList}>
                {books.map((bk) => (
                  <li key={bk.id} className={styles.gameListItem}>
                    <div className={styles.gameListRow}>
                      <Link href={`/quadrinhos/${bk.slug}`} className={styles.gameLink} target="_blank" rel="noopener noreferrer">
                        {bk.title}
                      </Link>
                      <span className={styles.gameStageBadge}>{BOOK_STAGE_LABELS[bk.stage] ?? bk.stage}</span>
                      <span className={styles.gameStageBadge}>{BOOK_TYPE_LABELS[bk.book_type] ?? bk.book_type}</span>
                      <ContentRatingBadge rating={bk.content_rating} size="sm" inline />
                      <AiUsageBadge level={bk.ai_level} size="sm" />
                      <button
                        type="button"
                        className={`${styles.btnEditGame} ${editingBookSlug === bk.slug ? styles.btnEditGameActive : ""}`}
                        onClick={() => handleOpenBookEdit(bk.slug)}
                      >
                        {editingBookSlug === bk.slug ? "Fechar" : "Editar"}
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setRatingModal({
                            type: "book",
                            slug: bk.slug,
                            name: bk.title,
                          })
                        }
                      >
                        Classificar
                      </button>
                      <button
                        type="button"
                        className={styles.btnClassify}
                        onClick={() =>
                          setAiModal({
                            type: "book",
                            slug: bk.slug,
                            name: bk.title,
                            level: bk.ai_level,
                            notes: bk.ai_level_notes,
                          })
                        }
                      >
                        Classificar IA
                      </button>
                      <button
                        type="button"
                        className={styles.btnDeleteBook}
                        onClick={() => handleDeleteBook(bk.slug, bk.title)}
                        disabled={deletingBookSlug === bk.slug}
                      >
                        {deletingBookSlug === bk.slug ? "Excluindo…" : "Excluir"}
                      </button>
                    </div>

                    {editingBookSlug === bk.slug && (
                      <div className={styles.gameEditPanel}>
                        {loadingBookEdit && (
                          <div className={styles.gameEditLoading}>
                            <Spinner size="small" />
                          </div>
                        )}
                        {!loadingBookEdit && editBookForm && (
                          <form onSubmit={handleSaveBook} className={styles.gameEditForm}>
                            <div className={styles.gameEditTabs}>
                              {[
                                { id: "info", label: "Informações" },
                                { id: "cover", label: "Capa" },
                                { id: "pdf", label: "PDF" },
                                { id: "stores", label: "Lojas" },
                              ].map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className={`${styles.gameEditTab} ${activeBookTab === t.id ? styles.gameEditTabActive : ""}`}
                                  onClick={() => setActiveBookTab(t.id)}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>

                            {activeBookTab === "info" && (
                              <div className={styles.gameEditGrid}>
                                <label className={styles.fieldLabel}>
                                  <span>Título *</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    value={editBookForm.title}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        title: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                    required
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Subtítulo</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Subtítulo da publicação"
                                    value={editBookForm.subtitle}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        subtitle: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Tagline</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Frase curta sobre a publicação"
                                    value={editBookForm.short_description}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        short_description: e.target.value,
                                      }))
                                    }
                                    maxLength={255}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Tipo</span>
                                  <select
                                    className={styles.input}
                                    value={editBookForm.book_type}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        book_type: e.target.value,
                                      }))
                                    }
                                  >
                                    {Object.entries(BOOK_TYPE_LABELS).map(([k, v]) => (
                                      <option key={k} value={k}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Fase</span>
                                  <select
                                    className={styles.input}
                                    value={editBookForm.stage}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        stage: e.target.value,
                                      }))
                                    }
                                  >
                                    {Object.entries(BOOK_STAGE_LABELS).map(([k, v]) => (
                                      <option key={k} value={k}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Editora</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Nome da editora"
                                    value={editBookForm.publisher}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        publisher: e.target.value,
                                      }))
                                    }
                                    maxLength={200}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Edição</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="Ex: 1ª edição"
                                    value={editBookForm.edition}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        edition: e.target.value,
                                      }))
                                    }
                                    maxLength={80}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>ISBN</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    placeholder="978-..."
                                    value={editBookForm.isbn}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        isbn: e.target.value,
                                      }))
                                    }
                                    maxLength={20}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Páginas</span>
                                  <input
                                    type="number"
                                    className={styles.input}
                                    min="1"
                                    value={editBookForm.pages}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        pages: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Idioma</span>
                                  <input
                                    type="text"
                                    className={styles.input}
                                    value={editBookForm.language}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        language: e.target.value,
                                      }))
                                    }
                                    maxLength={60}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Data de lançamento</span>
                                  <input
                                    type="date"
                                    className={styles.input}
                                    value={editBookForm.release_date}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        release_date: e.target.value,
                                      }))
                                    }
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Site oficial</span>
                                  <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://"
                                    value={editBookForm.website_url}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        website_url: e.target.value,
                                      }))
                                    }
                                    maxLength={512}
                                  />
                                </label>

                                <label className={styles.fieldLabel}>
                                  <span>Link de compra</span>
                                  <input
                                    type="url"
                                    className={styles.input}
                                    placeholder="https://"
                                    value={editBookForm.buy_url}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        buy_url: e.target.value,
                                      }))
                                    }
                                    maxLength={512}
                                  />
                                </label>

                                <label className={`${styles.fieldLabel} ${styles.fieldLabelFull}`}>
                                  <span>Sobre a publicação</span>
                                  <textarea
                                    className={`${styles.input} ${styles.textarea}`}
                                    placeholder="Descreva a publicação em detalhes..."
                                    value={editBookForm.description}
                                    onChange={(e) =>
                                      setEditBookForm((f) => ({
                                        ...f,
                                        description: e.target.value,
                                      }))
                                    }
                                    rows={4}
                                  />
                                </label>
                              </div>
                            )}

                            {activeBookTab === "cover" && (
                              <div className={styles.gameImgUpload}>
                                <span className={styles.gameImgLabel}>Capa (proporção 2:3 — formato livro)</span>
                                <div className={styles.bookCoverPreviewWrap}>
                                  {books.find((b) => b.slug === editingBookSlug)?.cover_url ? (
                                    <Image
                                      src={books.find((b) => b.slug === editingBookSlug).cover_url}
                                      alt="Capa atual"
                                      fill
                                      className={styles.gameImgPreview}
                                      sizes="200px"
                                    />
                                  ) : (
                                    <div className={styles.gameImgPlaceholder}>Sem capa</div>
                                  )}
                                </div>
                                <p className={styles.fieldHint}>Ou informe uma URL externa:</p>
                                <input
                                  type="url"
                                  className={styles.input}
                                  placeholder="https://..."
                                  value={editBookForm.cover_url_external}
                                  onChange={(e) =>
                                    setEditBookForm((f) => ({
                                      ...f,
                                      cover_url_external: e.target.value,
                                    }))
                                  }
                                  maxLength={512}
                                />
                                <ImageUploader preset="bookCover" onCropped={({ blob }) => uploadBookCover(editingBookSlug, blob)}>
                                  {({ open, disabled, busy }) => (
                                    <button type="button" className={styles.btnOutlineSmall} onClick={open} disabled={disabled}>
                                      {busy ? <Spinner size="small" /> : "Enviar imagem"}
                                    </button>
                                  )}
                                </ImageUploader>
                              </div>
                            )}

                            {activeBookTab === "pdf" && (
                              <div className={styles.panel}>
                                <p className={styles.fieldHint}>
                                  Faça upload do PDF do livro/quadrinho (ate 50 MB). O arquivo sera enviado para nossa CDN.
                                </p>

                                {editBookForm.pdf_file_url && (
                                  <div style={{ marginBottom: "12px" }}>
                                    <span className={styles.fieldLabel}>PDF atual:</span>{" "}
                                    <a href={editBookForm.pdf_file_url} target="_blank" rel="noopener noreferrer" className={styles.fieldLink}>
                                      📄 Abrir PDF ↗
                                    </a>
                                  </div>
                                )}

                                {!editBookForm.pdf_file_url && editBookForm.pdf_url && (
                                  <div style={{ marginBottom: "12px" }}>
                                    <span className={styles.fieldLabel}>URL externa do PDF:</span>{" "}
                                    <a href={editBookForm.pdf_url} target="_blank" rel="noopener noreferrer" className={styles.fieldLink}>
                                      📄 Abrir PDF ↗
                                    </a>
                                  </div>
                                )}

                                <button
                                  type="button"
                                  className={styles.btnOutlineSmall}
                                  onClick={() => openBookPdfPicker(editingBookSlug)}
                                  disabled={uploadingBookPdf}
                                >
                                  {(() => {
                                    if (uploadingBookPdf) return <Spinner size="small" />;
                                    if (editBookForm.pdf_file_url) return "Substituir PDF";
                                    return "Enviar PDF";
                                  })()}
                                </button>

                                {!editBookForm.pdf_file_url && (
                                  <label className={styles.fieldLabel} style={{ marginTop: "16px" }}>
                                    <span>Ou informe uma URL externa do PDF</span>
                                    <input
                                      type="url"
                                      className={styles.input}
                                      placeholder="https://exemplo.com/meu-livro.pdf"
                                      value={editBookForm.pdf_url}
                                      onChange={(e) =>
                                        setEditBookForm((f) => ({
                                          ...f,
                                          pdf_url: e.target.value,
                                        }))
                                      }
                                      maxLength={512}
                                    />
                                  </label>
                                )}
                              </div>
                            )}

                            {activeBookTab === "stores" && (
                              <fieldset className={styles.fieldset}>
                                <legend className={styles.fieldsetLegend}>Links de compra</legend>
                                {editBookForm.store_pages.map((sp, idx) => (
                                  <div key={`book-store-${sp.store_type_id ?? ""}-${idx}`} className={styles.storePageRow}>
                                    <select
                                      className={styles.input}
                                      value={sp.store_type_id}
                                      onChange={(e) => updateBookStorePage(idx, "store_type_id", e.target.value)}
                                    >
                                      <option value="">Selecione a loja</option>
                                      {BOOK_STORE_TYPES.map((st) => (
                                        <option key={st.id} value={st.id}>
                                          {st.name}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="url"
                                      className={styles.input}
                                      placeholder="URL da página na loja"
                                      value={sp.page_url}
                                      onChange={(e) => updateBookStorePage(idx, "page_url", e.target.value)}
                                    />
                                    <input
                                      type="number"
                                      className={`${styles.input} ${styles.priceInput}`}
                                      placeholder="Preço (0 = grátis)"
                                      value={sp.price}
                                      min="0"
                                      step="0.01"
                                      onChange={(e) => updateBookStorePage(idx, "price", e.target.value)}
                                    />
                                    <button
                                      type="button"
                                      className={styles.btnRemoveStore}
                                      onClick={() => removeBookStorePage(idx)}
                                      aria-label="Remover"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ))}
                                <button type="button" className={styles.btnAddStore} onClick={addBookStorePage}>
                                  + Adicionar loja
                                </button>
                              </fieldset>
                            )}

                            {editBookMsg.text && <StatusMessageComponent type={editBookMsg.type} message={editBookMsg.text} />}

                            <div className={styles.gameEditActions}>
                              <Link href={`/quadrinhos/${bk.slug}`} target="_blank" rel="noopener noreferrer" className={styles.btnOutlineSmall}>
                                Ver página
                              </Link>
                              <button type="submit" className={styles.btnSave} disabled={savingBook || !editBookForm.title.trim()}>
                                {savingBook ? <Spinner size="small" /> : "Salvar alterações"}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {/* Criar nova publicação */}
            <form onSubmit={handleCreateBook} className={styles.gameForm}>
              <p className={styles.pendingTitle}>Criar nova publicação</p>
              <input
                type="text"
                className={styles.input}
                placeholder="Título da publicação"
                value={newBookTitle}
                onChange={(e) => setNewBookTitle(e.target.value)}
                maxLength={255}
                required
              />
              <div className={styles.gameFormRow}>
                <select className={styles.input} value={newBookType} onChange={(e) => setNewBookType(e.target.value)}>
                  {Object.entries(BOOK_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <select className={styles.input} value={newBookStage} onChange={(e) => setNewBookStage(e.target.value)}>
                  {Object.entries(BOOK_STAGE_LABELS)
                    .filter(([k]) => k !== "cancelled")
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </div>
              <button type="submit" className={styles.btnSave} disabled={creatingBook || !newBookTitle.trim()}>
                {creatingBook ? <Spinner size="small" /> : "Criar publicação"}
              </button>
            </form>

            {bookMsg.text && <StatusMessageComponent type={bookMsg.type} message={bookMsg.text} />}
          </section>
        )}

        {/* ---- STREAMING TAB ---- */}
        {activeTab === "streaming" && (
          <>
            {statusMsg.text && <StatusMessageComponent type={statusMsg.type} message={statusMsg.text} />}
            <form onSubmit={handleSubmit} className={styles.form}>
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>Canais de Streaming</h2>
                <p className={styles.fieldHint}>
                  Cadastre o canal do estúdio na Twitch e/ou YouTube. Quando o canal estiver ao vivo, ele aparecerá em destaque na{" "}
                  <a href="/streams" className={styles.inlineLink} target="_blank" rel="noopener noreferrer">
                    página de streams
                  </a>
                  .
                </p>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-twitch">
                    Canal da Twitch
                  </label>
                  <div className={styles.inputWithPrefix}>
                    <span className={styles.inputPrefix}>twitch.tv/</span>
                    <input
                      id="cfg-twitch"
                      type="text"
                      className={styles.input}
                      value={twitchChannel}
                      onChange={(e) => setTwitchChannel(e.target.value.replace(/\s/g, "").replace(/^https?:\/\/(www\.)?twitch\.tv\//i, ""))}
                      maxLength={100}
                      placeholder="seucanal"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                  {twitchChannel && (
                    <a href={`https://twitch.tv/${twitchChannel}`} target="_blank" rel="noopener noreferrer" className={styles.fieldLink}>
                      Abrir canal ↗
                    </a>
                  )}
                </div>

                <div className={styles.field}>
                  <label className={styles.label} htmlFor="cfg-youtube">
                    Canal do YouTube (ID)
                  </label>
                  <input
                    id="cfg-youtube"
                    type="text"
                    className={styles.input}
                    value={youtubeChannelId}
                    onChange={(e) => setYoutubeChannelId(e.target.value.trim())}
                    maxLength={100}
                    placeholder="UCxxxxxxxxxxxxxxxxxxxxxxxxx"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <p className={styles.fieldHint}>
                    O ID do canal começa com <code>UC</code>. Você pode encontrá-lo em{" "}
                    <a href="https://www.youtube.com/account_advanced" target="_blank" rel="noopener noreferrer" className={styles.inlineLink}>
                      youtube.com/account_advanced
                    </a>
                    .
                  </p>
                  {youtubeChannelId && (
                    <a
                      href={`https://youtube.com/channel/${youtubeChannelId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.fieldLink}
                    >
                      Abrir canal ↗
                    </a>
                  )}
                </div>
              </section>

              <div className={styles.formActions}>
                <button type="submit" className={styles.btnSave} disabled={saving}>
                  {saving ? <Spinner size="small" /> : "Salvar alterações"}
                </button>
              </div>
            </form>
          </>
        )}

        {/* ---- ASSETS TAB ---- */}
        {activeTab === "assets" && <AssetEditor slug={slug} />}

        {/* ---- SERVIÇOS TAB ---- */}
        {activeTab === "services" && <StudioServicesEditor slug={slug} />}
      </PageShell>

      {/* Upload de PDF de publicação */}
      <input ref={bookPdfInputRef} type="file" accept=".pdf" style={{ display: "none" }} onChange={handleBookPdfSelected} />

      {/* Modal de classificação indicativa */}
      {ratingModal && <ContentRatingModal type={ratingModal.type} itemName={ratingModal.name} onClose={handleRatingClose} />}

      {aiModal && (
        <AiUsageModal
          type={aiModal.type}
          slug={aiModal.slug}
          itemName={aiModal.name}
          initialLevel={aiModal.level}
          initialNotes={aiModal.notes}
          onClose={handleAiUsageClose}
        />
      )}
    </>
  );
}
