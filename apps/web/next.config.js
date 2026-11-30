const path = require("node:path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  experimental: {
    /**
     * Cache persistente do Turbopack em `dev` desligado (o padrão do Next 16 é
     * ligado). Ele guarda o grafo compilado em `.next/dev/cache/turbopack/*.sst`
     * e, neste repositório — monorepo grande, `apps/webconference` vendorizado,
     * `@primer/react` e `lit` transpilados — a pasta chegou a **11,9 GB em
     * 14.615 arquivos**, com SSTables de 255 MB cada. O efeito não era ganho de
     * velocidade: cada `next dev` gastava ~30 s em "filesystem cache database
     * compaction" e depois parava de responder (`/api/v1/status` estourava o
     * timeout), o que derrubava junto toda a suíte de testes, que depende do
     * servidor de pé (`orchestrator.waitForAllServices`).
     *
     * A causa da degradação é o encerramento à força: `npm test` roda
     * `next dev` sob o `concurrently -k`, que mata o processo no fim da suíte,
     * então o cache é escrito pela metade a cada execução e cresce sem ser
     * reclamado. Sem ele, `next dev` sobe em ~1 s e responde à primeira
     * requisição em ~9 s (medido nesta máquina); com ele, minutos — e às vezes
     * nunca.
     */
    turbopackFileSystemCacheForDev: false,
  },
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
  poweredByHeader: false,
  outputFileTracingExcludes: {
    "/*": ["../desktop/**/*", "../webconference/**/*", "./.env*", "../../.env*"],
  },
  /**
   * O sharp é usado pelas rotas de Open Graph (`pages/api/og/**`) para
   * rasterizar o card SVG em PNG. O file tracing do Next copia o binding nativo
   * (`sharp-<plataforma>.node`) mas **deixa para trás** as bibliotecas
   * compartilhadas dele (`libvips-*.dll` no Windows,
   * `@img/sharp-libvips-*` no Linux) — sem elas o `require("sharp")` falha no
   * build standalone, que é exatamente o que vai para produção.
   */
  outputFileTracingIncludes: {
    "/api/og/**": ["../../node_modules/sharp/**/*", "../../node_modules/@img/**/*"],
  },
  /**
   * Sem `i18n`: o site tem um idioma só (o conteúdo é escrito em português e o
   * `SeoHead` já declara `pt-BR` e `content-language`). A configuração existia
   * com quatro locales e `localeDetection: false`, o que mantinha três cópias
   * de cada página em português — `/en-US/jogos`, `/fr/jogos`, `/es/jogos` —
   * todas sem tradução e todas apontando para a mesma canonical. Isso divide o
   * rastreamento entre URLs duplicadas e não dá nada em troca. Uma verificação
   * no código confirmou que nada lê `router.locale` nem linka URL com prefixo,
   * então remover não quebra endereço nenhum em uso.
   */
  transpilePackages: ["@primer/react", "@primer/primitives"],
  compiler: {
    styledComponents: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "static-cdn.jtvnw.net",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "i.ytimg.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "**.cloudinary.com",
      },
    ],
  },

  async redirects() {
    return [
      {
        // "Como publicar" passou a viver sob `/sobre`. O endereço antigo chegou a
        // ser publicado no sitemap e circulou em links externos; 301 preserva o
        // que já aponta para lá em vez de devolver 404.
        source: "/como-publicar",
        destination: "/sobre/como-publicar",
        permanent: true,
      },
    ];
  },

  async rewrites() {
    return [
      {
        source: "/favicon.ico",
        destination: "/images/logo.png",
      },
    ];
  },

  async headers() {
    return [
      {
        /**
         * Core do ffmpeg.wasm, copiado para `public/ffmpeg/` por
         * `scripts/sync-ffmpeg-core.js`. São ~32 MB baixados na primeira
         * compressão; sem cache imutável, cada visita baixaria tudo de novo —
         * e a ferramenta existe justamente para quem está com dados limitados.
         *
         * `immutable` é seguro porque o nome do arquivo é fixo e o conteúdo só
         * muda junto com a dependência (`@ffmpeg/core`), que muda o `package.json`.
         */
        source: "/ffmpeg/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
        ],
      },
      {
        /**
         * `Disallow: /admin/` no `robots.txt` proíbe o RASTREIO, não a
         * indexação: se outra página linkar um endereço de admin (ou o próprio
         * Google decidir indexar a URL que viu em algum lugar), ela pode entrar
         * no índice mesmo assim. `X-Robots-Tag: noindex` é a instrução que
         * remove — e, ao contrário do `noindex` no HTML, funciona também nas
         * respostas de API, que não têm `<head>`.
         */
        source: "/admin/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};

module.exports = nextConfig;
