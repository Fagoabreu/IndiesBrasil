/**
 * Data e hora de exibição — sempre no horário de Brasília.
 *
 * O SSR roda em **UTC** (o contentor do Docker não define `TZ`) e o navegador de
 * quem acede roda no fuso local. Formatar um instante sem `timeZone` explícito
 * produz dois textos para a mesma data, e o React descarta a árvore hidratada e
 * loga o erro de hidratação (`#418` na build de produção — "Hydration failed
 * because the server rendered HTML didn't match the client"):
 *
 * - com hora (`toLocaleString`), difere **sempre**: 23:30 no servidor, 20:30 no
 *   navegador em BRT;
 * - sem hora, diverge entre as 21h e a meia-noite de Brasília, quando o dia UTC
 *   já virou e o de Brasília não — a página abria com a data de amanhã e o
 *   primeiro render do cliente trocava tudo.
 *
 * A regra está em `CLAUDE.md` ("Data e horário dos eventos"). O fuso dos
 * **eventos** continua em `lib/eventFormat.js` (`EVENT_TIME_ZONE`), porque
 * eventos têm regras próprias de dia inteiro e de conversão de horário de
 * parede; o das **reuniões**, em `lib/meetingFormat.js`. Este módulo é o fuso de
 * exibição do resto do site (jogos, quadrinhos, notícias, análises, cursos,
 * loja), para que nenhuma tela precise importar o fuso de outro domínio.
 */
export const SITE_TIME_ZONE = "America/Sao_Paulo";

/**
 * "29/11/2026, 20:30" — o carimbo curto de listas e conversas (sem segundos).
 *
 * É constante porque três telas pedem exactamente este formato (contas inactivas
 * da aba de administração, lista de utilizadores e conversa do painel de
 * moderação). Repetir o objecto em cada uma é como o `timeZone` se perdeu de
 * origem: quem copia o bloco copia o esquecimento.
 */
export const SHORT_DATE_TIME = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

/** Valor → `Date`, ou `null` quando não representa um instante válido. */
function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value === null || value === undefined || value === "") return null;

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * "29/11/2026" — o mesmo texto de `toLocaleDateString("pt-BR")`, em Brasília.
 *
 * `options` aceita os campos de `Intl.DateTimeFormat` (`month: "long"`,
 * `hour`/`minute`, …) e pode trocar o `timeZone` quando o conteúdo pede outra
 * coisa (o press-kit de produto, por exemplo, mostra a data de lançamento em
 * UTC, que é como ela foi gravada).
 *
 * Valor ausente ou inválido devolve string vazia: listagens recebem
 * `published_at` nulo em conteúdo antigo, e "Invalid Date" na tela é pior do que
 * o espaço em branco.
 */
export function formatDateBR(value, options = {}) {
  const date = toDate(value);
  if (!date) return "";

  return date.toLocaleDateString("pt-BR", { timeZone: SITE_TIME_ZONE, ...options });
}

/** "29/11/2026, 20:30:00" — o mesmo texto de `toLocaleString("pt-BR")`, em Brasília. */
export function formatDateTimeBR(value, options = {}) {
  const date = toDate(value);
  if (!date) return "";

  return date.toLocaleString("pt-BR", { timeZone: SITE_TIME_ZONE, ...options });
}

/**
 * Campos civis de um instante no fuso do site, para ler **números**.
 *
 * Um formatador só (construir `Intl.DateTimeFormat` é caro e a função é chamada
 * no render do servidor de cada pedido).
 */
const SITE_CIVIL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: SITE_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

/**
 * "Que dia é hoje" — `{ year, month, day }` no fuso do site.
 *
 * `month` é **1-indexado** (janeiro = 1), como `eventCivilDate` e como o
 * calendário civil; quem indexa `EVENT_MONTHS` (0-indexado, como `getMonth`)
 * subtrai 1 no lugar onde o índice é usado.
 *
 * Existe porque "hoje" **não pode** ser respondido durante o render quando vira
 * **estado inicial**: o SSR roda em UTC e o navegador em BRT, então nas últimas
 * três horas do último dia do mês o contentor já está no mês seguinte. Ali a
 * divergência não é de texto que o React remenda — a agenda abria com o
 * cabeçalho de dezembro no HTML e novembro no primeiro render do cliente, e o
 * erro de hidratação (`#418`) vinha junto com o mês errado. A resposta certa é
 * calcular no servidor (`getServerSideProps`) e passar por prop: os dois lados
 * partem do mesmo valor. `suppressHydrationWarning` não serve neste caso, porque
 * o estado do cliente é a verdade e ele continuaria discordando do HTML.
 *
 * Ao contrário dos formatadores acima, devolve `null` para valor inválido em vez
 * de string vazia: quem chama precisa de números, e `{ year: undefined }`
 * seguiria adiante sem avisar.
 *
 * @returns {{ year: number, month: number, day: number } | null}
 */
export function siteCivilDate(value = new Date()) {
  const date = toDate(value);
  if (!date) return null;

  const parts = {};
  for (const part of SITE_CIVIL_FORMATTER.formatToParts(date)) parts[part.type] = part.value;

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
  };
}
