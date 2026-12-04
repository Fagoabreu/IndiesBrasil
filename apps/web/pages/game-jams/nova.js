"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import SeoHead from "@/components/SeoHead";
import { PageShell } from "@/components/ui/organisms";
import { useUser } from "@/context/UserContext";
import { pageTitle, SITE_URL } from "@/lib/seo";
import { instantToWallClock, wallClockToInstant } from "@/lib/eventFormat";
import styles from "./nova.module.css";

const PAGE_TITLE = pageTitle("Abrir uma game jam");
const PAGE_DESCRIPTION = "Ative o sistema de jam num evento do tipo Game Jam: tema, regras e prazos de inscrição e votação.";

/** Uma semana de votação é o padrão; a organização muda antes de salvar. */
const VOTING_DAYS = 7;

function plusDays(value, days) {
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? "" : new Date(instant.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Abrir a jam de um evento.
 *
 * A jam não é criada do nada: ela é o sistema de um evento `game_jam` que já
 * existe na agenda. Por isso a página exige `?event=<id>` e mostra o evento
 * antes de qualquer campo — sem isso o organizador criaria uma jam solta, sem
 * data nem banner, e a agenda não saberia dela.
 *
 * A permissão real é do model (`event.canManageEvent`). Aqui a tela só evita
 * pedir dados para quem vai receber 403.
 */
export default function NovaJamPage() {
  const router = useRouter();
  const { user, loadingUser } = useUser();

  const eventId = useMemo(() => {
    const value = router.query.event;
    return typeof value === "string" ? value : "";
  }, [router.query.event]);

  const [event, setEvent] = useState(null);
  const [eventError, setEventError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState(() => ({
    theme: "",
    description: "",
    rules: "",
    submissions_open_at: instantToWallClock(Date.now()),
    submissions_close_at: "",
    voting_close_at: "",
  }));

  useEffect(() => {
    if (!eventId) return undefined;

    let active = true;

    fetch(`/api/v1/events/${eventId}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("evento");
        const data = await response.json();
        if (!active) return;

        setEvent(data);
        // Os prazos nascem da data do evento: inscrições até o fim dele e uma
        // semana de votação depois. É o palpite certo para quase toda jam, e o
        // formulário deixa ajustar antes de criar.
        setForm((previous) => ({
          ...previous,
          submissions_close_at: instantToWallClock(data.ends_at),
          voting_close_at: instantToWallClock(plusDays(data.ends_at, VOTING_DAYS)),
        }));
      })
      .catch(() => {
        if (active) setEventError("Evento não encontrado. Abra a jam a partir da página do evento na agenda.");
      });

    return () => {
      active = false;
    };
  }, [eventId]);

  function setField(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  async function handleSubmit(submitEvent) {
    submitEvent.preventDefault();
    setError("");
    setBusy(true);

    try {
      const body = {
        event_id: eventId,
        theme: form.theme,
        description: form.description,
        rules: form.rules,
        submissions_open_at: wallClockToInstant(form.submissions_open_at).toISOString(),
        submissions_close_at: wallClockToInstant(form.submissions_close_at).toISOString(),
        voting_close_at: wallClockToInstant(form.voting_close_at).toISOString(),
      };

      const response = await fetch("/api/v1/game-jams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        setError(payload?.message ?? "Não foi possível abrir a jam.");
        return;
      }

      const jam = await response.json();
      await router.push(`/game-jams/${jam.slug}`);
    } catch {
      setError("Confira os prazos: a abertura, o fim das inscrições e o fim da votação precisam ser datas válidas.");
    } finally {
      setBusy(false);
    }
  }

  if (!eventId) {
    return (
      <PageShell width="form">
        <SeoHead title={PAGE_TITLE} description={PAGE_DESCRIPTION} canonical={`${SITE_URL}/game-jams/nova`} />
        <h1 className={styles.title}>Abrir uma game jam</h1>
        <p className={styles.hint}>
          A jam é o sistema de um evento do tipo <strong>Game Jam</strong>. Comece pela agenda:{" "}
          <Link href="/agenda" className={styles.link}>
            escolha o evento
          </Link>{" "}
          e use o botão de abrir a jam na página dele.
        </p>
      </PageShell>
    );
  }

  if (loadingUser) {
    return (
      <PageShell width="form">
        <p className={styles.hint}>Carregando...</p>
      </PageShell>
    );
  }

  if (!user) {
    return (
      <PageShell width="form">
        <SeoHead title={PAGE_TITLE} description={PAGE_DESCRIPTION} canonical={`${SITE_URL}/game-jams/nova`} />
        <h1 className={styles.title}>Abrir uma game jam</h1>
        <p className={styles.hint}>
          <Link href={`/login?next=${encodeURIComponent(`/game-jams/nova?event=${eventId}`)}`} className={styles.link}>
            Entre na sua conta
          </Link>{" "}
          para abrir a jam. Só quem organiza o evento pode fazer isso.
        </p>
      </PageShell>
    );
  }

  return (
    <PageShell width="form">
      <SeoHead title={PAGE_TITLE} description={PAGE_DESCRIPTION} canonical={`${SITE_URL}/game-jams/nova`} />

      <h1 className={styles.title}>Abrir uma game jam</h1>

      {eventError && <p className={styles.error}>{eventError}</p>}

      {event && (
        <p className={styles.hint}>
          Evento: <strong>{event.title}</strong>{" "}
          <Link href={`/agenda/${event.id}`} className={styles.link}>
            ver na agenda
          </Link>
        </p>
      )}

      {event && event.event_type !== "game_jam" && (
        <p className={styles.error}>
          Este evento é do tipo <strong>{event.event_type}</strong>. Só um evento do tipo Game Jam pode ter sistema de jam — mude o tipo na edição do
          evento.
        </p>
      )}

      <form className={styles.form} onSubmit={handleSubmit}>
        <label className={styles.label} htmlFor="theme">
          Tema
        </label>
        <input
          id="theme"
          className={styles.input}
          value={form.theme}
          maxLength={160}
          onChange={(changeEvent) => setField("theme", changeEvent.target.value)}
          placeholder="Ex.: jogos feitos em 48 horas com uma única cor"
          disabled={busy}
          required
        />

        <label className={styles.label} htmlFor="description">
          Descrição
        </label>
        <textarea
          id="description"
          className={styles.textarea}
          rows={3}
          value={form.description}
          onChange={(changeEvent) => setField("description", changeEvent.target.value)}
          disabled={busy}
        />

        <label className={styles.label} htmlFor="rules">
          Regras
        </label>
        <textarea
          id="rules"
          className={styles.textarea}
          rows={6}
          value={form.rules}
          onChange={(changeEvent) => setField("rules", changeEvent.target.value)}
          placeholder="Quem pode participar, tamanho da equipe, o que conta como entrega, critérios de votação..."
          disabled={busy}
        />

        <div className={styles.windowGrid}>
          <div>
            <label className={styles.label} htmlFor="open">
              Abertura das inscrições
            </label>
            <input
              id="open"
              type="datetime-local"
              className={styles.input}
              value={form.submissions_open_at}
              onChange={(changeEvent) => setField("submissions_open_at", changeEvent.target.value)}
              disabled={busy}
              required
            />
          </div>
          <div>
            <label className={styles.label} htmlFor="close">
              Fim das inscrições
            </label>
            <input
              id="close"
              type="datetime-local"
              className={styles.input}
              value={form.submissions_close_at}
              onChange={(changeEvent) => setField("submissions_close_at", changeEvent.target.value)}
              disabled={busy}
              required
            />
          </div>
          <div>
            <label className={styles.label} htmlFor="voting">
              Fim da votação
            </label>
            <input
              id="voting"
              type="datetime-local"
              className={styles.input}
              value={form.voting_close_at}
              onChange={(changeEvent) => setField("voting_close_at", changeEvent.target.value)}
              disabled={busy}
              required
            />
          </div>
        </div>

        <p className={styles.hint}>
          Horários de Brasília. Os prazos precisam ser crescentes: abertura, fim das inscrições e, depois, fim da votação. Depois que as inscrições
          fecharem, os prazos não mudam mais.
        </p>

        {error && (
          <p className={styles.error} role="status" aria-live="polite">
            {error}
          </p>
        )}

        <button type="submit" className={styles.primary} disabled={busy || (event && event.event_type !== "game_jam")}>
          {busy ? "Abrindo..." : "Abrir a jam"}
        </button>
      </form>
    </PageShell>
  );
}
