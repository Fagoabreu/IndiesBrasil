import { defineConfig } from "vite";

const catalogProxy = {
  "^/api/v1/(games|studios)(\\?|$)": {
    target: "https://jogos.social.br",
    changeOrigin: true,
    configure(proxy) {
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
