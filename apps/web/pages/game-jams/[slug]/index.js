"use client";
import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import SeoHead from "@/components/SeoHead";
import { PageShell } from "@/components/ui/organisms";
import { useUser } from "@/context/UserContext";
import { pageTitle, SITE_URL } from "@/lib/seo";
import { JAM_PHASE, JAM_PHASE_HINTS, JAM_PHASE_LABELS, canEditWindows, canSubmitEntry, canVote, jamPhase, showsResults } from "@/lib/gameJam";
import { formatDateTimeBR } from "@/lib/dateFormat";
import { instantToWallClock, wallClockToInstant } from "@/lib/eventFormat";
import styles from "./index.module.css";

/**
 * Classe por fase, escrita à mão pelo mesmo motivo da listagem: o
 * `audit-css-modules` lê o arquivo e não executa o componente.
 */
const PHASE_CLASS = {
  [JAM_PHASE.scheduled]: styles.phaseScheduled,
  [JAM_PHASE.submissions]: styles.phaseSubmissions,
  [JAM_PHASE.voting]: styles.phaseVoting,
  [JAM_PHASE.results]: styles.phaseResults,
  [JAM_PHASE.cancelled]: styles.phaseCancelled,
};

/**
 * A jam é servida no SSR sem sessão (tema, prazos, inscrições), e o `useUser`
 * do cliente completa o que depende de quem está olhando: `can_manage`,
 * `my_vote_entry_id` e a contagem de votos na fase de resultado.
 *
 * `getServerSideProps` não passa pelo middleware, então a leitura anônima é
 * conferida com a mesma lista do controller.
 */
export async function getServerSideProps(context) {
  const { anonymousCan } = await import("@/infra/controller");
  if (!anonymousCan("read:game_jam")) return { notFound: true };

  const gameJam = (await import("@/models/gameJam")).default;

  try {
    const jam = await gameJam.findBySlug(context.params.slug);
    return { props: { initialJam: JSON.parse(JSON.stringify(jam)) } };
  } catch (error) {
    // Jam de evento privado ou rascunho já chega aqui como 404 do model — a
    // página não pode transformar "não é para você ver" em 500.
    if (error?.statusCode === 404) return { notFound: true };
    throw error;
  }
}

/**
 * Busca a jam pelo endpoint (com sessão) e, com as inscrições abertas, os jogos
 * que a pessoa pode inscrever.
 *
 * Devolve dados em vez de chamar `setState`: o efeito de montagem atualiza o
 * estado **na resposta**, nunca no corpo do efeito.
 */
async function loadJam(slug) {
  const response = await fetch(`/api/v1/game-jams/${slug}`);
  if (!response.ok) return null;

  const jam = await response.json();

  if (jamPhase(jam) !== JAM_PHASE.submissions) return { jam, candidates: [] };

  const candidatesResponse = await fetch(`/api/v1/game-jams/${slug}/candidates`);
  const candidates = candidatesResponse.ok ? await candidatesResponse.json() : [];

  return { jam, candidates };
}

