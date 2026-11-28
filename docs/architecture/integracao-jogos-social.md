# ADR — Integração incremental do Jogos Social

**Estado:** adotado. Os workspaces web e desktop foram implementados. Autenticação desktop e distribuição são etapas posteriores.

## Decisão

O Next.js em `apps/web` hospeda a interface web e a API v1 em `pages/api/v1` e `app/api/v1`. Os modelos existentes mantêm a autoridade sobre identidade, estúdios e catálogo. O cliente desktop em Tauri 2, React e Rust consumirá a API por HTTPS. Identidade e propriedade permanecem vinculadas aos IDs existentes. O servidor aplica as permissões e usa PostgreSQL com `pg` e um único histórico de `node-pg-migrate` em `infra/migrations`.

A web e o desktop são npm Workspaces com lockfile na raiz. Introduzir `packages/contracts` e `packages/api-client` quando houver contratos e código usados pelos clientes. TypeScript pode entrar pelos módulos novos. Os comandos da raiz delegam ao workspace web. O ambiente local e as migrations continuam na raiz do repositório.

## Linha de base para validação

| Área                    | Configuração atual                                                                                                                                                                                                                                                                                              | Verificação da estrutura                                                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instalação e imports    | [package.json](../../package.json), [package-lock.json](../../package-lock.json) e [jsconfig.json](../../apps/web/jsconfig.json), com aliases `@/*`, `models/*`, `infra/*`, `lib/*`, `utils/*` e `context/*`.                                                                                                   | Confirmar `npm ci` com Node 24 e resolução dos imports em dev, build e Jest.                                                                                           |
| Build                   | `npm run build` sincroniza FFmpeg para `public/ffmpeg` e executa `next build`. [next.config.js](../../apps/web/next.config.js) habilita standalone e inclui bibliotecas do Sharp para Open Graph.                                                                                                               | Abrir a aplicação a partir da imagem final, verificar as páginas e rotas dos dois roteadores, servir o FFmpeg e renderizar um card Open Graph.                         |
| Desenvolvimento e teste | `npm run dev` sobe o Compose local, espera o banco, aplica migrations, sincroniza FFmpeg e inicia Next. `npm test` usa Next e Jest; o [orquestrador](../../apps/web/tests/orchestrator.js) pode derrubar e recriar `public`. [Configuração Jest](../../apps/web/jest.config.js) resolve o app no workspace web. | Confirmar o destino de banco descartável antes da execução. Rodar a suíte e registrar separadamente os resultados de sessão, usuário, estúdios e jogos.                |
| Empacotamento e deploy  | [Dockerfile](../../Dockerfile) constrói a partir da raiz e embarca `public`, `.next/static`, `.next/standalone` e migrations. O [workflow](../../.github/workflows/deploy.yml) usa o estágio `deps` para aplicar migrations antes da troca do app.                                                              | Construir a imagem com o mesmo contexto da CI. Validar entrypoint, caminhos de migrations, mídia persistente, proxy e Galene em ambiente isolado.                      |
| Dados                   | O histórico mora em [infra/migrations](../../infra/migrations) e a ordem aplicada é registrada em `pgmigrations`.                                                                                                                                                                                               | Antes de mudanças de schema, conferir o histórico aplicado, verificar backup por restauração isolada e validar migrations aditivas no PostgreSQL usado pela aplicação. |

## Sequência de integração

1. Fixar a linha de base e o [mapa dos contratos v1](contratos-api-v1.md).
2. Adicionar o desktop com catálogo público. Comparar estúdios e jogos apresentados pela web e pelo desktop no Windows 10/11 e no Linux.
3. Projetar autenticação desktop pelo navegador do sistema com código de uso único e PKCE como opção a validar. Demonstrar vínculo ao mesmo usuário, expiração, revogação e respeito às permissões.
4. Vincular distribuição ao `games.id`. Testar upload privado, integridade, varredura, aprovação e bloqueio de artefatos reprovados antes de disponibilizar downloads. Exigir confirmação para executar instaladores.
5. Validar URLs públicas, Galene e reversão do deploy antes do rollout.

A reversão da Etapa 1 é a reversão dos dois documentos. Para etapas posteriores com mudanças de schema, planejar compatibilidade com a versão anterior da aplicação durante o rollout.
