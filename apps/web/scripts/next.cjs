const path = require("node:path");
const { loadEnvConfig, updateInitialEnv } = require("@next/env");

const next = require.resolve("next/dist/bin/next");
const dev = process.argv[2] === "dev";

// Os arquivos de ambiente continuam na raiz para os scripts de infraestrutura.
const { combinedEnv } = loadEnvConfig(path.resolve(__dirname, "../../.."), dev);
// O servidor de dev repassa o snapshot inicial ao processo filho.
updateInitialEnv(combinedEnv);
process.argv[1] = next;
require(next);
