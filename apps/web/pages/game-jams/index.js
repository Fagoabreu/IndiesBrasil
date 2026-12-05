"use client";
import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import SeoHead from "@/components/SeoHead";
import { PageHeader, PageShell } from "@/components/ui/organisms";
import { pageTitle, SITE_URL } from "@/lib/seo";
import { JAM_PHASE, JAM_PHASE_LABELS, jamPhase } from "@/lib/gameJam";
import { formatDateTimeBR } from "@/lib/dateFormat";
import styles from "./index.module.css";

const PAGE_TITLE = pageTitle("Game jams");
const PAGE_DESCRIPTION = "Jams da comunidade indie brasileira: tema, prazos de inscrição, jogos participantes e resultado da votação.";
const PAGE_URL = `${SITE_URL}/game-jams`;

/** Abas de filtro. O valor é a fase; `all` mostra tudo. */
const FILTERS = [
  { id: "all", label: "Todas" },
  { id: JAM_PHASE.submissions, label: "Recebendo jogos" },
  { id: JAM_PHASE.voting, label: "Votação" },
  { id: JAM_PHASE.results, label: "Encerradas" },
];

/**
 * Classe por fase, escrita à mão.
 *
 * `styles[jam.phase]` economizaria oito linhas e esconderia as classes do
 * `audit-css-modules`, que lê o arquivo e não executa o componente — o mesmo
 * motivo do mapa `WIDTH_CLASS` em `PageShell`.
 */
const PHASE_CLASS = {
  [JAM_PHASE.scheduled]: styles.phaseScheduled,
  [JAM_PHASE.submissions]: styles.phaseSubmissions,
  [JAM_PHASE.voting]: styles.phaseVoting,
  [JAM_PHASE.results]: styles.phaseResults,
  [JAM_PHASE.cancelled]: styles.phaseCancelled,
};

/**
 * A lista vem do servidor para o HTML já sair com link para cada jam — sem
 * isso o visitante (e o buscador) só veria um spinner, que é a armadilha já
 * documentada em `/jogos`.
 */
export async function getServerSideProps() {
  // `getServerSideProps` não passa pelo middleware: consulta a mesma lista de
  // leitura anônima do controller, para revogar o acesso num lugar só.
  const { anonymousCan } = await import("@/infra/controller");
  if (!anonymousCan("read:game_jam:all")) return { notFound: true };

  const gameJam = (await import("@/models/gameJam")).default;
  const rows = await gameJam.findAll();

  return {
    // `Date` não é serializável em props do Next — o `toISOString` implícito do
    // JSON resolve os prazos e o `created_at` de uma vez.
    props: { initialJams: JSON.parse(JSON.stringify(rows)) },
  };
}

export default function GameJamsPage({ initialJams = [] }) {
  const [filter, setFilter] = useState("all");

  /**
   * A fase é recalculada no cliente, e não lida do servidor: entre o SSR e o
   * primeiro render pode ter passado tempo suficiente para uma jam fechar as
   * inscrições, e o selo da lista não pode discordar do botão da página dela.
   */
  const jams = useMemo(() => initialJams.map((jam) => ({ ...jam, phase: jamPhase(jam) })), [initialJams]);

  const visible = filter === "all" ? jams : jams.filter((jam) => jam.phase === filter);
  const openCount = jams.filter((jam) => jam.phase === JAM_PHASE.submissions || jam.phase === JAM_PHASE.voting).length;

  return (
    <>
      <SeoHead title={PAGE_TITLE} description={PAGE_DESCRIPTION} canonical={PAGE_URL} />

      <PageShell width="wide">
        <PageHeader
          eyebrow="Comunidade"
          title="Game jams"
          subtitle="Tema, prazo e votação da comunidade. A jam nasce de um evento da agenda — entre, inscreva um jogo e vote no que mais gostou."
          badge={openCount > 0 ? `${openCount} em andamento` : null}
        >
          <div className={styles.filters} role="group" aria-label="Filtrar game jams">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`${styles.filter} ${filter === item.id ? styles.filterActive : ""}`}
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </PageHeader>

        {visible.length === 0 ? (
          <div className={styles.empty} role="status">
            <p className={styles.emptyTitle}>{filter === "all" ? "Nenhuma game jam publicada ainda." : "Nada nesta fase."}</p>
            <p className={styles.emptyHint}>
              Para abrir uma jam, crie um evento do tipo <strong>Game Jam</strong> na agenda e ative o sistema na página do evento.
            </p>
            <Link href="/agenda" className={styles.emptyLink}>
              Ver a agenda
            </Link>
          </div>
        ) : (
          <ul className={styles.grid}>
            {visible.map((jam) => (
              <li key={jam.id}>
                <Link href={`/game-jams/${jam.slug}`} className={styles.card}>
                  <div className={styles.cover}>
                    {jam.banner_url ? (
                      <Image src={jam.banner_url} alt="" fill sizes="(max-width: 700px) 92vw, 320px" className={styles.coverImg} />
                    ) : (
                      <span className={styles.coverFallback} aria-hidden="true">
                        {jam.theme.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className={styles.cardBody}>
                    <div className={styles.cardTop}>
                      <span className={`${styles.phase} ${PHASE_CLASS[jam.phase] ?? ""}`}>{JAM_PHASE_LABELS[jam.phase]}</span>
                      <span className={styles.entries}>
                        {jam.entries_count} {jam.entries_count === 1 ? "jogo" : "jogos"}
                      </span>
                    </div>

                    <h2 className={styles.cardTitle}>{jam.event_title}</h2>
                    <p className={styles.theme}>Tema: {jam.theme}</p>

                    <p className={styles.deadline}>
                      {jam.phase === JAM_PHASE.voting
                        ? `Votação até ${formatDateTimeBR(jam.voting_close_at)}`
                        : `Inscrições até ${formatDateTimeBR(jam.submissions_close_at)}`}
                    </p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PageShell>
    </>
  );
}
