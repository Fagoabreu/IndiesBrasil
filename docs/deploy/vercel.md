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

## Se o erro continuar depois de mudar o Root Directory

Antes de mexer em mais nada, vale separar as três causas possíveis — todas fora do repositório:

1. **O check do PR é de um deployment anterior.** O "Vercel – \<projeto\>" fica preso ao commit que o gerou; mudar o Root Directory não reescreve o resultado já publicado. Compare o SHA do check com o do ramo e, se não bater, faça _Redeploy_ (Deployments → ⋯ → Redeploy, **sem** "use existing build cache") ou envie um commit novo.
2. **O projeto que constrói o PR não é o que foi editado.** O nome aparece no próprio check; a configuração tem de ser mudada nesse projeto.
3. **O Root Directory não chegou a ser gravado.** O sinal objetivo está no log: se o erro ainda aponta `/vercel/path0/.next`, para esse build a raiz do projeto continuava a ser a raiz do repositório.

Note que o código do repositório não tem como corrigir nenhuma das três: o [`apps/web/vercel.json`](../../apps/web/vercel.json) só é lido **depois** de o Root Directory apontar para `apps/web` — com a raiz errada, o ficheiro nem entra no build.

### Conferir e corrigir sem o painel

Com um token pessoal (Account Settings → Tokens):

```bash
# 1. Qual é o valor atual?
curl -s "https://api.vercel.com/v9/projects" \
  -H "Authorization: Bearer $VERCEL_TOKEN" \
  | jq '.projects[]
        | select(.link.repo == "Fagoabreu/IndiesBrasil")
        | {name, rootDirectory, framework, nodeVersion, buildCommand, installCommand, sourceFilesOutsideRootDirectory}'
```

```bash
# 2. Aplicar o que este documento pede
curl -X PATCH "https://api.vercel.com/v9/projects/<nome-ou-id>" \
  -H "Authorization: Bearer $VERCEL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rootDirectory":"apps/web","framework":"nextjs","nodeVersion":"24.x","buildCommand":null,"installCommand":null,"sourceFilesOutsideRootDirectory":true}'
```

`sourceFilesOutsideRootDirectory: true` é o toggle "Include source files outside of the Root Directory in the Build Step". Os `null` limpam overrides que tenham ficado no painel — assim o Build Command volta a vir do `vercel.json` e o Install Command volta ao `npm install` na raiz (necessário para o `node_modules` hoisted). Se a API recusar `null`, omita os dois campos e limpe-os no painel. O `PATCH` não dispara deployment: é preciso o Redeploy, ou um commit novo.

## O que a Vercel não resolve

- **Banco**: `getServerSideProps` e as rotas de API consultam o Postgres a cada requisição. O banco precisa aceitar conexão de fora (SSL, IP liberado no firewall) e o schema precisa estar migrado — a Vercel não roda `migrations:up`.
- **Rate limit**: [`lib/rate-limit.js`](../../apps/web/lib/rate-limit.js) guarda os contadores em memória. Em serverless cada instância tem o próprio `Map`, então o limite vira "melhor esforço" em vez de teto global. Na VPS, onde há um processo só, ele é exato.
- **Fluxo de autorização do app desktop**: `POST /api/v1/desktop/authorize` compara o `Origin` do pedido com o `NEXT_PUBLIC_SITE_URL` (via [`lib/seo.js`](../../apps/web/lib/seo.js)). Numa pré-visualização o navegador manda o domínio `*.vercel.app`, que não bate com a variável — o pedido vira `403` e o clique volta para a página com o aviso de sessão recusada. Para testar ali, defina `NEXT_PUBLIC_SITE_URL` com a URL da pré-visualização.
- **Cards de Open Graph**: `pages/api/og/**` rasteriza o SVG com `sharp` e depende de fontconfig + uma fonte instalada (o `Dockerfile` instala `font-dejavu` justamente por isso). O runtime da Vercel não traz essa fonte, então o card sai sem texto.
- **`output: "standalone"`**: continua no `next.config.js` porque é o que o `Dockerfile` copia para produção. Não atrapalha a Vercel, que monta o deploy a partir de `.next` e ignora a pasta `standalone`.
- **Galene (`apps/webconference`)** e envio de e-mail por SMTP do Mailcatcher não fazem parte desse deploy.
