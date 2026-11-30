/**
 * Conserta a ORDEM de `pgmigrations` quando ela deixa de ser a ordem dos
 * arquivos — sem tocar em schema nem em dado.
 *
 * ## O erro que isto resolve
 *
 * ```
 * Error: Not run migration 1779580800003_studio-invitation-notification-message
 *        is preceding already run migration 1779840000001_games-user-features
 * ```
 *
 * `node-pg-migrate` confere a ordem por **posição**: lê `pgmigrations`
 * ordenada por `run_on, id` e compara, índice por índice, com os arquivos
 * ordenados pelo carimbo do nome (`checkOrder`). Se as duas listas têm os
 * mesmos nomes mas em ordens diferentes, o erro aparece mesmo **sem faltar
 * migration nenhuma** — e `up` passa a falhar para sempre, porque a checagem
 * roda antes de qualquer coisa.
 *
 * O planejamento (qual linha anda para onde) vive em
 * `apps/web/lib/migration-order.js`, junto com a explicação de como o `run_on`
 * sai de ordem (é o mesmo código que `models/migrator.js` usa para se
 * auto-corrigir depois de aplicar migrations). Este script é o caminho manual,
 * para banco que já ficou fora de ordem.
 *
 * ## O que ele faz
 *
 * Percorre os arquivos em ordem e garante que o `run_on` de cada linha seja
 * **estritamente crescente**. Linha que já está no lugar não é tocada; a que
 * está fora recebe um `run_on` novo, no vão entre as vizinhas — o mínimo para
 * caber, preservando a data real das outras. Só o `run_on` muda: nada de
 * schema, nada de dado de aplicação.
 *
 * ## Por que não usar `--no-check-order`
 *
 * Porque isso desliga a checagem em vez de corrigir o estado. A próxima
 * migration de verdade continuaria entrando no fim, e a divergência entre
 * arquivo e banco ficaria invisível até alguém precisar de `down`.
 *
 * ## Segurança
 *
 * - `--dry-run` mostra o que mudaria, sem escrever. **Rode assim primeiro.**
 * - Recusa quando falta arquivo na tabela (aí o problema é outro: há migration
 *   pendente e o caminho é aplicar, não reordenar) ou quando sobra linha sem
 *   arquivo (migration excluída — precisa de decisão humana).
 * - Tudo em uma transação: ou todas as linhas são reordenadas, ou nenhuma.
 *
 * Uso:
 *   node scripts/repair-migration-order.js --dry-run
 *   node scripts/repair-migration-order.js
 *   node scripts/repair-migration-order.js --envPath=.env.production
 */
const path = require("path");
const { pathToFileURL } = require("node:url");

/** Raiz da app web, onde vivem `infra/database.js` e `lib/migration-order.js`. */
const WEB_APP_DIR = path.join(__dirname, "..", "apps", "web");

const MIGRATIONS_DIR = path.join(__dirname, "..", "infra", "migrations");

function formatEpoch(epoch) {
  return new Date(epoch * 1000).toISOString();
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const envArg = process.argv.find((arg) => arg.startsWith("--envPath="));
  const envPath = envArg ? envArg.slice("--envPath=".length) : ".env.development";

  require("dotenv").config({ path: envPath });

  // `import()` dinâmico porque os módulos são ESM e este script é CommonJS (o
  // package.json não declara `"type": "module"`). Usar o mesmo módulo do app
  // garante a mesma resolução de env e o mesmo SSL de produção. O caminho é
  // `apps/web/infra/database.js`: o `infra/` da raiz guarda schema, migrations e
  // compose, não código de app (importar `../infra/database.js` dava
  // `ERR_MODULE_NOT_FOUND` e o script nunca rodava). Vai como `file://` porque
  // `import()` de caminho absoluto do Windows (`C:\...`) é recusado com
  // `ERR_UNSUPPORTED_ESM_URL_SCHEME`.
  const { default: database } = await import(pathToFileURL(path.join(WEB_APP_DIR, "infra", "database.js")).href);
  const { migrationFileNames, planRepair } = await import(pathToFileURL(path.join(WEB_APP_DIR, "lib", "migration-order.js")).href);

  console.log(`Banco: ${process.env.POSTGRES_HOST}:${process.env.POSTGRES_PORT}/${process.env.POSTGRES_DB}`);
  console.log(dryRun ? "Modo --dry-run: nada será gravado.\n" : "Reordenando.\n");

  const files = migrationFileNames(MIGRATIONS_DIR);

  // Mesma ordenação de `getRunMigrations` (node-pg-migrate): `run_on, id`.
  // `epoch` vem do banco com microssegundos — comparar `Date` perderia a
  // diferença entre linhas gravadas no mesmo milissegundo.
  const result = await database.query({
    text: `SELECT id, name, EXTRACT(EPOCH FROM run_on) AS epoch FROM pgmigrations ORDER BY run_on, id`,
  });

  const rows = result.rows.map((row) => ({ id: row.id, name: row.name, epoch: Number(row.epoch) }));
  const plan = planRepair({ files, rows });

  if (!plan.ok) {
    if (plan.missing.length > 0) {
      console.error(`Há migration(ns) pendente(s) — ${plan.missing.length}:`);
      for (const name of plan.missing) console.error(`  - ${name}`);
      console.error("\nReordenar não resolve: é preciso aplicar. Rode `npm run migrations:up` depois de");
      console.error("entender por que elas não rodaram (o erro de ordem esconde a verdadeira causa).");
    }
    if (plan.extra.length > 0) {
      console.error(`Há linha(s) em pgmigrations sem arquivo correspondente — ${plan.extra.length}:`);
      for (const name of plan.extra) console.error(`  - ${name}`);
      console.error("\nMigration excluída do repositório precisa de decisão humana: o arquivo foi");
      console.error("apagado por engano, ou a linha é lixo de uma execução antiga?");
    }
    process.exitCode = 1;
    return;
  }

  if (plan.changes.length === 0) {
    console.log("Ordem já está correta — nada a fazer.");
    return;
  }

  console.log(`${plan.changes.length} linha(s) fora de ordem:`);
  for (const change of plan.changes) {
    console.log(`  #${change.id} ${change.name}`);
    console.log(`      antes:  ${formatEpoch(change.fromEpoch)}`);
    console.log(`      depois: ${formatEpoch(change.toEpoch)}`);
  }

  if (dryRun) {
    console.log("\n--dry-run: nada foi gravado. Rode sem a flag para aplicar.");
    return;
  }

  await database.transaction(async (client) => {
    for (const change of plan.changes) {
      await client.query({
        text: `UPDATE pgmigrations SET run_on = to_timestamp($1) WHERE id = $2`,
        values: [change.toEpoch, change.id],
      });
    }
  });

  console.log(`\n${plan.changes.length} linha(s) reordenada(s). Confira com: npm run migrations:up`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
