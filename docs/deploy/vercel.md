# Deploy na Vercel (pré-visualização)

Produção continua saindo do [`deploy.yml`](../../.github/workflows/deploy.yml) — Docker + nginx na VPS. A Vercel serve para pré-visualizar o site, e o app Next **não** está na raiz do repositório: ele é o workspace `apps/web` de um monorepo npm (`workspaces: ["apps/desktop", "apps/web"]`).

## O erro `NEXT_NO_ROUTES_MANIFEST`

Com o projeto apontando para a raiz do repositório, a Vercel roda `npm run build` (que delega para `apps/web`), o Next compila normalmente — e depois o builder procura `.next/routes-manifest.json` em `/vercel/path0/.next`, o diretório raiz do projeto. O arquivo existe, mas em `/vercel/path0/apps/web/.next`. O build termina com:

```
Error: [NEXT_NO_ROUTES_MANIFEST] The file "/vercel/path0/.next/routes-manifest.json" couldn't be found.
```

Não é falha de compilação: o log mostra as 14 páginas geradas logo acima.

## Configuração de projeto (painel da Vercel)

Settings → **Build and Deployment** → **Root Directory**:

- **Root Directory**: `apps/web`. É a única mudança obrigatória — passa a ser `<root>/.next` que o builder procura, e o app certo que ele detecta.
- **Install Command**: deixar no padrão. A Vercel sobe até o `package-lock.json` da raiz, reconhece os workspaces e instala a árvore inteira; `sharp`, `@ffmpeg/core` e `@img/*` ficam no `node_modules` da raiz, que é de onde `next.config.js` (`outputFileTracingIncludes`) e `scripts/sync-ffmpeg-core.js` os leem.
- **Include files outside the root directory in the Build Step**: manter ligado (padrão para projetos criados depois de 2020). O build executa `../../scripts/sync-ffmpeg-core.js` e o `outputFileTracingRoot` é a raiz do monorepo.
- **Node.js Version**: 24.x — o `engines` de [`apps/web/package.json`](../../apps/web/package.json) fixa a mesma versão que o `.nvmrc` da raiz.

O Build Command vem de [`apps/web/vercel.json`](../../apps/web/vercel.json): `npm run build`, **não** `next build`. O script encadeia `ffmpeg:sync`, que copia ~32 MB do core do ffmpeg.wasm de `node_modules` para `public/ffmpeg/`. Essa pasta é ignorada no git, então sem o passo o build passa e a ferramenta de compressão responde `404` no `.wasm`.

## O que a Vercel não resolve

- **Banco**: `getServerSideProps` e as rotas de API consultam o Postgres a cada requisição. O banco precisa aceitar conexão de fora (SSL, IP liberado no firewall) e o schema precisa estar migrado — a Vercel não roda `migrations:up`.
- **Rate limit**: [`lib/rate-limit.js`](../../apps/web/lib/rate-limit.js) guarda os contadores em memória. Em serverless cada instância tem o próprio `Map`, então o limite vira "melhor esforço" em vez de teto global. Na VPS, onde há um processo só, ele é exato.
- **Fluxo de autorização do app desktop**: `POST /api/v1/desktop/authorize` compara o `Origin` do pedido com o `NEXT_PUBLIC_SITE_URL` (via [`lib/seo.js`](../../apps/web/lib/seo.js)). Numa pré-visualização o navegador manda o domínio `*.vercel.app`, que não bate com a variável — o pedido vira `403` e o clique volta para a página com o aviso de sessão recusada. Para testar ali, defina `NEXT_PUBLIC_SITE_URL` com a URL da pré-visualização.
- **Cards de Open Graph**: `pages/api/og/**` rasteriza o SVG com `sharp` e depende de fontconfig + uma fonte instalada (o `Dockerfile` instala `font-dejavu` justamente por isso). O runtime da Vercel não traz essa fonte, então o card sai sem texto.
- **`output: "standalone"`**: continua no `next.config.js` porque é o que o `Dockerfile` copia para produção. Não atrapalha a Vercel, que monta o deploy a partir de `.next` e ignora a pasta `standalone`.
- **Galene (`apps/webconference`)** e envio de e-mail por SMTP do Mailcatcher não fazem parte desse deploy.
