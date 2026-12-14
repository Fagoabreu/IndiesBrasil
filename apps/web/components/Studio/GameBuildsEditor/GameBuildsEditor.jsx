"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Spinner } from "@primer/react";

import StatusMessageComponent from "@/components/StatusMessage/StatusMessageComponent";
import {
  BUILD_ACCESS,
  BUILD_ACCESS_HINTS,
  BUILD_ACCESS_LABELS,
  BUILD_KINDS,
  BUILD_KIND_LABELS,
  BUILD_PLATFORMS,
  BUILD_STATUS,
  MAX_BUILD_BYTES,
  MAX_WEB_BUILD_BYTES,
  STORAGE_COST_LABEL,
  buildFileExtension,
  buildPlatformLabel,
  getBuildPlatform,
} from "@/lib/gameBuilds";
import { formatBytesPtBr } from "@/lib/bytes";
import { formatDateBR } from "@/lib/dateFormat";
import styles from "./GameBuildsEditor.module.css";

/**
 * Aba "Arquivos" do jogo, nas configurações do estúdio.
 *
 * O binário **não passa pelo Next**: a tela pede a URL assinada, faz o `PUT`
 * direto no bucket e só então confirma. São três chamadas porque são três
 * estados distintos — `pending` (linha criada, arquivo ainda no navegador),
 * objeto no bucket e `ready` (confirmado por `headObject`). Mostrar a lista no
 * meio do caminho é o que evita a impressão de que o envio "sumiu" enquanto um
 * pacote grande sobe.
 *
 * Este componente é renderizado **dentro** do `<form>` de edição do jogo, e um
 * `<form>` aninhado é HTML inválido — o navegador descarta o interno ao
 * interpretar o HTML do SSR e a hidratação passa a divergir. Por isso os botões
 * são `type="button"` e o envio é disparado por `onClick`, não por `submit`.
 */

/**
 * Cartões da tela, na ordem do catálogo: as cinco plataformas completas e a
 * demo por último. O `key` identifica o slot no estado local — escolher um
 * arquivo no cartão do Windows não pode mexer no da demo.
 */
const SLOT_DEFS = [
  ...BUILD_PLATFORMS.map((platform) => ({
    key: `full:${platform.id}`,
    kind: BUILD_KINDS.full,
    platform: platform.id,
    label: platform.label,
  })),
  { key: "demo", kind: BUILD_KINDS.demo, platform: null, label: BUILD_KIND_LABELS.demo },
];

/**
 * Plataforma da ficha do jogo (`game_platforms`) que corresponde a cada slot.
 *
 * A ficha usa os ids do catálogo e chama o pacote web de `browser`; o slot se
 * chama `web`. O resto tem o mesmo id dos dois lados.
 */
const GAME_PLATFORM_OF_SLOT = {
  windows: "windows",
  macos: "macos",
  linux: "linux",
  android: "android",
  web: "browser",
};

/**
 * Cartões que a tela mostra, dado o que a aba **Informações** declara.
 *
 * Sem a ficha carregada (`gamePlatforms` nulo, e não vazio) devolve todos os
 * slots: esconder uma plataforma por falta de dado faria o estúdio achar que
 * perdeu o slot, e `[]` é uma resposta legítima — jogo sem plataforma marcada.
 *
 * Plataforma fora da ficha desaparece **só quando não há arquivo**: um build já
 * publicado continua na tela mesmo que a plataforma tenha sido desmarcada,
 * senão o dono ficaria sem como vê-lo ou removê-lo.
 *
 * A demo não depende da ficha — ela é um slot do jogo, não de uma plataforma.
 */
export function visibleSlotDefs(gamePlatforms, builds = []) {
  if (!Array.isArray(gamePlatforms)) return SLOT_DEFS;

  return SLOT_DEFS.filter((slot) => {
    if (slot.kind === BUILD_KINDS.demo) return true;

    const declared = gamePlatforms.includes(GAME_PLATFORM_OF_SLOT[slot.platform]);
    return declared || builds.some((build) => build.kind === BUILD_KINDS.full && build.platform === slot.platform);
  });
}

