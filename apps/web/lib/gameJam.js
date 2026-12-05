import { ValidationError } from "@/infra/errors";

/**
 * Regras da game jam, em funções puras.
 *
 * A jam **não guarda o próprio estado**: guarda três instantes (abertura das
 * submissões, fim das submissões, fim da votação) e a data de cancelamento. A
 * fase é derivada deles a cada leitura — é o que impede a página dizer
 * "recebendo jogos" enquanto a API recusa a inscrição porque o prazo passou.
 * Não existe coluna `status` a ficar para trás quando o relógio anda, do mesmo
 * jeito que `is_active` do selo é derivado de `expires_at`.
 *
 * As funções daqui são usadas nas três pontas — rota, model (que é quem grava)
 * e componente —, então nada de `Date.now()` escondido: `now` é sempre
 * parâmetro, e o teste fica determinístico.
 *
 * Sobre fuso: as datas chegam em ISO (UTC) e são comparadas como instantes. A
 * conversão de "hora de Brasília" digitada no formulário para instante mora em
 * `lib/eventFormat.js` (`wallClockToInstant`), a mesma que a agenda usa.
 */

/** Fases possíveis de uma jam, na ordem em que acontecem. */
export const JAM_PHASE = Object.freeze({
  scheduled: "scheduled",
  submissions: "submissions",
  voting: "voting",
  results: "results",
  cancelled: "cancelled",
});

export const JAM_PHASE_LABELS = Object.freeze({
  scheduled: "Em breve",
  submissions: "Recebendo jogos",
  voting: "Votação aberta",
  results: "Resultado",
  cancelled: "Cancelada",
});

/**
 * O que se pode fazer agora. Fica junto do rótulo de propósito: a tela mostra a
 * frase e o botão no mesmo bloco, e separar os dois já fez um botão aparecer
 * sem a explicação do porquê.
 */
export const JAM_PHASE_HINTS = Object.freeze({
  scheduled: "As inscrições ainda não abriram.",
  submissions: "Inscreva um jogo seu enquanto o prazo estiver aberto.",
  voting: "As inscrições fecharam. Escolha um jogo para votar.",
  results: "A votação encerrou. Este é o resultado da comunidade.",
  cancelled: "A organização cancelou esta jam.",
});

/** Fases em que a lista pública ainda interessa a quem chega de fora. */
export const JAM_OPEN_PHASES = Object.freeze([JAM_PHASE.submissions, JAM_PHASE.voting]);

/** Um voto por pessoa por jam; trocar o voto é reescrever a mesma linha. */
export const JAM_VOTES_PER_MEMBER = 1;

/** Os três prazos, na ordem em que acontecem. Exportado para a rota e o model. */
export const JAM_WINDOW_FIELDS = Object.freeze(["submissions_open_at", "submissions_close_at", "voting_close_at"]);

const WINDOW_FIELDS = JAM_WINDOW_FIELDS;

/** Rótulos usados nas mensagens de erro, para a recusa dizer qual prazo falta. */
const WINDOW_LABELS = {
  submissions_open_at: "abertura das inscrições",
  submissions_close_at: "fim das inscrições",
  voting_close_at: "fim da votação",
};

function toTime(value) {
  if (value instanceof Date) return value.getTime();
  return typeof value === "string" || typeof value === "number" ? Date.parse(value) : NaN;
}

/**
 * Fase da jam no instante pedido.
 *
 * Cancelar vence tudo: uma jam cancelada não recebe inscrição nem voto mesmo
 * que os prazos ainda estejam no futuro. Fora isso a fase é só comparação de
 * instantes — sem `status` para sincronizar.
 *
 * @param {object} jam linha de `game_jams` (ou objeto equivalente)
 * @param {Date|string|number} [now] instante de referência
 * @returns {"scheduled"|"submissions"|"voting"|"results"|"cancelled"}
 */
