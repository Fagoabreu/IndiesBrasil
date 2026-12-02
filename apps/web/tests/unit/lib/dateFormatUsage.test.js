const fs = require("node:fs");
const path = require("node:path");

/**
 * A regra de fuso, verificada **na fonte** — e não só nos helpers.
 *
 * `tests/unit/lib/dateFormat.test.js` prova que `formatDateBR` acerta; não prova
 * que alguma tela deixou de chamar `toLocaleDateString` por conta própria. Foi
 * exactamente assim que o defeito voltou três vezes: cada arquivo novo copiava o
 * `Intl` do vizinho e esquecia o `timeZone`. O SSR roda em UTC (contentor sem
 * `TZ`) e o navegador em BRT, então o mesmo instante saía como dois textos e o
 * React abortava a hidratação (`#418` na build de produção): com hora sempre,
 * sem hora entre as 21h e a meia-noite de Brasília.
 *
 * Este teste varre `pages/`, `components/`, `lib/` e `utils/` e falha se algum
 * deles formatar data/hora sem `timeZone`. Duas exclusões, ambas estruturais e
 * não uma lista de perdões:
 *
 * - `total.toLocaleString("pt-BR")` (contadores) não tem nenhuma opção de data e
 *   não é afectado por fuso — dentro de `toLocaleString` o detector só olha
 *   chamadas com campos de calendário (`year`, `month`, `hour`, `dateStyle`, …);
 * - quem precisa de outro fuso passa-o de propósito (`formatDateBR(valor, {
 *   timeZone: "UTC" })` para a data de lançamento do press-kit, que é gravada
 *   como dia civil).
 *
 * A alternativa seria uma regra de ESLint, mas `no-restricted-syntax` não
 * distingue "opções de data" de "opções de número" sem casar a árvore; aqui a
 * leitura do texto da chamada faz isso em três linhas, e o teste corre no mesmo
 * sítio que os outros (o CI não ganha ferramenta nova).
 */

const SRC_ROOT = process.cwd();
const DIRS = ["pages", "components", "lib", "utils"];

/**
 * APIs nativas que formatam no fuso do **processo**, se ninguém disser outro.
 *
 * O grupo de captura separa as que são de data por definição
 * (`toLocaleDateString`, `toLocaleTimeString`, `Intl.DateTimeFormat`) da
 * `toLocaleString`, que também formata **números** — só essa precisa do filtro
 * de opções abaixo.
 */
const NATIVE_DATE_API = /\b(toLocaleDateString|toLocaleString|toLocaleTimeString)\s*\(|new Intl\.DateTimeFormat\s*\(/g;

/**
 * Opções que só existem em formatação de data. A presença de qualquer uma marca
 * a chamada como "data"; a ausência de todas deixa `toLocaleString` como o que
 * ela é nos contadores: separador de milhar.
 */
const DATE_OPTION = /\b(?:dateStyle|timeStyle|weekday|year|month|day|hour|minute|second|hourCycle|timeZoneName)\s*:/;

/** Fuso explícito — o que a regra exige. */
const EXPLICIT_ZONE = /\btimeZone\s*:/;

/**
 * Texto da chamada a partir de `start`, até ao parêntese que a fecha.
 *
 * Fatiar "as próximas N linhas" daria falsos negativos quando a chamada é longa
 * e falsos positivos quando o objecto de opções do vizinho aparece na janela.
 */
function callText(text, start) {
  const open = text.indexOf("(", start);
  if (open === -1) return text.slice(start, start + 400);

  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return text.slice(start);
}

/** `1` → linha 2, para a mensagem de erro apontar onde olhar. */
function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

/**
 * Remove comentários **mantendo as linhas** (a mensagem cita números de linha, e
 * os próprios módulos explicam a regra citando `toLocaleDateString` em
 * comentário — sem isto a guarda acusava a sua própria documentação).
 */
function stripComments(source) {
  const blank = (text) => text.replace(/[^\n]/g, "");

  return source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:])\/\/[^\n]*/g, (match, prefix) => prefix + blank(match.slice(prefix.length)));
}

