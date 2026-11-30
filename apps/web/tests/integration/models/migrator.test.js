import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import database from "infra/database.js";
import migrator from "models/migrator.js";
import orchestrator from "tests/orchestrator";

beforeAll(async () => {
  await orchestrator.clearDatabase();
});

/**
 * A falha que estes testes prendem: `pgmigrations` é lida por `run_on, id` e
 * comparada **índice a índice** com os arquivos (`checkOrder` do
 * `node-pg-migrate`). Duas execuções concorrentes intercalam os `INSERT` e o
 * `run_on` deixa de seguir a ordem dos arquivos; a partir daí todo `up` falha
 * com `Not run migration X is preceding already run migration Y`, mesmo com
 * todas as migrations aplicadas. A correção é manual
 * (`scripts/repair-migration-order.js`) — por isso a origem tem de ser fechada.
 */
describe("models/migrator.js", () => {
  test("Execuções concorrentes entram na fila e não intercalam `pgmigrations`", async () => {
    const results = await Promise.all([migrator.runPendingMigrations(), migrator.runPendingMigrations()]);

    // Antes da trava, a segunda execução morria aqui com "Another migration is
    // already running" (500 no `POST /api/v1/migrations`).
    const appliedNames = results.flat().map((migration) => migration.name);
    expect(new Set(appliedNames).size).toBe(appliedNames.length);
    expect(appliedNames.length).toBeGreaterThan(0);

    // A ordem gravada tem de ser exatamente a ordem dos arquivos.
    const { rows } = await database.query({
      text: "SELECT name FROM pgmigrations ORDER BY run_on, id",
    });
    expect(rows.map((row) => row.name)).toEqual(migrationFileNames());
  }, 120000);

  test("Depois da fila, não sobra migration pendente", async () => {
    await expect(migrator.runPendingMigrations()).resolves.toEqual([]);
    await expect(migrator.listPendingMigrations()).resolves.toEqual([]);
  }, 120000);
});

/** Mesma ordenação de `getMigrationFilePaths`: carimbo do nome, depois nome. */
function migrationFileNames() {
  return readdirSync(resolve(process.cwd(), "..", "..", "infra", "migrations"))
    .filter((fileName) => fileName.endsWith(".js"))
    .map((fileName) => fileName.slice(0, -".js".length))
    .sort((a, b) => timestampOf(a) - timestampOf(b) || a.localeCompare(b));
}

function timestampOf(fileName) {
  const match = /^(\d+)[-_]/.exec(fileName);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
}