export function jamPhase(jam, now = new Date()) {
  if (jam?.cancelled_at) return JAM_PHASE.cancelled;

  const at = toTime(now);

  /**
   * Comparação com `NaN` é sempre `false`, então uma data inválida cai em
   * `results` em vez de estourar. É o comportamento certo para leitura: a
   * validação de data acontece na escrita (`validateJamWindows`), e uma jam
   * gravada por fora não pode derrubar a página de quem só quer ver.
   */
  if (at < toTime(jam?.submissions_open_at)) return JAM_PHASE.scheduled;
  if (at < toTime(jam?.submissions_close_at)) return JAM_PHASE.submissions;
  if (at < toTime(jam?.voting_close_at)) return JAM_PHASE.voting;
  return JAM_PHASE.results;
}

/** Inscrever jogo: só durante o prazo de submissão. */
export function canSubmitEntry(phase) {
  return phase === JAM_PHASE.submissions;
}

/** Votar (e trocar o voto): só durante a votação. */
export function canVote(phase) {
  return phase === JAM_PHASE.voting;
}

/**
 * Contagem de votos e ordem do ranking só aparecem no resultado.
 *
 * Mostrar a parcial durante a votação transforma votação em corrida: quem vota
 * primeiro puxa os indecisos. O model esconde o número, não só o componente —
 * esconder no HTML deixaria a contagem no JSON da rota.
 */
export function showsResults(phase) {
  return phase === JAM_PHASE.results;
}

/**
 * Editar os prazos depois que as inscrições fecharam mudaria a regra no meio do
 * jogo (quem não inscreveu perdeu a chance). Antes disso é ajuste de organização.
 */
export function canEditWindows(phase) {
  return phase === JAM_PHASE.scheduled || phase === JAM_PHASE.submissions;
}

/** Jam encerrada ou cancelada não muda mais nada além de tema e regras. */
export function isFrozen(phase) {
  return phase === JAM_PHASE.results || phase === JAM_PHASE.cancelled;
}

/**
 * Normaliza e valida os três prazos, devolvendo ISO em UTC.
 *
 * Os prazos são **estritamente** crescentes: fim de inscrição igual à abertura
 * é uma jam que nunca recebeu jogo, e fim de votação igual ao fim das
 * inscrições é uma votação de duração zero. Os dois casos viram 400 com a
 * mensagem do campo, e não uma jam que "abriu" sem funcionar.
 *
 * @param {object} windows `{ submissions_open_at, submissions_close_at, voting_close_at }`
 * @returns {{submissions_open_at: string, submissions_close_at: string, voting_close_at: string}}
 */
export function validateJamWindows(windows = {}) {
  const parsed = {};

  for (const field of WINDOW_FIELDS) {
    const time = toTime(windows[field]);

    if (Number.isNaN(time)) {
      throw new ValidationError({
        message: `Informe uma data válida para ${WINDOW_LABELS[field]}.`,
        action: "Use data e hora, por exemplo 2026-03-01T20:00.",
      });
    }

    parsed[field] = new Date(time).toISOString();
  }

  if (toTime(parsed.submissions_close_at) <= toTime(parsed.submissions_open_at)) {
    throw new ValidationError({
      message: "O fim das inscrições precisa ser depois da abertura.",
      action: "Ajuste os prazos para que exista tempo hábil de inscrição.",
    });
  }

  if (toTime(parsed.voting_close_at) <= toTime(parsed.submissions_close_at)) {
    throw new ValidationError({
      message: "O fim da votação precisa ser depois do fim das inscrições.",
      action: "Deixe um intervalo entre o fecho das inscrições e o fecho da votação.",
    });
  }

  return parsed;
}

/**
 * Ordena as entradas e atribui posição, com empate dividindo o lugar.
 *
 * Critério: mais votos primeiro; empate desempata por quem inscreveu antes
 * (a jam premia quem entregou cedo, e o critério é público), e o nome fecha o
 * caso para a ordem não depender da ordem que o banco devolveu. Empate de votos
 * divide a posição — dois jogos com 3 votos são ambos 2º, e o seguinte é 4º.
 *
 * @param {Array<{vote_count?: number, submitted_at?: string, game_name?: string}>} entries
 * @returns {Array<object>} novas linhas, com `position` (1-based)
 */