/**
 * Linha de metadados do arquivo: tamanho, data, downloads e procedência.
 *
 * Vive fora do JSX porque o mesmo texto aparece no cartão de quem administra e
 * na lista de quem só visita — duas cópias divergiriam na primeira mudança.
 */
function buildMeta(build) {
  return [
    formatBytesPtBr(build.size_bytes),
    build.ready_at ? formatDateBR(build.ready_at) : null,
    build.downloads_count > 0 ? `${build.downloads_count} ${build.downloads_count === 1 ? "download" : "downloads"}` : null,
    build.source_tag || null,
    build.source_commit ? build.source_commit.slice(0, 7) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Receita de CI mostrada na tela: as **três** chamadas que o token autoriza.
 *
 * Não é o arquivo de workflow inteiro — empacotar o jogo é decisão de cada
 * projeto (Unity, Godot, Vite). O que a plataforma precisa ensinar é o contrato:
 * pedir a URL, enviar direto ao bucket e confirmar. O `origin` sai de
 * `window.location` **no clique**, e não na renderização, porque o SSR não tem
 * janela e o texto divergiria na hidratação.
 */
function buildWorkflowSnippet({ origin, slug, token }) {
  return `# guarde o token num secret do repositório (INDIES_BUILD_TOKEN)
TOKEN="${token}"
SITE="${origin}"
SLUG="${slug}"

# 1. abre o envio: a resposta traz build.id e upload.url
RESP=$(curl -fsS -X POST "$SITE/api/v1/games/$SLUG/builds" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -d "{\\"platform\\":\\"web\\",\\"file_name\\":\\"jogo.zip\\",\\"size_bytes\\":$(stat -c%s jogo.zip),\\"source_tag\\":\\"$GITHUB_REF_NAME\\"}")

BUILD_ID=$(echo "$RESP" | jq -r .build.id)
UPLOAD_URL=$(echo "$RESP" | jq -r .upload.url)

# 2. o arquivo vai do runner direto ao bucket, sem passar pelo servidor
curl -fsS -X PUT --upload-file jogo.zip "$UPLOAD_URL"

# 3. confirma que o objeto chegou e publica
curl -fsS -X POST "$SITE/api/v1/games/$SLUG/builds/$BUILD_ID/confirm" \\
  -H "Authorization: Bearer $TOKEN"`;
}

/**
 * Cartão de um slot: o arquivo atual (se houver) e o seletor para enviar outro.
 *
 * Componente separado porque o cartão é repetido seis vezes e o formulário da
 * página não precisa carregar essa marcação no corpo do `return` — o pai cuida
 * do estado, o cartão cuida do desenho.
 */
function BuildSlotCard({
  slot,
  selectedFile,
  isUploading,
  demoPlatform,
  onDemoPlatformChange,
  onFileChange,
  onUpload,
  onDelete,
  deletingId,
  inputRef,
}) {
  const build = slot.build;

  return (
    <li className={styles.slot}>
      <div className={styles.slotHeader}>
        <span className={styles.slotTitle}>{slot.label}</span>
        <span className={styles.slotLimit}>até {formatBytesPtBr(slot.maxBytes)}</span>
      </div>

      {build ? (
        <div className={styles.slotCurrent}>
          <span className={styles.itemName} title={build.file_name}>
            {build.file_name}
          </span>
          <span className={styles.itemMeta}>{buildMeta(build)}</span>

          <div className={styles.itemTags}>
            <span
              className={build.access === BUILD_ACCESS.entitled ? styles.tagPaid : styles.tagFree}
              title={BUILD_ACCESS_HINTS[build.access] || undefined}
            >
              {BUILD_ACCESS_LABELS[build.access] || build.access}
            </span>
            {build.status === BUILD_STATUS.pending && <span className={styles.tagPending}>Aguardando confirmação</span>}
            {build.blocked && <span className={styles.tagBlocked}>Retirado do ar</span>}
          </div>

          <div className={styles.itemActions}>
            {build.status === BUILD_STATUS.ready && !build.blocked && (
              <a className={styles.btnSecondarySmall} href={`/api/v1/builds/${build.id}/download`} target="_blank" rel="noopener noreferrer">
                Baixar
              </a>
            )}
            <button type="button" className={styles.btnDangerSmall} onClick={() => onDelete(build)} disabled={deletingId === build.id}>
              {deletingId === build.id ? "Removendo…" : "Remover"}
            </button>
          </div>
        </div>
      ) : (
        <p className={styles.slotEmpty}>Nenhum arquivo enviado.</p>
      )}

      <div className={styles.slotForm}>
        {slot.kind === BUILD_KINDS.demo && (
          <label className={styles.field}>
            <span className={styles.label}>Plataforma da demo</span>
            <select className={styles.input} value={demoPlatform} onChange={(e) => onDemoPlatformChange(e.target.value)} disabled={isUploading}>
              {BUILD_PLATFORMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className={styles.field}>
          <span className={styles.label}>{build ? "Substituir por" : "Arquivo"}</span>
          <input
            ref={inputRef}
            type="file"
            className={styles.fileInput}
            accept={slot.platformInfo.extensions.join(",")}
            onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
            disabled={isUploading}
          />
          <span className={styles.hint}>
            Formatos aceitos: {slot.platformInfo.extensions.join(", ")}
            {selectedFile ? ` · ${formatBytesPtBr(selectedFile.size)}` : ""}
          </span>
        </label>

        <div className={styles.actions}>
          <button type="button" className={styles.btnPrimary} onClick={onUpload} disabled={isUploading || !selectedFile}>
            {isUploading ? (
              <>
                <Spinner size="small" /> Enviando…
              </>
            ) : build ? (
              "Substituir"
            ) : (
              "Enviar"
            )}
          </button>
        </div>
      </div>
    </li>
  );
}

BuildSlotCard.propTypes = {
  slot: PropTypes.shape({
    kind: PropTypes.string.isRequired,
    label: PropTypes.string.isRequired,
    maxBytes: PropTypes.number.isRequired,
    platformInfo: PropTypes.shape({
      extensions: PropTypes.arrayOf(PropTypes.string).isRequired,
    }).isRequired,
    build: PropTypes.object,
  }).isRequired,
  selectedFile: PropTypes.object,
  isUploading: PropTypes.bool.isRequired,
  demoPlatform: PropTypes.string.isRequired,
  onDemoPlatformChange: PropTypes.func.isRequired,
  onFileChange: PropTypes.func.isRequired,
  onUpload: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  deletingId: PropTypes.string,
  inputRef: PropTypes.func.isRequired,
};

export default function GameBuildsEditor({ gameSlug, platforms = null }) {
  const [builds, setBuilds] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadMsg, setLoadMsg] = useState({ type: null, text: "" });

  // Um slot por plataforma + um de demo. O estado do formulário é por slot:
  // escolher um arquivo no cartão do Windows não pode mexer no da demo.
  const [access, setAccess] = useState(BUILD_ACCESS.open);
  const [filesBySlot, setFilesBySlot] = useState({});
  const [demoPlatform, setDemoPlatform] = useState(BUILD_PLATFORMS[0].id);
  const [uploadingSlot, setUploadingSlot] = useState(null);

  // Mensagens de envio/remoção em estado próprio: `loadMsg` é sobre a lista.
  const [actionMsg, setActionMsg] = useState({ type: null, text: "" });
  const [deletingId, setDeletingId] = useState(null);
  const fileInputRefs = useRef({});

  // Token de build (CI). `issued` guarda o valor em claro — ele existe **uma
  // vez**, na resposta da emissão, e é o único momento em que a tela pode
  // mostrá-lo; depois o servidor só conhece o hash.
  const [tokenInfo, setTokenInfo] = useState(null);
  const [issuedToken, setIssuedToken] = useState(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenMsg, setTokenMsg] = useState({ type: null, text: "" });

  /**
   * Lista os arquivos do jogo.
   *
   * Uma chamada só para os dois públicos: visitante recebe apenas `ready`, e
   * `can_manage` diz se o formulário de envio aparece. A tela não decide isso
   * pelo papel do estúdio — quem sabe se a pessoa administra **este** jogo é a
   * API (`game.canEdit`).
   */
  const loadBuilds = useCallback(async () => {
    if (!gameSlug) return;

    try {
      const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) throw new Error(data.message || "Não foi possível carregar os arquivos.");

      const list = Array.isArray(data.builds) ? data.builds : [];

      setBuilds(list);
      setCanManage(Boolean(data.can_manage));
      setLoadMsg({ type: null, text: "" });

      // A demo pode rodar em outra plataforma: o seletor do cartão acompanha o
      // arquivo publicado, para validar a troca com as extensões certas.
      const demo =
        list.find((item) => item.kind === BUILD_KINDS.demo && item.status === BUILD_STATUS.ready) ||
        list.find((item) => item.kind === BUILD_KINDS.demo);
      if (demo?.platform) setDemoPlatform(demo.platform);
    } catch (error) {
      setLoadMsg({ type: "error", text: error.message || "Não foi possível carregar os arquivos." });
    } finally {
      setLoading(false);
    }
  }, [gameSlug]);

  useEffect(() => {
    if (!gameSlug) return;

    // Chamada dentro de uma IIFE, e não no corpo do efeito: `loadBuilds` toca
    // em estado, e `setState` síncrono no efeito é o que a regra
    // `react-hooks/set-state-in-effect` recusa (cascata de renders). O mesmo
    // padrão de `StudioServicesEditor`.
    (async () => {
      await loadBuilds();
    })();
  }, [gameSlug, loadBuilds]);

  /**
   * Estado do token de build, só para quem administra o jogo.
   *
   * Vem em chamada própria (e não junto da lista) porque o token é assunto de
   * quem publica: o visitante que abre a ficha do jogo nunca chega aqui, e a
   * lista continua sendo a chamada única dos dois públicos.
   */
  const loadToken = useCallback(async () => {
    if (!gameSlug) return;

    try {
      const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/build-token`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) throw new Error(data.message || "Não foi possível carregar o token de build.");

      setTokenInfo(data.token ?? null);
    } catch (error) {
      setTokenMsg({ type: "error", text: error.message || "Não foi possível carregar o token de build." });
    }
  }, [gameSlug]);

  useEffect(() => {
    if (!gameSlug || !canManage) return;

    (async () => {
      await loadToken();
    })();
  }, [gameSlug, canManage, loadToken]);

  /**
   * Os slots com o arquivo que cada um tem hoje.
   *
   * A lista de cartões sai de `visibleSlotDefs`: plataforma que a ficha do jogo
   * não declara — e que não tem arquivo — não aparece. `full` casa por
   * plataforma; `demo` é única por jogo, então o cartão mostra a demo
   * independente da plataforma em que ela roda.
   */
  const slots = visibleSlotDefs(platforms, builds).map((slot) => {
    const platformInfo = getBuildPlatform(slot.kind === BUILD_KINDS.demo ? demoPlatform : slot.platform) || BUILD_PLATFORMS[0];
    const matchesSlot = (build) => build.kind === slot.kind && (slot.kind === BUILD_KINDS.demo || build.platform === slot.platform);

    return {
      ...slot,
      platformInfo,
      maxBytes: platformInfo.id === "web" ? MAX_WEB_BUILD_BYTES : MAX_BUILD_BYTES,
      // O arquivo publicado manda: um `pending` de envio abandonado não pode
      // esconder o build que está no ar.
      build: builds.find((build) => matchesSlot(build) && build.status === BUILD_STATUS.ready) || builds.find(matchesSlot),
    };
  });

  /**
   * Primeira peneira, antes de qualquer chamada.
   *
   * A API valida de novo — esta checagem existe só para não gastar um pedido de
   * URL assinada com um arquivo que já se sabe recusado (`.exe` em Linux, 2 GiB
   * num slot de 1 GiB). A mensagem é a mesma que a API daria, para a tela não
   * passar a contar outra versão da regra.
   */
  function selectionProblem(slot, selectedFile) {
    if (!selectedFile) return "Escolha o arquivo do jogo.";

    const extension = buildFileExtension(selectedFile.name);

    if (!extension || !slot.platformInfo.extensions.includes(extension)) {
      return `Para ${slot.platformInfo.label}, o arquivo precisa ser ${slot.platformInfo.extensions.join(", ")}.`;
    }

    if (selectedFile.size > slot.maxBytes) {
      return `O arquivo tem ${formatBytesPtBr(selectedFile.size)} e o limite deste espaço é ${formatBytesPtBr(slot.maxBytes)}.`;
    }

    return null;
  }

  /** Passo 1: cria a linha `pending` e devolve a URL de envio. */
  async function prepareUpload(slot, selectedFile) {
    const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        kind: slot.kind,
        platform: slot.platformInfo.id,
        file_name: selectedFile.name,
        size_bytes: selectedFile.size,
        access,
      }),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) throw new Error(data.message || "Não foi possível preparar o envio.");

    return data;
  }

  /** Passo 2: o arquivo vai do navegador direto para o bucket. */
  async function putFile(upload, selectedFile) {
    // Sem `Content-Type`: a assinatura do R2 não inclui o header, e mandar um
    // tipo diferente do assinado devolveria `403 SignatureDoesNotMatch` — um
    // erro que parece credencial errada.
    const res = await fetch(upload.url, {
      method: upload.method || "PUT",
      body: selectedFile,
    });

    if (!res.ok) throw new Error(`O envio do arquivo falhou (HTTP ${res.status}).`);
  }

  /** Passo 3: confirma no servidor que o objeto chegou e libera o download. */
  async function confirmUpload(buildId) {
    const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds/${buildId}/confirm`, {
      method: "POST",
      credentials: "include",
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(data.message || "O arquivo foi enviado, mas não foi possível confirmar. Tente novamente.");
    }

    return data;
  }

  async function handleUpload(slot) {
    if (uploadingSlot) return;

    const selectedFile = filesBySlot[slot.key] ?? null;
    const problem = selectionProblem(slot, selectedFile);

    if (problem) {
      setActionMsg({ type: "error", text: problem });
      return;
    }

    setActionMsg({ type: null, text: "" });
    setUploadingSlot(slot.key);

    try {
      const prepared = await prepareUpload(slot, selectedFile);
      await putFile(prepared.upload, selectedFile);
      const confirmed = await confirmUpload(prepared.build.id);

      setActionMsg({
        type: "success",
        text: `"${confirmed.file_name}" publicado em ${slot.label}.`,
      });

      setFilesBySlot((prev) => ({ ...prev, [slot.key]: null }));
      if (fileInputRefs.current[slot.key]) fileInputRefs.current[slot.key].value = "";
      await loadBuilds();
    } catch (error) {
      setActionMsg({ type: "error", text: error.message || "Não foi possível publicar o arquivo." });
      // A linha `pending` pode ter ficado: recarregar mostra o que a API tem,
      // em vez de deixar a lista com a impressão de que nada aconteceu.
      await loadBuilds();
    } finally {
      setUploadingSlot(null);
    }
  }

  /**
   * Emite (ou rotaciona) o token e mostra a receita de uma vez.
   *
   * O aviso de rotação é `confirm` porque a ação é destrutiva do ponto de vista
   * de quem já tem o segredo no CI: emitir de novo **derruba** o anterior, e é
   * melhor descobrir isso agora do que no próximo release que falhar.
   */
  async function handleIssueToken() {
    if (tokenBusy) return;

    const rotating = Boolean(tokenInfo);

    if (rotating && !confirm("Gerar um token novo?\n\nO token atual deixa de funcionar na hora — atualize o secret no CI antes do próximo envio.")) {
      return;
    }

    setTokenBusy(true);
    setTokenMsg({ type: null, text: "" });

    try {
      const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/build-token`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) throw new Error(data.message || "Não foi possível gerar o token.");

      setTokenInfo({ prefix: data.prefix, label: data.label, created_at: data.created_at, last_used_at: null });
      setIssuedToken({
        // `window` só existe no cliente — daí a receita nascer no clique, e não
        // no render (o SSR não tem origem e o texto divergiria na hidratação).
        snippet: buildWorkflowSnippet({ origin: window.location.origin, slug: gameSlug, token: data.token }),
      });
      setTokenMsg({ type: "success", text: "Token gerado. Copie agora: ele não é mostrado de novo." });
    } catch (error) {
      setTokenMsg({ type: "error", text: error.message || "Não foi possível gerar o token." });
    } finally {
      setTokenBusy(false);
    }
  }

  async function handleRevokeToken() {
    if (tokenBusy) return;
    if (!confirm("Revogar o token de build?\n\nO CI para de publicar até você gerar outro.")) return;

    setTokenBusy(true);
    setTokenMsg({ type: null, text: "" });

    try {
      const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/build-token`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) throw new Error(data.message || "Não foi possível revogar o token.");

      setTokenInfo(null);
      setIssuedToken(null);
      setTokenMsg({
        type: "success",
        text: data.revoked ? "Token revogado. O CI não publica mais até gerar outro." : "Não havia token ativo.",
      });
    } catch (error) {
      setTokenMsg({ type: "error", text: error.message || "Não foi possível revogar o token." });
    } finally {
      setTokenBusy(false);
    }
  }

  async function handleDelete(build) {
    const confirmed = confirm(`Remover "${build.file_name}"?\n\nO arquivo sai do storage e o link de download para de funcionar.`);

    if (!confirmed) return;

    setDeletingId(build.id);
    setActionMsg({ type: null, text: "" });

    try {
      const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds/${build.id}`, {
        method: "DELETE",
        credentials: "include",
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || "Não foi possível remover o arquivo.");
      }

      setBuilds((prev) => prev.filter((item) => item.id !== build.id));
      setActionMsg({ type: "success", text: `"${build.file_name}" removido.` });
    } catch (error) {
      setActionMsg({ type: "error", text: error.message });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className={styles.wrapper}>
      <div className={styles.header}>
        <h3 className={styles.title}>Arquivos do jogo</h3>
        <p className={styles.hint}>
          Um arquivo por plataforma e um de demo, até {formatBytesPtBr(MAX_BUILD_BYTES)} cada — o pacote web, que roda no navegador, tem limite de{" "}
          {formatBytesPtBr(MAX_WEB_BUILD_BYTES)}. Reenviar substitui o arquivo anterior do mesmo espaço.
        </p>
        <p className={styles.cost}>Armazenamento: {STORAGE_COST_LABEL}.</p>
      </div>

      {loading ? (
        <div className={styles.loading}>
          <Spinner size="small" />
        </div>
      ) : (
        <>
          {loadMsg.text && <StatusMessageComponent type={loadMsg.type} message={loadMsg.text} />}

          {canManage ? (
            <>
              {actionMsg.text && <StatusMessageComponent type={actionMsg.type} message={actionMsg.text} />}

              <label className={styles.accessField}>
                <span className={styles.label}>Quem pode baixar os arquivos</span>
                <select className={styles.input} value={access} onChange={(e) => setAccess(e.target.value)}>
                  {Object.values(BUILD_ACCESS).map((value) => (
                    <option key={value} value={value}>
                      {BUILD_ACCESS_LABELS[value]}
                    </option>
                  ))}
                </select>
                {/* O aviso muda com a escolha: "só quem comprou" depende de
                    existir licença registrada, e isso não é óbvio na tela. */}
                <span className={styles.hint}>{BUILD_ACCESS_HINTS[access]}</span>
              </label>

              <ul className={styles.slots}>
                {slots.map((slot) => (
                  <BuildSlotCard
                    key={slot.key}
                    slot={slot}
                    selectedFile={filesBySlot[slot.key] ?? null}
                    isUploading={uploadingSlot === slot.key}
                    demoPlatform={demoPlatform}
                    onDemoPlatformChange={setDemoPlatform}
                    onFileChange={(file) => setFilesBySlot((prev) => ({ ...prev, [slot.key]: file }))}
                    onUpload={() => handleUpload(slot)}
                    onDelete={handleDelete}
                    deletingId={deletingId}
                    inputRef={(element) => {
                      fileInputRefs.current[slot.key] = element;
                    }}
                  />
                ))}
              </ul>
            </>
          ) : (
            <>
              {builds.length === 0 ? (
                <p className={styles.empty}>Nenhum arquivo publicado ainda.</p>
              ) : (
                <ul className={styles.list}>
                  {builds.map((build) => (
                    <li key={build.id} className={styles.listItem}>
                      <div className={styles.itemRow}>
                        <div className={styles.itemMain}>
                          <span className={styles.itemName} title={build.file_name}>
                            {build.file_name}
                          </span>
                          <span className={styles.itemMeta}>
                            {build.kind === BUILD_KINDS.demo ? "Demo" : buildPlatformLabel(build.platform)} · {formatBytesPtBr(build.size_bytes)}
                            {build.ready_at ? ` · ${formatDateBR(build.ready_at)}` : ""}
                          </span>
                        </div>
                        <div className={styles.itemActions}>
                          {build.status === BUILD_STATUS.ready && !build.blocked && (
                            <a
                              className={styles.btnSecondarySmall}
                              href={`/api/v1/builds/${build.id}/download`}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Baixar
                            </a>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className={styles.hint}>Só quem administra o jogo pode publicar ou remover arquivos.</p>
            </>
          )}

          {/*
            Token de build: a mesma publicação, sem navegador. Fica depois dos
            cartões porque é o caminho alternativo — quem arrasta um zip na tela
            não precisa dele, e quem tem esteira não quer arrastar nada.
          */}
          {canManage && (
            <div className={styles.token}>
              <div className={styles.tokenHeader}>
                <p className={styles.formTitle}>Publicar pelo GitHub Actions</p>
                <p className={styles.hint}>
                  Um token deste jogo deixa a esteira publicar sem navegador. O arquivo continua indo do runner direto ao storage: o servidor só
                  autoriza e confirma.
                </p>
              </div>

              {tokenMsg.text && <StatusMessageComponent type={tokenMsg.type} message={tokenMsg.text} />}

              {tokenInfo && (
                <p className={styles.tokenMeta}>
                  Token ativo <code className={styles.code}>{tokenInfo.prefix}…</code>
                  {tokenInfo.created_at ? ` · criado em ${formatDateBR(tokenInfo.created_at)}` : ""}
                  {tokenInfo.last_used_at ? ` · usado em ${formatDateBR(tokenInfo.last_used_at)}` : " · ainda não usado"}
                </p>
              )}

              {issuedToken && (
                <>
                  <p className={styles.hint}>
                    Copie agora — o valor não é mostrado de novo. No GitHub, cole em <strong>Settings → Secrets and variables → Actions</strong> como{" "}
                    <code className={styles.code}>INDIES_BUILD_TOKEN</code>.
                  </p>
                  <pre className={styles.snippet}>{issuedToken.snippet}</pre>
                </>
              )}

              <div className={styles.actions}>
                <button type="button" className={styles.btnPrimary} onClick={handleIssueToken} disabled={tokenBusy}>
                  {tokenBusy ? "Gerando…" : tokenInfo ? "Gerar token novo" : "Gerar token de build"}
                </button>
                {tokenInfo && (
                  <button type="button" className={styles.btnDangerSmall} onClick={handleRevokeToken} disabled={tokenBusy}>
                    Revogar
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

GameBuildsEditor.propTypes = {
  /** Slug do jogo dono dos arquivos (`games.slug`). */
  gameSlug: PropTypes.string.isRequired,
  /**
   * Plataformas que a aba **Informações** declara (`game_platforms`), com os ids
   * do catálogo (`browser`, e não `web`). Nulo enquanto a ficha não carregou —
   * nesse caso todos os slots aparecem.
   */
  platforms: PropTypes.arrayOf(PropTypes.string),
};
