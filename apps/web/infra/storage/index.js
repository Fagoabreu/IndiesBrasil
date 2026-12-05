import local from "./local";
import r2 from "./r2";

/**
 * Escolha do storage do jogo: **R2 quando configurado, disco local quando não**.
 *
 * A decisão de produto está tomada (Cloudflare R2, por não cobrar egress). O
 * que este módulo resolve é a outra ponta: com quatro variáveis `R2_*`
 * preenchidas, binário vai para o bucket; sem elas, cai no driver local, que
 * atende `npm run dev` e a suíte de integração.
 *
 * **Não existe uma variável `STORAGE_DRIVER` para virar à mão.** Duas fontes
 * de verdade (flag + credencial) permitiriam o estado em que a flag diz "r2" e
 * as credenciais não existem — e o sintoma seria um 500 na hora de publicar,
 * não na hora de configurar. Aqui a credencial completa **é** a escolha.
 */

const R2_VARIABLES = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"];

/** Nome do driver que seria usado com este ambiente (`r2` ou `local`). */
export function storageDriverName(environment = process.env) {
  return R2_VARIABLES.every((name) => Boolean(environment[name])) ? "r2" : "local";
}

const driver = storageDriverName() === "r2" ? r2 : local;

/** O driver ativo é o local? A rota de storage só serve quando é. */
export function isLocalStorage() {
  return driver.name === "local";
}

export default driver;
