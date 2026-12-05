"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Spinner } from "@primer/react";

import StatusMessageComponent from "@/components/StatusMessage/StatusMessageComponent";
import {
  BUILD_ACCESS,
  BUILD_ACCESS_HINTS,
  BUILD_ACCESS_LABELS,
  BUILD_PLATFORMS,
  BUILD_STATUS,
  MAX_BUILDS_PER_GAME,
  MAX_BUILD_BYTES,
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

/** `accept` do seletor: as extensões de todas as plataformas, sem repetir. */
const ACCEPTED_EXTENSIONS = [...new Set(BUILD_PLATFORMS.flatMap((platform) => platform.extensions))].join(",");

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

export default function GameBuildsEditor({ gameSlug }) {
  const [builds, setBuilds] = useState([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadMsg, setLoadMsg] = useState({ type: null, text: "" });

  // Formulário de envio
  const [platform, setPlatform] = useState(BUILD_PLATFORMS[0].id);
  const [access, setAccess] = useState(BUILD_ACCESS.open);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Mensagens de envio/remoção em estado próprio: `loadMsg` é sobre a lista.
  const [actionMsg, setActionMsg] = useState({ type: null, text: "" });
  const [deletingId, setDeletingId] = useState(null);
  const fileInputRef = useRef(null);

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

      setBuilds(Array.isArray(data.builds) ? data.builds : []);
      setCanManage(Boolean(data.can_manage));
      setLoadMsg({ type: null, text: "" });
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

  const platformInfo = getBuildPlatform(platform) || BUILD_PLATFORMS[0];

  /**
   * Primeira peneira, antes de qualquer chamada.
   *
   * A API valida de novo — esta checagem existe só para não gastar um pedido de
   * URL assinada com um arquivo que já se sabe recusado (`.exe` em Linux, 3 GB
   * num teto de 2 GB). A mensagem é a mesma que a API daria, para a tela não
   * passar a contar outra versão da regra.
   */
  function selectionProblem(selectedFile) {
    if (!selectedFile) return "Escolha o arquivo do jogo.";

    const extension = buildFileExtension(selectedFile.name);

    if (!extension || !platformInfo.extensions.includes(extension)) {
      return `Para ${platformInfo.label}, o arquivo precisa ser ${platformInfo.extensions.join(", ")}.`;
    }

    if (selectedFile.size > MAX_BUILD_BYTES) {
      return `O arquivo tem ${formatBytesPtBr(selectedFile.size)} e o limite por arquivo é ${formatBytesPtBr(MAX_BUILD_BYTES)}.`;
    }

    if (builds.length >= MAX_BUILDS_PER_GAME) {
      return `Este jogo já tem ${MAX_BUILDS_PER_GAME} arquivos. Remova um antes de enviar outro.`;
    }

    return null;
  }

  /** Passo 1: cria a linha `pending` e devolve a URL de envio. */
  async function prepareUpload(selectedFile) {
    const res = await fetch(`/api/v1/games/${encodeURIComponent(gameSlug)}/builds`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        platform,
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

  async function handleUpload() {
    if (uploading) return;

    const problem = selectionProblem(file);

    if (problem) {
      setActionMsg({ type: "error", text: problem });
      return;
    }

    setActionMsg({ type: null, text: "" });
    setUploading(true);

    try {
      const prepared = await prepareUpload(file);
      await putFile(prepared.upload, file);
      const confirmed = await confirmUpload(prepared.build.id);

      setActionMsg({
        type: "success",
        text: `"${confirmed.file_name}" publicado e liberado para download.`,
      });

      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await loadBuilds();
    } catch (error) {
      setActionMsg({ type: "error", text: error.message || "Não foi possível publicar o arquivo." });
      // A linha `pending` pode ter ficado: recarregar mostra o que a API tem,
      // em vez de deixar a lista com a impressão de que nada aconteceu.
      await loadBuilds();
    } finally {
      setUploading(false);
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
          O pacote vai direto do navegador para o storage. Até {MAX_BUILDS_PER_GAME} arquivos por jogo, com no máximo{" "}
          {formatBytesPtBr(MAX_BUILD_BYTES)} cada.
        </p>
      </div>

      {loading ? (
        <div className={styles.loading}>
          <Spinner size="small" />
        </div>
      ) : (
        <>
          {loadMsg.text && <StatusMessageComponent type={loadMsg.type} message={loadMsg.text} />}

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
                        {buildPlatformLabel(build.platform)} · {formatBytesPtBr(build.size_bytes)}
                        {build.ready_at ? ` · ${formatDateBR(build.ready_at)}` : ""}
                        {build.downloads_count > 0 ? ` · ${build.downloads_count} ${build.downloads_count === 1 ? "download" : "downloads"}` : ""}
                        {/* Procedência da esteira: é o que diz "este zip saiu da
                            tag v1.2.0", sem o servidor conferir contra o Git. */}
                        {build.source_tag ? ` · ${build.source_tag}` : ""}
                        {build.source_commit ? ` · ${build.source_commit.slice(0, 7)}` : ""}
                      </span>
                    </div>

                    <div className={styles.itemTags}>
                      <span
                        className={build.access === BUILD_ACCESS.entitled ? styles.tagPaid : styles.tagFree}
                        title={BUILD_ACCESS_HINTS[build.access] || undefined}
                      >
                        {BUILD_ACCESS_LABELS[build.access] || build.access}
                      </span>
                      {build.status === BUILD_STATUS.pending && <span className={styles.tagPending}>Aguardando confirmação</span>}
                      {/* Bloqueado pela moderação: a linha continua na lista de
                          quem administra o jogo, com o motivo explícito, mas o
                          arquivo não é servido para ninguém. */}
                      {build.blocked && <span className={styles.tagBlocked}>Retirado do ar</span>}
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
                      {canManage && (
                        <button
                          type="button"
                          className={styles.btnDangerSmall}
                          onClick={() => handleDelete(build)}
                          disabled={deletingId === build.id}
                        >
                          {deletingId === build.id ? "Removendo…" : "Remover"}
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {actionMsg.text && <StatusMessageComponent type={actionMsg.type} message={actionMsg.text} />}

          {canManage ? (
            <div className={styles.form}>
              <p className={styles.formTitle}>Publicar novo arquivo</p>

              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>Plataforma</span>
                  <select className={styles.input} value={platform} onChange={(e) => setPlatform(e.target.value)}>
                    {BUILD_PLATFORMS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>Quem pode baixar</span>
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

                <label className={`${styles.field} ${styles.fieldWide}`}>
                  <span className={styles.label}>Arquivo</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className={styles.fileInput}
                    accept={ACCEPTED_EXTENSIONS}
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    disabled={uploading}
                  />
                  <span className={styles.hint}>
                    Formatos aceitos: {platformInfo.extensions.join(", ")}
                    {file ? ` · ${formatBytesPtBr(file.size)}` : ""}
                  </span>
                </label>
              </div>

              <div className={styles.actions}>
                <button type="button" className={styles.btnPrimary} onClick={handleUpload} disabled={uploading || !file}>
                  {uploading ? (
                    <>
                      <Spinner size="small" /> Enviando…
                    </>
                  ) : (
                    "Publicar arquivo"
                  )}
                </button>
              </div>
            </div>
          ) : (
            <p className={styles.hint}>Só quem administra o jogo pode publicar ou remover arquivos.</p>
          )}

          {/*
            Token de build: a mesma publicação, sem navegador. Fica depois do
            formulário porque é o caminho alternativo — quem arrasta um zip na
            tela não precisa dele, e quem tem esteira não quer arrastar nada.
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
};
