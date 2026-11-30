import { readdirSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Ordem de `pgmigrations` — o mesmo problema que o `scripts/repair-migration-order.js`
 * conserta à mão, aqui como código reutilizável: `models/migrator.js` usa o
 * planejador para se auto-corrigir depois de aplicar migrations e o script usa
 * para reparar um banco que já ficou fora de ordem.
 *
 * ## Por que a ordem pode sair errada
 *
 * `node-pg-migrate` lê `pgmigrations` com `ORDER BY run_on, id` e compara,
 * índice a índice, com os arquivos ordenados pelo carimbo do nome (`checkOrder`).
 * O `run_on` de cada linha vem de `INSERT ... NOW()`, e `NOW()` no PostgreSQL é
 * o **início da transação**, não o instante da linha: basta um `INSERT` demorar
 * (stall de I/O, lock) para o `run_on` de uma migration ficar depois do de uma
 * seguinte. Piora porque algumas migrations antigas (`1770220591032_user-roles`,
 * `1782300000000_clean-slugs`, `1790700000000_normalize-usernames`,
 * `1793750400000_professions-as-data`) emitem `BEGIN;`/`COMMIT;` crus dentro do
 * `pgm.sql`, o que encerra a transação do runner e joga as seguintes em
 * autocommit — cada `INSERT` passa a valer o próprio horário.
 *
 * Com a ordem quebrada, **todo** `up` falha com
 * `Not run migration X is preceding already run migration Y` — mesmo com todas
 * as migrations aplicadas.
 */

/**
 * Plano de reparo — puro, para poder ser testado sem banco.
 *
 * A ideia é mover o **mínimo** de linhas: fica tudo que já está em ordem
 * crescente (a maior subsequência crescente — LIS) e só as linhas fora dela
 * recebem `run_on` novo, encaixadas no vão entre as vizinhas que ficaram.
 * Reordenar "empurrando todo mundo" (a partir do primeiro fora de ordem)
 * reescreveria dezenas de linhas e apagaria a data real de cada uma.
 *
 * @param {{ files: string[], rows: Array<{ id: number, name: string, epoch: number }> }} input
 *   `files` na ordem dos arquivos (carimbo do nome, crescente) e `rows` na ordem
 *   em que o `node-pg-migrate` as lê (`ORDER BY run_on, id`).
 * @returns {{
 *   ok: boolean,
 *   missing: string[],
 *   extra: string[],
 *   changes: Array<{ id: number, name: string, fromEpoch: number, toEpoch: number }>,
 * }}
 */
function planRepair({ files, rows }) {
  const applied = new Map(rows.map((row) => [row.name, row]));
  const fileSet = new Set(files);

  const missing = files.filter((name) => !applied.has(name));
  const extra = rows.filter((row) => !fileSet.has(row.name)).map((row) => row.name);

  if (missing.length > 0 || extra.length > 0) {
    return { ok: false, missing, extra, changes: [] };
  }

  // Sequência na ordem dos arquivos: o que já é crescente fica como está.
  const sequence = files.map((name) => ({ name, row: applied.get(name), epoch: Number(applied.get(name).epoch) }));
  const keep = longestIncreasingIndexes(sequence.map((item) => item.epoch));
  const keepSet = new Set(keep);

  const changes = [];

  let index = 0;
  while (index < sequence.length) {
    if (keepSet.has(index)) {
      index += 1;
      continue;
    }

    // Bloco contíguo de linhas fora de ordem, entre duas linhas que ficaram.
    const start = index;
    while (index < sequence.length && !keepSet.has(index)) index += 1;
    const block = sequence.slice(start, index);

    const lower = start > 0 ? sequence[start - 1].epoch : null;
    const upper = index < sequence.length ? sequence[index].epoch : null;

    block.forEach((item, position) => {
      const toEpoch = slotBetween({ lower, upper, position, count: block.length });
      changes.push({ id: item.row.id, name: item.name, fromEpoch: item.epoch, toEpoch });
    });
  }

  return { ok: true, missing, extra, changes };
}

/** Índices da maior subsequência estritamente crescente (O(n²), n = migrations). */
function longestIncreasingIndexes(values) {
  const length = values.map(() => 1);
  const previous = values.map(() => -1);

  for (let i = 0; i < values.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (values[j] < values[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
  }

  let best = 0;
  for (let i = 1; i < values.length; i += 1) {
    if (length[i] > length[best]) best = i;
  }

  const indexes = [];
  for (let cursor = best; cursor >= 0; cursor = previous[cursor]) indexes.unshift(cursor);
  return indexes;
}

/**
 * Encaixa a `position`-ésima linha de um bloco entre `lower` e `upper`.
 *
 * Com espaço confortável, cada linha anda 1 ms a partir da anterior. Com vão
 * apertado (várias linhas no mesmo intervalo), distribui proporcionalmente —
 * nunca encosta nas vizinhas, que é o que o `checkOrder` exige.
 */
function slotBetween({ lower, upper, position, count }) {
  /** Milissegundo de folga entre duas linhas reordenadas (timestamptz tem µs). */
  const STEP_SECONDS = 0.001;

  if (lower === null && upper === null) return position * STEP_SECONDS;
  if (lower === null) return upper - STEP_SECONDS * (count - position);
  if (upper === null) return lower + STEP_SECONDS * (position + 1);

  const available = upper - lower;
  if (available > STEP_SECONDS * (count + 1)) {
    return lower + STEP_SECONDS * (position + 1);
  }

  return lower + (available * (position + 1)) / (count + 1);
}

/** Carimbo do começo do nome (`1779580800003_nome.js` → 1779580800003). */
function timestampOf(fileName) {
  const match = /^(\d+)[-_]/.exec(fileName);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}

/**
 * Nomes das migrations (sem `.js`), na mesma ordem em que o `node-pg-migrate`
 * as carrega: carimbo do nome e, no empate, o nome completo.
 *
 * A ordem tem de bater com `pgmigrations.name`, que guarda o nome **sem** a
 * extensão.
 */
function migrationFileNames(dir = resolve("..", "..", "infra", "migrations")) {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => name.slice(0, -".js".length))
    .sort((a, b) => timestampOf(a) - timestampOf(b) || a.localeCompare(b));
}

export { migrationFileNames, planRepair, slotBetween, timestampOf };