export default function GameJamPage({ initialJam }) {
  const { user } = useUser();

  const [jam, setJam] = useState(initialJam);
  const [candidates, setCandidates] = useState([]);
  const [selectedGame, setSelectedGame] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [form, setForm] = useState(() => ({
    theme: initialJam.theme ?? "",
    description: initialJam.description ?? "",
    rules: initialJam.rules ?? "",
    submissions_open_at: instantToWallClock(initialJam.submissions_open_at),
    submissions_close_at: instantToWallClock(initialJam.submissions_close_at),
    voting_close_at: instantToWallClock(initialJam.voting_close_at),
  }));

  const phase = jamPhase(jam);
  const finished = showsResults(phase);

  /**
   * Dados que dependem de quem está olhando: `can_manage`, o voto pessoal e os
   * jogos que a pessoa pode inscrever. Só com sessão — o HTML do servidor já
   * traz o que é público.
   */
  useEffect(() => {
    if (!user) return undefined;

    let active = true;

    loadJam(jam.slug)
      .then((data) => {
        if (!active || !data) return;
        setJam(data.jam);
        setCandidates(data.candidates);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [user, jam.slug]);

  /** Recarrega depois de uma ação (inscrever, votar, salvar, cancelar). */
  async function refresh() {
    const data = await loadJam(jam.slug).catch(() => null);
    if (!data) return;

    setJam(data.jam);
    setCandidates(data.candidates);
  }

  async function request(url, { method = "POST", body } = {}) {
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });

      if (response.ok) return true;

      const payload = await response.json().catch(() => null);
      setError(payload?.message ?? "Não foi possível concluir a ação.");
      return false;
    } catch {
      setError("Falha de rede. Tente novamente.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitEntry(event) {
    event.preventDefault();

    if (!selectedGame) {
      setError("Escolha um dos seus jogos para inscrever.");
      return;
    }

    if (await request(`/api/v1/game-jams/${jam.slug}/entries`, { body: { game_slug: selectedGame } })) {
      setSelectedGame("");
      setNotice("Jogo inscrito. Boa sorte!");
      await refresh();
    }
  }

  async function handleWithdraw(gameSlug) {
    const query = new URLSearchParams({ game_slug: gameSlug });
    if (await request(`/api/v1/game-jams/${jam.slug}/entries?${query}`, { method: "DELETE" })) {
      setNotice("Inscrição retirada.");
      await refresh();
    }
  }

  async function handleVote(gameSlug) {
    if (await request(`/api/v1/game-jams/${jam.slug}/votes`, { method: "PUT", body: { game_slug: gameSlug } })) {
      setNotice("Voto registrado. Um voto por pessoa — votar de novo em outro jogo troca o seu voto.");
      await refresh();
    }
  }

  async function handleClearVote() {
    if (await request(`/api/v1/game-jams/${jam.slug}/votes`, { method: "DELETE" })) {
      setNotice("Voto removido.");
      await refresh();
    }
  }

  async function handleSaveSettings(event) {
    event.preventDefault();

    const body = { theme: form.theme, description: form.description, rules: form.rules };

    if (canEditWindows(phase)) {
      if (!form.submissions_open_at || !form.submissions_close_at || !form.voting_close_at) {
        setError("Preencha os três prazos.");
        return;
      }

      body.submissions_open_at = wallClockToInstant(form.submissions_open_at).toISOString();
      body.submissions_close_at = wallClockToInstant(form.submissions_close_at).toISOString();
      body.voting_close_at = wallClockToInstant(form.voting_close_at).toISOString();
    }

    if (await request(`/api/v1/game-jams/${jam.slug}`, { method: "PATCH", body })) {
      setNotice("Configuração salva.");
      await refresh();
    }
  }

  async function handleCancelJam() {
    if (await request(`/api/v1/game-jams/${jam.slug}`, { method: "DELETE" })) {
      setConfirmCancel(false);
      setNotice("Jam cancelada. As inscrições e os votos ficaram gravados.");
      await refresh();
    }
  }

  /**
   * Anuncia o resultado no feed. O texto é montado pela API a partir do
   * ranking — a tela não manda conteúdo, só o pedido.
   */
  async function handlePublishResults() {
    if (await request(`/api/v1/game-jams/${jam.slug}/results`)) {
      setNotice("Resultado publicado no feed.");
      await refresh();
    }
  }

  function setField(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  const pageTitleText = pageTitle(`${jam.event_title} — Game jam`);
  const pageDescription = `${jam.theme} — ${JAM_PHASE_LABELS[phase]} na game jam ${jam.event_title}.`;

  return (
    <>
      <SeoHead title={pageTitleText} description={pageDescription} canonical={`${SITE_URL}/game-jams/${jam.slug}`} />

      <PageShell width="content">
        <Link href="/game-jams" className={styles.back}>
          ← Game jams
        </Link>

        <header className={styles.hero}>
          {jam.banner_url && (
            <div className={styles.banner}>
              <Image src={jam.banner_url} alt="" fill sizes="(max-width: 932px) 100vw, 860px" className={styles.bannerImg} priority />
            </div>
          )}

          <div className={styles.heroBody}>
            <div className={styles.badges}>
              <span className={`${styles.phase} ${PHASE_CLASS[phase] ?? ""}`}>{JAM_PHASE_LABELS[phase]}</span>
              {jam.org_name && (
                <Link href={`/estudios/${jam.org_slug}`} className={styles.orgBadge}>
                  {jam.org_name}
                </Link>
              )}
            </div>

            <h1 className={styles.title}>{jam.event_title}</h1>
            <p className={styles.theme}>
              Tema: <strong>{jam.theme}</strong>
            </p>
            <p className={styles.hint}>{JAM_PHASE_HINTS[phase]}</p>
          </div>
        </header>

        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt>Inscrições até</dt>
            <dd>{formatDateTimeBR(jam.submissions_close_at)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Votação até</dt>
            <dd>{formatDateTimeBR(jam.voting_close_at)}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Jogos inscritos</dt>
            <dd>{jam.entries.length}</dd>
          </div>
          <div className={styles.fact}>
            <dt>Evento na agenda</dt>
            <dd>
              <Link href={`/agenda/${jam.event_id}`} className={styles.factLink}>
                ver evento
              </Link>
            </dd>
          </div>
        </dl>

        {(error || notice) && (
          <p className={error ? styles.error : styles.notice} role="status" aria-live="polite">
            {error || notice}
          </p>
        )}

        {jam.description && <p className={styles.description}>{jam.description}</p>}

        {jam.rules && (
          <section className={styles.rules}>
            <h2 className={styles.sectionTitle}>Regras</h2>
            {/* Texto corrido, com as quebras que a organização digitou. O campo é
                texto puro na API: Markdown aqui prometeria link e heading que não
                existem. */}
            <p className={styles.rulesText}>{jam.rules}</p>
          </section>
        )}

        {/* ── INSCRIÇÃO ── */}
        {canSubmitEntry(phase) && (
          <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>Inscrever um jogo</h2>

            {!user ? (
              <p className={styles.panelHint}>
                <Link href={`/login?next=${encodeURIComponent(`/game-jams/${jam.slug}`)}`} className={styles.factLink}>
                  Entre na sua conta
                </Link>{" "}
                para inscrever um jogo seu.
              </p>
            ) : candidates.length === 0 ? (
              <p className={styles.panelHint}>
                Você não tem jogos elegíveis: só entra um jogo que você criou (ou que o seu estúdio administra) e que ainda não esteja inscrito.{" "}
                <Link href="/estudios?member=me" className={styles.factLink}>
                  Ver os meus estúdios
                </Link>
              </p>
            ) : (
              <form className={styles.inlineForm} onSubmit={handleSubmitEntry}>
                <label className={styles.label} htmlFor="jamGame">
                  Jogo
                </label>
                <select
                  id="jamGame"
                  className={styles.select}
                  value={selectedGame}
                  onChange={(event) => setSelectedGame(event.target.value)}
                  disabled={busy}
                >
                  <option value="">Escolha um jogo</option>
                  {candidates.map((game) => (
                    <option key={game.slug} value={game.slug}>
                      {game.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className={styles.primary} disabled={busy}>
                  {busy ? "Inscrevendo..." : "Inscrever"}
                </button>
              </form>
            )}
          </section>
        )}

        {/* ── ENTRADAS ── */}
        <section className={styles.entriesSection}>
          <div className={styles.sectionHeader}>
            <h2 className={styles.sectionTitle}>{finished ? "Resultado" : "Jogos inscritos"}</h2>
            {canVote(phase) && jam.my_vote_entry_id && (
              <button type="button" className={styles.ghost} onClick={handleClearVote} disabled={busy}>
                Remover meu voto
              </button>
            )}
          </div>

          {jam.entries.length === 0 ? (
            <p className={styles.panelHint}>Nenhum jogo inscrito ainda.</p>
          ) : (
            <ul className={styles.entries}>
              {jam.entries.map((entry) => {
                const voted = jam.my_vote_entry_id === entry.id;
                const mine = Boolean(user?.username) && entry.submitted_by_username === user.username;

                return (
                  <li key={entry.id} className={`${styles.entry} ${voted ? styles.entryVoted : ""}`}>
                    <Link href={`/jogos/${entry.game_slug}`} className={styles.entryMain}>
                      <div className={styles.entryCover}>
                        {entry.image_url ? (
                          <Image src={entry.image_url} alt="" fill sizes="96px" className={styles.entryImg} />
                        ) : (
                          <span className={styles.entryFallback} aria-hidden="true">
                            {entry.game_name.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                      </div>

                      <div className={styles.entryText}>
                        {finished && <span className={styles.rank}>{entry.position}º</span>}
                        <p className={styles.entryName}>{entry.game_name}</p>
                        {entry.short_description && <p className={styles.entryDesc}>{entry.short_description}</p>}
                        <p className={styles.entryMeta}>
                          {finished
                            ? `${entry.vote_count} ${entry.vote_count === 1 ? "voto" : "votos"}`
                            : `inscrito por ${entry.submitted_by_username ?? "membro"}`}
                        </p>
                      </div>
                    </Link>

                    <div className={styles.entryActions}>
                      {canVote(phase) && user && !mine && (
                        <button
                          type="button"
                          className={voted ? styles.primary : styles.ghost}
                          onClick={() => handleVote(entry.game_slug)}
                          disabled={busy}
                          aria-pressed={voted}
                        >
                          {voted ? "Seu voto" : "Votar"}
                        </button>
                      )}
                      {canSubmitEntry(phase) && mine && (
                        <button type="button" className={styles.ghost} onClick={() => handleWithdraw(entry.game_slug)} disabled={busy}>
                          Retirar
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {canVote(phase) && !user && (
            <p className={styles.panelHint}>
              <Link href={`/login?next=${encodeURIComponent(`/game-jams/${jam.slug}`)}`} className={styles.factLink}>
                Entre na sua conta
              </Link>{" "}
              para votar. Um voto por pessoa, e ninguém vota no próprio jogo.
            </p>
          )}

          {/*
            Anúncio do resultado: fica aqui, embaixo do ranking, porque é o
            ranking que o organizador está olhando quando decide publicar. O
            botão só existe depois do fim da votação — antes disso a API recusa,
            e um botão que sempre falha não é botão.
          */}
          {finished && jam.can_manage && (
            <div className={styles.publishBlock}>
              {jam.results_post_id ? (
                <p className={styles.panelHint}>
                  O resultado está anunciado no feed.{" "}
                  <Link href={`/agenda/${jam.event_id}`} className={styles.factLink}>
                    Ver os posts do evento
                  </Link>
                </p>
              ) : (
                <>
                  <button type="button" className={styles.primary} onClick={handlePublishResults} disabled={busy}>
                    {busy ? "Publicando..." : "Publicar resultado no feed"}
                  </button>
                  <p className={styles.panelHint}>
                    O post sai na sua conta: três primeiros colocados, total de inscritos e votos, e o link deste ranking.
                  </p>
                </>
              )}
            </div>
          )}
        </section>

        {/* ── GERENCIAR (só quem organiza o evento) ── */}
        {jam.can_manage && (
          <section className={styles.manage}>
            <h2 className={styles.sectionTitle}>Gerenciar a jam</h2>

            <form className={styles.manageForm} onSubmit={handleSaveSettings}>
              <label className={styles.label} htmlFor="jamTheme">
                Tema
              </label>
              <input
                id="jamTheme"
                className={styles.input}
                value={form.theme}
                maxLength={160}
                onChange={(event) => setField("theme", event.target.value)}
                disabled={busy || phase === JAM_PHASE.cancelled}
              />

              <label className={styles.label} htmlFor="jamDescription">
                Descrição
              </label>
              <textarea
                id="jamDescription"
                className={styles.textarea}
                rows={3}
                value={form.description}
                onChange={(event) => setField("description", event.target.value)}
                disabled={busy || phase === JAM_PHASE.cancelled}
              />

              <label className={styles.label} htmlFor="jamRules">
                Regras
              </label>
              <textarea
                id="jamRules"
                className={styles.textarea}
                rows={6}
                value={form.rules}
                onChange={(event) => setField("rules", event.target.value)}
                disabled={busy || phase === JAM_PHASE.cancelled}
              />

              {canEditWindows(phase) ? (
                <>
                  <div className={styles.windowGrid}>
                    <div>
                      <label className={styles.label} htmlFor="jamOpen">
                        Abertura das inscrições
                      </label>
                      <input
                        id="jamOpen"
                        type="datetime-local"
                        className={styles.input}
                        value={form.submissions_open_at}
                        onChange={(event) => setField("submissions_open_at", event.target.value)}
                        disabled={busy}
                      />
                    </div>
                    <div>
                      <label className={styles.label} htmlFor="jamClose">
                        Fim das inscrições
                      </label>
                      <input
                        id="jamClose"
                        type="datetime-local"
                        className={styles.input}
                        value={form.submissions_close_at}
                        onChange={(event) => setField("submissions_close_at", event.target.value)}
                        disabled={busy}
                      />
                    </div>
                    <div>
                      <label className={styles.label} htmlFor="jamVoting">
                        Fim da votação
                      </label>
                      <input
                        id="jamVoting"
                        type="datetime-local"
                        className={styles.input}
                        value={form.voting_close_at}
                        onChange={(event) => setField("voting_close_at", event.target.value)}
                        disabled={busy}
                      />
                    </div>
                  </div>
                  <p className={styles.panelHint}>
                    Horários de Brasília. Depois que as inscrições fecham, os prazos não mudam mais — só o tema e as regras.
                  </p>
                </>
              ) : (
                <p className={styles.panelHint}>Os prazos estão travados: as inscrições já fecharam. Tema e regras continuam editáveis.</p>
              )}

              <div className={styles.manageActions}>
                <button type="submit" className={styles.primary} disabled={busy || phase === JAM_PHASE.cancelled}>
                  {busy ? "Salvando..." : "Salvar"}
                </button>

                {phase !== JAM_PHASE.cancelled &&
                  phase !== JAM_PHASE.results &&
                  (confirmCancel ? (
                    <>
                      <button type="button" className={styles.danger} onClick={handleCancelJam} disabled={busy}>
                        Confirmar cancelamento
                      </button>
                      <button type="button" className={styles.ghost} onClick={() => setConfirmCancel(false)} disabled={busy}>
                        Manter
                      </button>
                    </>
                  ) : (
                    <button type="button" className={styles.ghost} onClick={() => setConfirmCancel(true)} disabled={busy}>
                      Cancelar jam
                    </button>
                  ))}
              </div>

              <p className={styles.panelHint}>Cancelar não apaga inscrições nem votos: só tira a jam do ar e esconde o resultado.</p>
            </form>
          </section>
        )}
      </PageShell>
    </>
  );
}
