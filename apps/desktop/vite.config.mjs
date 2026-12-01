import { defineConfig } from "vite";

/**
 * Web local que o preview no navegador consulta.
 *
 * O aplicativo de verdade **não** passa por aqui: `list_catalog` faz a chamada no
 * Rust, direto para `desktop_auth::origin()`. Este proxy existe só para
 * `npm run dev` (abrir a interface no navegador, sem Tauri), e apontava para
 * produção — o que misturava dado de produção com uma tela em desenvolvimento e
 * transformou um 404 de rota não publicada em "o aplicativo foi para produção".
 *
 * Local e explícito: se a web local estiver desligada, o preview mostra o erro em
 * vez de buscar dado de outro lugar sem ninguém perceber.
 */
const LOCAL_APP = "http://127.0.0.1:3000";

const catalogProxy = {
  "^/api/v1/(games|studios)(\\?|$)": {
    target: LOCAL_APP,
    changeOrigin: true,
    configure(proxy) {
      // O preview no navegador não tem sessão: nada de cookie ou token indo
      // junto para quem responde a consulta.
      proxy.on("proxyReq", (request) => {
        request.removeHeader("cookie");
        request.removeHeader("authorization");
      });
    },
  },
};

export default defineConfig({
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port: 1420, strictPort: true, proxy: catalogProxy },
  preview: { host: "127.0.0.1", proxy: catalogProxy },
});