/**
 * Ocorrências problemáticas num texto. `file` só entra na mensagem.
 *
 * @returns {string[]} uma linha por ocorrência, pronta para o relatório
 */
function findUnzoned(text, file = "") {
  const found = [];

  for (const match of text.matchAll(NATIVE_DATE_API)) {
    const call = callText(text, match.index);

    // `toLocaleString` é a única ambígua: `total.toLocaleString("pt-BR")` nos
    // contadores de jogos/membros não tem fuso. As restantes três são de data
    // mesmo sem opções (`toLocaleDateString("pt-BR")` já é "29/11/2026").
    if (match[1] === "toLocaleString" && !DATE_OPTION.test(call)) continue;
    if (EXPLICIT_ZONE.test(call)) continue; // fuso dito de propósito

    const where = file ? `${file}:${lineOf(text, match.index)}` : `linha ${lineOf(text, match.index)}`;
    const snippet = call.replace(/\s+/g, " ").slice(0, 120);
    found.push(`${where} → ${snippet}`);
  }

  return found;
}

/** Todos os `.js`/`.jsx` de uma árvore, ignorando o que não é fonte. */
function sourceFiles(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      sourceFiles(full, files);
    } else if (/\.jsx?$/.test(entry.name)) {
      files.push(full);
    }
  }

  return files;
}

const files = DIRS.flatMap((dir) => sourceFiles(path.join(SRC_ROOT, dir)));

const offenders = files.flatMap((file) => {
  const relative = path.relative(SRC_ROOT, file).split(path.sep).join("/");
  return findUnzoned(stripComments(fs.readFileSync(file, "utf8")), relative);
});

describe("formatação de data em apps/web", () => {
  test("a varredura alcança a árvore de código (guarda não vazia)", () => {
    // Se um dia os directórios mudarem de nome, o teste abaixo passaria a passar
    // por não ler nada — que é a pior forma de uma guarda falhar.
    for (const dir of DIRS) expect(fs.existsSync(path.join(SRC_ROOT, dir))).toBe(true);
    expect(files.length).toBeGreaterThan(350);
  });

  test("nenhuma tela formata data/hora sem `timeZone`", () => {
    // Correção: importar de `lib/dateFormat.js` (`formatDateBR`,
    // `formatDateTimeBR`, `SHORT_DATE_TIME`) ou passar `timeZone` à mão.
    expect(offenders).toEqual([]);
  });

  describe("o detector", () => {
    // Um detector que nunca acusa é indistinguível de uma lista vazia.
    test("acusa data sem fuso", () => {
      expect(findUnzoned('new Date().toLocaleDateString("pt-BR")')).toHaveLength(1);
      expect(findUnzoned('valor.toLocaleString("pt-BR", { dateStyle: "short" })')).toHaveLength(1);
      expect(findUnzoned('new Intl.DateTimeFormat("pt-BR", { day: "2-digit" })')).toHaveLength(1);
    });

    test("não acusa contagem de números", () => {
      expect(findUnzoned('total.toLocaleString("pt-BR")')).toHaveLength(0);
      expect(findUnzoned('preco.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })')).toHaveLength(0);
    });

    test("aceita o fuso explícito", () => {
      expect(findUnzoned('data.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })')).toHaveLength(0);
      expect(findUnzoned("formatDateBR(data)")).toHaveLength(0);
    });

    test("ignora comentários (os módulos citam a API ao explicar a regra)", () => {
      const comentado = stripComments('/* era toLocaleDateString("pt-BR") */\n// e toLocaleString("pt-BR", { hour: "2-digit" })');

      expect(findUnzoned(comentado)).toHaveLength(0);
      // ...e não come uma URL em string, que também tem `//`.
      expect(stripComments('const url = "https://indies.com.br";')).toContain("https://indies.com.br");
    });
  });
});
