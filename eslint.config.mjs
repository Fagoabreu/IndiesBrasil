// eslint.config.mjs
import js from "@eslint/js";
import globals from "globals";
import nextVitals from "eslint-config-next/core-web-vitals";
import next from "eslint-config-next";
import jest from "eslint-plugin-jest";
import prettier from "eslint-config-prettier";
import primerReact from "eslint-plugin-primer-react";

// 👉 regra resolvida: criar constante nomeada
const config = [
  // Primer React Lint — versão recomendada pela documentação
  {
    plugins: {
      "primer-react": primerReact,
    },
    rules: {
      ...primerReact.configs.recommended.rules,
    },
  },

  // Jest config
  {
    files: ["apps/web/tests/**/*.js", "apps/web/tests/**/*.jsx", "**/*.test.js", "**/*.spec.js"],
    plugins: { jest },
    languageOptions: {
      globals: {
        describe: "readonly",
        test: "readonly",
        expect: "readonly",
        beforeAll: "readonly",
        beforeEach: "readonly",
        afterAll: "readonly",
        afterEach: "readonly",
        jest: "readonly",
      },
    },
    rules: {
      ...jest.configs.recommended.rules,
    },
    ...jest.configs["flat/recommended"],
  },

  // Regras globais da aplicação
  {
    files: ["**/*.{js,jsx}"],
    ...js.configs.recommended,
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": "warn",
      "no-undef": "error",
    },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  ...next,
  ...nextVitals,
  {
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    files: ["apps/desktop/src/**/*.jsx"],
    rules: { "@next/next/no-img-element": "off" },
  },

  // Prettier desativa regras conflitantes
  prettier,
  // Pastas ignoradas
  {
    ignores: [
      "node_modules",
      ".next",
      "apps/web/.next/",
      "dist",
      "apps/desktop/dist/",
      "apps/desktop/src-tauri/target/",
      "apps/desktop/src-tauri/gen/",
      "coverage",
      "infra/**/*.js",
      "apps/web/infra/**/*.js",
      // Código vendorizado do subprojeto Galene: o cliente web em apps/webconference/static
      // é do upstream (jech/galene) e só recebe os nossos patches. Reformatar
      // quebraria os contextos dos patches e o diff contra a tag base — ver
      // apps/webconference/UPSTREAM.md. As customizações são revisadas junto com a árvore.
      "apps/webconference/**/*.js",
      // Cópias de `@ffmpeg/core` e `@ffmpeg/ffmpeg` feitas por
      // `scripts/sync-ffmpeg-core.js` para servir o core do compressor de
      // vídeo. São minificadas/vendorizadas, não existem num clone limpo (a
      // pasta é gitignored) e fazem `npm run lint` falhar com dezenas de erros
      // de `no-undef`/`no-redeclare` que não são nossos para corrigir.
      "apps/web/public/ffmpeg/",
      ".deepseek/",
      ".vscode/",
      "**/*.json",
      "**/*.jsonc",
      "**/*.json5",
      "**/*.md",
      "**/*.css",
    ],
  },
];

export default config;
