import { runner as migrationRunner } from "node-pg-migrate";
import { resolve } from "node:path";
import database from "infra/database";
import { migrationFileNames, planRepair } from "lib/migration-order";

const defaultMigrationOptions = {
  dryRun: true,
  dir: resolve("..", "..", "infra", "migrations"),
  direction: "up",
  log: () => {},
  migrationsTable: "pgmigrations",
};

/**
 * Id da trava que serializa as execuções de migration. É um id **próprio**:
 * o `node-pg-migrate` já pega `pg_try_advisory_lock(7241865325823964)` por
 * dentro, e reaproveitar o id dele faria a nossa trava falhar em vez de
 * esperar.
 *
 * Por que a trava existe: duas execuções simultâneas — `POST /api/v1/migrations`
 * enquanto uma suíte de teste roda, um `npm run dev` aberto em outra janela, um
 * teste que estourou o timeout e deixou a execução anterior viva — aplicam as
 * mesmas migrations em paralelo. Cada linha de `pgmigrations` entra com o `id`
 * da sequence e `run_on = NOW()`; intercaladas, o `run_on` deixa de respeitar a
 * ordem dos arquivos e o `checkOrder` passa a recusar **toda** execução
 * seguinte (`Not run migration X is preceding already run migration Y`), mesmo
 * com o banco completo. O reparo automático cobre o caso de uma única execução
 * atrasar, mas intercalar duas é sujeira que não tem por que acontecer.
 *
 * `pg_advisory_lock` (espera) e não `pg_try_advisory_lock` (falha): quem chega
 * depois entra na fila e roda quando a execução anterior termina, em vez de
 * devolver 500 ao usuário. Como a trava é de sessão, ela morre junto com a
 * conexão — processo morto não deixa trava pendurada.
 */
const MIGRATION_LOCK_ID = 872834001;

/**
 * Executa `callback` com um cliente dedicado que detém a trava de migration.
 *
 * O cliente é o mesmo que o `node-pg-migrate` usa na execução: a trava vive na
 * sessão, não na transação, então precisa ser a mesma conexão do começo ao fim.
 */
async function withMigrationLock(callback) {
  const dbClient = await database.getNewClient();

  try {
    // `lock_timeout` vale só para a aquisição: sem ele, uma execução travada
    // (migration em loop, processo suspenso) deixaria todo mundo esperando para
    // sempre; com ele, o erro aparece em 2 minutos dizendo exatamente isso.
    await dbClient.query("SET lock_timeout = '120s'");
    await dbClient.query({
      text: "SELECT pg_advisory_lock($1)",
      values: [MIGRATION_LOCK_ID],
    });
    await dbClient.query("RESET lock_timeout");

    return await callback(dbClient);
  } finally {
    await dbClient.query({ text: "SELECT pg_advisory_unlock($1)", values: [MIGRATION_LOCK_ID] }).catch(() => {});
    await dbClient.end();
  }
}

async function listPendingMigrations() {
  return withMigrationLock((dbClient) =>
    migrationRunner({
      ...defaultMigrationOptions,
      dbClient,
    }),
  );
}

/**
 * Devolve `pgmigrations` à ordem dos arquivos quando o `run_on` saiu de
 * sequência — o mesmo reparo do `npm run migrations:repair-order`, só que
 * automático, logo depois de aplicar migrations (de `lib/migration-order.js`
 * vem a explicação de como isso acontece).
 *
 * Por que automático: com a ordem quebrada, **toda** execução seguinte falha em
 * `checkOrder` (`Not run migration X is preceding already run migration Y`) até
 * alguém reparar à mão. Não é hipótese: aconteceu neste repositório com o banco
 * criado pela app — algumas migrations antigas (`1770220591032_user-roles` e
 * outras) emitem `BEGIN;`/`COMMIT;` crus e encerram a transação do runner, então
 * o `NOW()` de cada linha deixa de seguir a ordem dos arquivos e um `INSERT`
 * lento (~20 s de stall de I/O já observados) inverte o vizinho.
 *
 * Só o `run_on` muda, no mínimo de linhas possível, em transação — nada de
 * schema, nada de dado de aplicação. Quando `planRepair` recusa (arquivo sem
 * linha, linha sem arquivo) não mexe em nada: aí o problema é outro e o script
 * manual explica o que fazer.
 */
async function repairMigrationOrderIfNeeded(dbClient) {
  const { rows } = await dbClient.query({
    text: `SELECT id, name, EXTRACT(EPOCH FROM run_on) AS epoch FROM pgmigrations ORDER BY run_on, id`,
  });

  const plan = planRepair({
    files: migrationFileNames(),
    rows: rows.map((row) => ({ id: row.id, name: row.name, epoch: Number(row.epoch) })),
  });

  if (!plan.ok || plan.changes.length === 0) return;

  await dbClient.query("BEGIN");
  try {
    for (const change of plan.changes) {
      await dbClient.query({
        text: `UPDATE pgmigrations SET run_on = to_timestamp($1) WHERE id = $2`,
        values: [change.toEpoch, change.id],
      });
    }
    await dbClient.query("COMMIT");
  } catch (error) {
    await dbClient.query("ROLLBACK").catch(() => {});
    throw error;
  }

  // Visível de propósito: ordem fora de sequência é sintoma, não rotina. O
  // ajuste evita o banco travado, mas quem lê o log precisa saber que houve.
  console.warn(
    `[migrations] \`run_on\` fora de ordem corrigido em ${plan.changes.length} linha(s): ` + plan.changes.map((change) => change.name).join(", "),
  );
}

async function runPendingMigrations() {
  return withMigrationLock(async (dbClient) => {
    const migratedMigrations = await migrationRunner({
      ...defaultMigrationOptions,
      dbClient,
      dryRun: false,
    });

    await repairMigrationOrderIfNeeded(dbClient);

    return migratedMigrations;
  });
}

const migrator = {
  listPendingMigrations,
  runPendingMigrations,
  withMigrationLock,
};

export default migrator;