export function rankEntries(entries = []) {
  const sorted = [...entries].sort(compareEntries);

  let position = 0;
  let previousVotes = null;

  return sorted.map((entry, index) => {
    const votes = Number(entry.vote_count) || 0;

    if (votes !== previousVotes) {
      position = index + 1;
      previousVotes = votes;
    }

    return { ...entry, position };
  });
}

function compareEntries(a, b) {
  const votes = (Number(b.vote_count) || 0) - (Number(a.vote_count) || 0);
  if (votes !== 0) return votes;

  const submitted = toTime(a.submitted_at) - toTime(b.submitted_at);
  if (!Number.isNaN(submitted) && submitted !== 0) return submitted;

  return String(a.game_name ?? "").localeCompare(String(b.game_name ?? ""), "pt-BR");
}

/* =========================================================
 * Anúncio do resultado no feed
 * ========================================================= */

/** Medalha das três primeiras posições. Empate na posição dá a mesma medalha. */
export const JAM_RESULTS_MEDALS = Object.freeze({ 1: "🥇", 2: "🥈", 3: "🥉" });

/** Quantas posições o post anuncia; do quarto em diante fica difícil de ler. */
export const JAM_RESULTS_POST_POSITIONS = 3;

/**
 * Texto do post que anuncia o resultado da jam.
 *
 * Fica aqui, e não no model, porque é formatação: o model decide *se* publica
 * (fase, permissão, repetição) e este arquivo decide *o que* o post diz. Sem
 * banco e sem relógio, o teste fixa o texto em vez de fixar um pedaço dele.
 *
 * Regras do texto, todas para o post não mentir:
 *
 *  - o título é o do **evento**, que é o nome público da jam;
 *  - as posições vêm de `rankEntries`, então empate sai como empate (dois 2º)
 *    e a medalha acompanha a posição, não a ordem da linha;
 *  - só as três primeiras posições entram na lista — o resto é o link do
 *    ranking, porque um post com quarenta linhas deixa de ser lido;
 *  - o rodapé conta inscritos e votos **do conjunto inteiro**, não só dos
 *    primeiros: é o tamanho da jam que dá sentido ao resultado.
 *
 * É texto puro: o card do feed não interpreta Markdown, então nada de negrito
 * que apareceria como asterisco na tela.
 *
 * @param {object} params
 * @param {object} params.jam linha de `game_jams` (usa `event_title`, `theme`, `slug`)
 * @param {Array<object>} params.entries entradas com `vote_count`
 * @returns {string} conteúdo do post, com quebras de linha
 */
export function buildResultsPost({ jam, entries = [] } = {}) {
  const ranked = rankEntries(entries);

  if (ranked.length === 0) {
    throw new ValidationError({
      message: "Esta jam não tem jogos inscritos, então não há resultado para anunciar.",
      action: "Uma jam sem inscrição não tem ranking: o post só teria título.",
    });
  }

  const winners = ranked.filter((entry) => Number(entry.position) <= JAM_RESULTS_POST_POSITIONS);
  const totalVotes = ranked.reduce((sum, entry) => sum + (Number(entry.vote_count) || 0), 0);
  const eventTitle = jam?.event_title ?? "Game jam";
  const theme = jam?.theme ?? "livre";

  const lines = [`Resultado da game jam "${eventTitle}" — tema: ${theme}.`, ""];

  for (const entry of winners) {
    const medal = JAM_RESULTS_MEDALS[entry.position];
    const prefix = medal ? `${medal} ${entry.position}º` : `${entry.position}º`;
    lines.push(`${prefix} — ${entry.game_name} (${countLabel(entry.vote_count, "voto", "votos")})`);
  }

  lines.push("");
  lines.push(`${countLabel(ranked.length, "jogo inscrito", "jogos inscritos")} · ${countLabel(totalVotes, "voto registrado", "votos registrados")}.`);

  if (jam?.slug) lines.push(`Ranking completo em /game-jams/${jam.slug}`);

  return lines.join("\n");
}

/** `1 voto` / `7 votos` — singular junto do número, do jeito que se lê. */
function countLabel(count, singular, plural) {
  const value = Number(count) || 0;
  return `${value} ${value === 1 ? singular : plural}`;
}
