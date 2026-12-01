/**
 * Abre a janela do aplicativo desktop apontando para a aplicação web **local**.
 *
 * ## O problema que isto resolve
 *
 * `desktop_auth::origin()` só troca produção por `http://127.0.0.1:3000` em
 * build de desenvolvimento **e** com `JOGOS_SOCIAL_DESKTOP_LOCAL=1`. Rodar
 * `npm run desktop:dev` sem a variável abre o navegador em
 * `https://jogos.social.br/desktop/autorizar` — que hoje responde 404, porque a
 * rota existe no código mas ainda não foi publicada. Daí a impressão de que o
 * aplicativo "foi para produção sozinho".
 *
 * O binário de `npm run desktop:build` (release) continua preso à produção de
 * propósito: uma variável de ambiente pode ser definida por atalho ou script, e
 * ela não deve ser capaz de desviar o token de acesso para outro servidor. Ou
 * seja: **empacotamento** se valida com `desktop:build`, **login** se valida
 * aqui.
 *
 * ## Uso
 *
 * 1. `npm run dev` na raiz — sobe a web local em `http://127.0.0.1:3000`.
 * 2. `npm run desktop:dev:local` — este script. Sobe o Vite em
 *    `http://127.0.0.1:1420` e a janela do Tauri em modo desenvolvimento.
 * 3. Clique em "Entrar": o navegador abre `http://127.0.0.1:3000/desktop/autorizar`,
 *    e o retorno cai em `http://127.0.0.1:<porta>/callback`, onde o próprio
 *    aplicativo escuta.
 *
 * A variável é passada apenas no `env` do processo filho: não fica no shell (não
 * vaza para `npm test`) e não altera nenhum arquivo do projeto.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
// No Windows o `npm` é um `.cmd` e o Node só o executa através de um shell.
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

/**
 * Devolve o ambiente do filho com `cargo` alcançável.
 *
 * Alguns terminais do Windows — inclusive o que o VS Code abre para tarefas —
 * não herdam o PATH onde o rustup instala o cargo, e o `tauri dev` morre com
 * "failed to run `cargo metadata` ... program not found", que não diz nada sobre
 * a causa. Aqui a pasta padrão do rustup entra no PATH **do processo filho**
 * apenas quando o cargo não aparece; nada muda no sistema nem no shell de quem
 * chamou.
 */
function envWithCargo(env) {
  if (process.platform !== "win32") return env;
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  const entries = (env[pathKey] ?? "").split(path.delimiter).filter(Boolean);
  const rustupBin = path.join(os.homedir(), ".cargo", "bin");
  const cargo = path.join(rustupBin, "cargo.exe");
  if (entries.some((entry) => fs.existsSync(path.join(entry, "cargo.exe"))) || !fs.existsSync(cargo)) {
    return env;
  }
  console.log(`cargo não está no PATH; usando ${rustupBin} nesta sessão.`);
  return { ...env, [pathKey]: [rustupBin, ...entries].join(path.delimiter) };
}

function main() {
  console.log("Desktop apontando para http://127.0.0.1:3000 (web local).");
  console.log("Se o catálogo ou o login falharem, confirme que `npm run dev` está rodando.\n");

  const child = spawn(NPM, ["run", "tauri", "-w", "@jogos-social/desktop", "--", "dev"], {
    cwd: ROOT,
    // `stdio: inherit` mantém a janela do Tauri, o Vite e o cargo no mesmo
    // console: assim o Ctrl+C chega a todos eles e a porta 1420 não fica presa
    // (o Vite usa `strictPort`).
    stdio: "inherit",
    shell: process.platform === "win32",
    env: envWithCargo({ ...process.env, JOGOS_SOCIAL_DESKTOP_LOCAL: "1" }),
  });

  child.on("error", (error) => {
    console.error("Não foi possível iniciar o Tauri:", error.message);
    process.exitCode = 1;
  });

  child.on("exit", (code, signal) => {
    // Sem código de saída, o `npm run` reportaria sucesso mesmo quando o Tauri
    // morre por sinal (ex.: pânico no cargo, janela fechada à força).
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}

if (require.main === module) {
  main();
}
