# CONTEXTO COMPLETO — JOGOS SOCIAL + INDIESBRASIL

> Documento de transferência de contexto para Codex no Visual Studio Code.
> Atualizado em 28/11/2026. Idioma: português brasileiro.
> **Natureza:** reconstrução detalhada das conversas e decisões disponíveis, não transcrição literal nem auditoria integral do repositório.
> **Regra de precedência:** (1) código e migrations efetivamente auditados; (2) decisões explícitas do usuário; (3) propostas registradas aqui. Havendo conflito entre código e plano, apresentar o conflito antes de alterar.

## 0. Instruções de leitura para o Codex

Leia integralmente este documento antes de planejar qualquer implementação. Não assuma que propostas arquiteturais foram aprovadas só por aparecerem aqui. Não substitua a aplicação existente por um scaffold. A primeira atividade é **auditoria somente leitura**, com relatório e plano de mudança mínima. Não executar migrations, não editar arquivos e não acessar ou divulgar segredos durante a auditoria. Ao finalizar, aguardar aprovação.

Este documento contém **dois contextos históricos conectados**: (A) planejamento anterior de rede social, calendário, portfólio e catálogo com PostgreSQL; (B) produto Jogos Social e incorporação incremental do repositório IndiesBrasil. Algumas estruturas históricas podem não corresponder à implementação atual. **Nunca criar tabelas ou endpoints duplicados sem inspecionar o estado real.**

## 1. Origem, visão e decisões de produto

O usuário é desenvolvedor de software e está planejando **Jogos Social**, plataforma brasileira voltada a jogos digitais independentes, com inspiração funcional em Steam e itch.io, mas identidade própria e componente social forte.

### Decisões explícitas

| Dimensão               | Decisão                                      | Situação                                  |
| ---------------------- | -------------------------------------------- | ----------------------------------------- |
| Nome e marca           | **Jogos Social**                             | Confirmado                                |
| Projeto de origem      | `https://github.com/Fagoabreu/IndiesBrasil`  | Confirmado                                |
| Branding da integração | **single**: uma marca, Jogos Social          | Confirmado                                |
| Estratégia de código   | **monorepo** com integração gradual          | Confirmado                                |
| Mercado                | Brasil                                       | Confirmado                                |
| Público                | Desenvolvedores, estúdios e comunidade indie | Confirmado                                |
| Canais                 | Web + desktop                                | Confirmado                                |
| Monetização inicial    | **free**                                     | Confirmado; não presumir marketplace pago |
| Visual                 | **hybrid**: base escura e acentos vibrantes  | Confirmado                                |
| Runtime desktop        | **Tauri 2**, UI React, backend Rust          | Confirmado                                |
| Sistemas desktop       | Windows 10/11 e Linux                        | Confirmado                                |
| Distribuição de jogos  | **both**: pacotes ZIP e instaladores         | Confirmado na interpretação discutida     |
| Dados existentes       | Preservar integralmente                      | Restrição forte                           |
| Identidade             | Usuários/autenticação compartilhados         | Restrição forte                           |
| Evolução               | Incremental, sem reescrita total             | Restrição forte                           |

### Visão funcional

Um produto único que reúna perfis de pessoas e estúdios, publicações e feed, eventos, portfólios, catálogo de jogos, avaliações, comunidade e distribuição de builds. O cliente desktop deve permitir descobrir, obter, instalar e eventualmente atualizar jogos compatíveis, usando a mesma identidade do site. Recursos existentes de IndiesBrasil não devem desaparecer por causa do novo foco em distribuição.

### O que NÃO foi decidido

Não há definição final de pagamentos, split de receita, assinatura, checkout, taxa de plataforma, regras contratuais, provedor de storage/CDN, mecanismo antimalware, políticas de moderação de builds, domínio de produção ou data de lançamento. O cronograma proposto é estimativo, não compromisso.

## 2. Pedidos e entregáveis ao longo da conversa

O usuário solicitou, em sequência:

1. Planejamento de uma loja/plataforma de jogos digitais estilo Steam/itch.io.
2. Documento de requisitos, arquitetura técnica, banco de dados e roadmap para Jogos Social.
3. Especificação técnica executável, estrutura inicial de monorepo, **schema Prisma completo**, contratos OpenAPI e primeiras tarefas de desenvolvimento.
4. Inclusão de uma rede social, integrando o projeto `IndiesBrasil`.
5. Plano detalhado de integração com estrutura real do GitHub, preservação dos dados, migrations PostgreSQL, identidade compartilhada e implementação incremental.
6. Continuidade do trabalho no VS Code com **Codex**.
7. Arquivo Markdown de contexto/instruções para Codex.
8. Agora: **todo o contexto**, não apenas o resumo anterior.

**Reconciliação importante:** Prisma foi pedido numa etapa de projeto greenfield. Após considerar a implementação real de IndiesBrasil com `pg` e `node-pg-migrate`, a diretriz posterior passou a ser **não introduzir Prisma nem migrations concorrentes agora**. Preservar essa decisão mais recente e explicar o motivo em qualquer proposta. Não tratar a menção antiga a Prisma como autorização para alterar a persistência existente.

## 3. Repositório IndiesBrasil — observações anteriores, verificar localmente

URL: `https://github.com/Fagoabreu/IndiesBrasil`.

Uma inspeção pública anterior de README, árvore da raiz e `package.json` indicou:

- Next.js **16.2.9**, React **19.2.4**, Node **24**; conferir versões no checkout.
- PostgreSQL; driver `pg` **8.20.0**; `node-pg-migrate` **^8.0.4**; `bcryptjs` **3.0.3**; Jest **30.4.2**.
- `package.json` identificado com nome `jogosocial` e versão `0.0.0`.
- `package-lock.json` presente; não migrar gerenciador de pacotes sem necessidade.
- README descreve Pages Router em `pages/` e rotas de API em `app/api/v1/`; validar a organização efetiva antes de qualquer refatoração.
- Uso de Docker Compose, GitHub Actions, Nginx, VPS e integração de videoconferência Galene.

### Árvore de diretórios observada

```text
.github/workflows/
.husky/
.vscode/
app/api/v1/
components/
context/
css/
deploy/
docs/
galene/
hooks/
infra/
lib/
models/
pages/
public/
scripts/
tests/
utils/
.dockerignore
.editorconfig
.env.development
.gitignore
.nvmrc
.prettierignore
CLAUDE.md
Dockerfile
LICENSE
README.md
commitlint.config.js
eslint.config.mjs
jest.config.js
jsconfig.json
next.config.js
package-lock.json
package.json
```

**Nota de segurança:** a existência de `.env.development` na árvore não prova que contenha credenciais reais. Inspecionar rastreamento/gitignore sem imprimir segredos; se houver segredos reais versionados, reportar risco e recomendar rotação, sem copiar valores para relatório.

### Scripts previamente observados

- `dev`: inicia serviços, aguarda banco, aplica migrations, sincroniza FFmpeg e inicia Next em modo dev.
- `test`: inicia serviços, sincroniza FFmpeg e executa ambiente de testes com Next/Jest; `posttest` interrompe serviços.
- `services:up`: `docker compose -f infra/compose.yaml up -d`.
- `services:stop`, `services:down`, `services:wait:database`.
- `migrations:create`: `node-pg-migrate -m infra/migrations create`.
- `migrations:up`: `npx node-pg-migrate -m infra/migrations --envPath .env.development up`.
- `migrations:repair-order`.
- `ffmpeg:sync`, `build`, `lint`, formatação.

**Atenção:** até comandos aparentemente comuns como `npm run dev` podem aplicar migrations automaticamente. Na auditoria, não executar comandos com efeitos colaterais sem aprovação.

### Funcionalidades descritas pelo README

Cadastro por e-mail, ativação, recuperação de senha, sessões por cookie, perfis com @username, currículo e endereços, seguidores e reputação; feed de posts com imagens, embeds, enquetes, likes, comentários, compartilhamentos e denúncias; mensagens privadas; diretório de membros; páginas de estúdios com papéis, membros, convites e relacionamentos; catálogo de jogos digitais, boardgames, livros e quadrinhos; avaliações e classificação; notícias/artigos; cursos e aulas; calendário de eventos e RSVP; videoconferências Galene; loja de produtos físicos/digitais e pedidos; lives Twitch/YouTube; ferramentas, administração e moderação; SEO, temas, uploads Cloudinary e proxies protegidos contra SSRF. **Verificar implementação real e maturidade de cada módulo; README não é prova de cobertura completa.**

A pasta `galene/` foi descrita como contendo código Go vendorizado e personalizações documentadas em `UPSTREAM.md` e `CUSTOMIZATIONS.md`; preservar sua integração e não mover sem testes.

### Limite da inspeção anterior

Foram observados README, árvore da raiz e `package.json`. **Não houve auditoria completa** dos conteúdos de `infra/migrations/`, `models/`, `app/api/v1/`, `infra/database.js`, `context/`, `deploy/`, `.github/workflows/` e `tests/`. Portanto, nomes e tipos de tabelas, FKs e fluxos de autenticação ainda exigem verificação local.

## 4. Arquitetura técnica alvo — proposta, sujeita à auditoria

**Princípio:** monólito modular primeiro; serviços separados apenas quando justificáveis. Preservar Next.js e backend existentes. Criar interfaces compartilhadas sem reescrever domínio.

Estrutura de referência, **não comando de mover arquivos imediatamente**:

```text
jogos-social/
  apps/
    web/              # aplicação Next.js existente, migrada com cautela
    desktop/          # Tauri 2 + React + Rust
    worker/           # processamento assíncrono de builds/eventos
  packages/
    contracts/        # DTOs, tipos, OpenAPI
    validation/       # validação compartilhada
    api-client/       # cliente HTTP tipado
    ui/               # componentes reutilizáveis
    shared/           # utilitários sem dependências de runtime
  infra/
    migrations/       # preservar histórico node-pg-migrate
    compose.yaml
    database.js
    storage/
    deploy/
  docs/
    adr/
    architecture/
    api/
    migration/
  AGENTS.md
  CONTEXTO_COMPLETO_JOGOS_SOCIAL.md
  package.json
  package-lock.json
```

O layout efetivo deve respeitar imports, `next.config.js`, rotas, aliases, Jest, scripts, Docker, deploy e Galene. **Preferir npm Workspaces** inicialmente, aproveitando npm/lockfile atuais; não introduzir pnpm, Turborepo ou Nx sem justificativa.

### Módulos lógicos sugeridos

`identity`, `social`, `studios`, `marketplace`, `distribution`, `community`, `education`, `moderation`. Os limites de módulos são proposta de organização; não implicam criar microserviços nem duplicar funcionalidades já existentes.

### Stack complementar sugerida (não aprovada como dependência)

- Armazenamento de objetos S3 compatível + CDN para artefatos de jogos.
- Redis/BullMQ para tarefas assíncronas, se justificado pelo stack atual.
- Worker de processamento, validação de pacotes, hashes e escaneamento antimalware.
- Contratos OpenAPI versionados e cliente tipado.
- Logs estruturados, métricas, rastreabilidade de uploads e downloads.

Não substituir Cloudinary ou outras integrações existentes automaticamente; diferenciar mídia social de pacotes binários distribuíveis.

## 5. Preservação do PostgreSQL e migração incremental — restrições fortes

1. **Não apagar, recriar ou substituir o banco atual.**
2. **Não renumerar, editar retroativamente ou reexecutar migrations já aplicadas.**
3. Manter `pg` e `node-pg-migrate` como caminho de migração; evitar dois históricos concorrentes.
4. Inventariar tabelas, enums, constraints, índices, triggers, sequences, extensões, permissões e migrations aplicadas.
5. Antes de alterações estruturais, produzir backup com `pg_dump --format=custom --no-owner --no-acl`, validar `pg_restore --list` e **testar restauração em banco isolado**.
6. Registrar snapshot de schema, contagens de registros por tabela e relacionamentos críticos, sem expor dados pessoais.
7. Aplicar padrão **expand–migrate–contract**: criar estruturas compatíveis, migrar dados em lotes auditáveis, alternar leituras/escritas com compatibilidade, retirar legado apenas após validação e autorização.
8. Preferir migrations aditivas, reversíveis quando possível, com testes de idempotência operacional e rollback documentado.
9. Proteger a integridade de usuários, sessões, organizações, estúdios, jogos, posts, portfólios, calendários, avaliações e notificações.
10. Não criar FKs contra nomes/tipos presumidos. Inspecionar PKs reais (integer, bigint, UUID etc.).
11. Em produção, planejar locks, tempo de execução, índices concorrentes quando aplicável e rollout seguro.

### Exemplo conceitual de expansão para distribuição

Foi sugerido um schema lógico `distribution` com entidades como `game_builds`, `game_packages`, `desktop_devices`, `desktop_installations`, `game_downloads`, `uploads`, `scans`, `update_channels` e `outbox`. **Esses nomes não foram confirmados como tabelas existentes nem aprovados como DDL final.** Antes de implementar, verificar entidades `games`, ownership, organizações/estúdios, tipos de PK e convenções de migrations.

## 6. Identidade única e autenticação compartilhada

- A mesma conta deve acessar web, rede social, estúdios, catálogo e desktop.
- Não duplicar `users`, credenciais, sessões ou hashes; preservar pepper, políticas de senha e sessões atuais.
- Inspecionar login, logout, ativação de conta, recuperação, autorização e middleware existentes.
- Para Tauri, avaliar **OAuth 2.0 Authorization Code com PKCE** ou fluxo equivalente compatível com arquitetura atual, com browser do sistema e callback seguro.
- Nunca embutir segredos de cliente no binário, nunca armazenar senha do usuário nem cookies web em texto puro.
- Persistir refresh tokens apenas em mecanismo seguro do sistema operacional quando necessário; considerar rotação, revogação, escopos e vinculação de dispositivos.
- Diferenciar sessão web de credencial desktop, mas preservar a **identidade canônica** e autorização centralizada.
- Mapear papéis globais e de organização/estúdio, moderação e banimentos; não ampliar privilégios por conveniência.

## 7. Distribuição segura de jogos

### Tipos de pacote

- **ZIP**: validar conteúdo e caminhos (zip-slip), tamanho e limites de extração; instalar em pasta controlada; nunca executar conteúdo automaticamente.
- **Instaladores Windows**: `.exe`/`.msi`, com informação de origem, assinatura quando disponível e **confirmação explícita** antes da execução.
- **Instaladores Linux**: formatos como AppImage/`.deb`, com confirmação explícita e respeito a permissões/gerenciador de pacotes; não executar comandos privilegiados silenciosamente.

### Pipeline proposto

Cadastro de build pelo desenvolvedor autorizado → upload controlado → quarentena → hash SHA-256 → validação de tipo/tamanho/estrutura → análise antimalware → revisão/moderação conforme política → publicação → entrega por URL temporária/CDN após autorização → telemetria/auditoria de downloads. Definir canais de atualização, versões, compatibilidade SO/arquitetura e revogação de builds.

### Consistência social

Publicação de jogo ou atualização pode gerar feed/notificação, mas falha em post social não deve desfazer a publicação principal. Foi proposta uma **Transactional Outbox** no PostgreSQL consumida por worker, com retry e idempotência. Implementar apenas após mapear o sistema real de posts/notificações.

## 8. Aplicativo desktop Tauri

Requisitos de produto: Windows 10/11 e Linux; login com conta única; catálogo, páginas de jogos, biblioteca, download, verificação de integridade, instalação, atualização e desinstalação; suporte a ZIP e instaladores; interface React coerente com marca Hybrid.

Requisitos de engenharia: Tauri 2, Rust para operações locais privilegiadas/arquivos, permissões mínimas, allowlist de comandos, comunicação segura com backend, downloads retomáveis quando viável, verificação de hash antes de instalar, controle de caminho e espaço livre, feedback de progresso, logs sem tokens e atualização do próprio cliente via mecanismo confiável.

Não assumir que um instalador de terceiros é seguro ou silencioso. Evitar execução automática e elevação de privilégio sem consentimento.

## 9. Histórico do projeto de rede social, calendário e portfólio

Antes do planejamento de distribuição, o usuário trabalhou extensamente num modelo PostgreSQL de rede social para comunidade de jogos. O histórico abaixo é **contexto de domínio e design anterior**, não inventário comprovado do banco atual do IndiesBrasil.

### 9.1 Calendários e eventos

- Agendas de usuários e organizações, inspiradas em Google Calendar.
- Usuário visualiza agenda própria, agendas de pessoas que segue e de organizações.
- Calendários com visibilidade `private`, `followers`, `members`, `public`.
- Eventos com organizadores e participantes (`organizer`, `attendee`), confirmação/RSVP.
- Eventos recorrentes por `recurrence_rules` e ocorrências materializadas em `event_instances`.
- Frequências: `daily`, `weekly`, `monthly`, `yearly`; `interval >= 1`, `count > 0`, `until`, `by_day`, `by_month_day`, `by_month`.
- `event_instances`: `event_id`, `start_time`, `end_time`, `generated_at`.
- Necessidade de explicar corretamente geração, edição e consulta de recorrências, timezone, exceções e horizonte de materialização.

### 9.2 Rede social

- Usuários, seguidores (`user_followers`), seguidores de organizações (`org_followers`), membros (`org_members`).
- Posts por autor, opcionalmente organização e evento; comentários, likes, compartilhamentos/reposts, feed de notícias.
- Campo `parent_post_id` foi proposto para repost/thread; validar se a modelagem atual é equivalente.
- Notificações propostas: `new_follower`, `post_liked`, `post_commented`, `event_invite`, `portfolio_liked`, `moderation_action`, `reminder`.
- Moderação por admin/moderador, ações `ban`/`block`, motivo, responsável, alvo, expiração e atividade.
- Papéis globais `admin`, `moderador`, `usuario`, `membro`; papéis de organização distintos.

### 9.3 Portfólios e carreiras

- Portfólio de usuário para game design, com mídias, papéis, ferramentas e experiência.
- Tabelas históricas: `portfolios`, `portfolio_medias`, `portfolio_roles`, `portfolio_tools`, `portfolio_role_ref`, `portfolio_tool_ref`.
- Níveis de experiência: `Junior`, `Pleno`, `Senior`.
- Tipos de mídia: `image`, `video`, `link`.
- Perfis profissionais e referências a engines, funções de desenvolvimento, ferramentas e jogos.

### 9.4 Catálogo de jogos

- `games`, plataformas, lojas, links de store pages, reviews, equipes, gêneros, engines, estágios de desenvolvimento.
- Exemplos de plataformas: PlayStation, Xbox, Nintendo Switch, Web, Linux, Windows, iOS, Android, VR, Cloud, Arcade.
- Exemplos de lojas: Steam, GOG.com, Humble Store, Epic Games Store, Microsoft Store, Nintendo eShop, PlayStation Store.
- Exemplos de engines: Unreal, Unity, Godot, GameMaker, Construct, MonoGame, RPG Maker, CryEngine, O3DE, Cocos.
- Exemplos de gêneros: Shooter, Platformer, Hack and slash, Fighting, RTS, MOBA, TBS, Racing, Sandbox.
- Esses exemplos pertencem a discussões de ENUMs; não presumir que listas atuais sejam completas ou que ENUMs sejam o melhor design para catálogo mutável.

### 9.5 Contatos

- `users_contacts`, `organization_contacts`, `contact_type` para contatos de usuários/organizações.

## 10. Histórico de entidades, relações e enums SQL — verificar, não aplicar cegamente

### Tabelas mencionadas em migrations e erros anteriores

`users`, `sessions`, `user_followers`, `organizations`, `org_followers`, `org_members`, `games`, `games_teams`, `review`, `users_contacts`, `organization_contacts`, `store_page`, `game_store`, `calendars`, `calendar_events`, `recurrence_rules`, `calendar_event_participants`, `posts`, `post_likes`, `comments`, `portfolios`, `portfolio_medias`, `portfolio_roles`, `portfolio_tools`, `portfolio_role_ref`, `portfolio_tool_ref`, `roles`, `user_roles`, `moderation_actions`, `game_platforms`, `notifications`, `event_instances`, `contact_type`, `pgmigrations`.

### Enums mencionados

`visibility_type`, `calendar_event_role`, `org_role`, `media_type`, `frequency`, `game_genre`, `game_store_enum`, `game_engine`, `game_platform`, `game_development_stage`, `experience_type`, `notification_type`, `moderation_action`, `developer_role`.

### Relações históricas discutidas

| Origem                        | Relação/observação histórica                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `user_followers`              | PK composta `(follower_id, lead_user_id)`, ambas FKs `users`                                                           |
| `organizations`               | `owner_id` → `users(id)`                                                                                               |
| `org_followers`               | PK `(org_id, follower_id)`, FK `follower_id` → `users`                                                                 |
| `org_members`                 | PK `(org_id, member_id)`, coluna `Roles` como array `ORG_ROLE[]` em versão histórica                                   |
| `games`                       | `owner_id` → `users`; `owner_org_id` → `organizations`                                                                 |
| `calendars`                   | `owner_user_id` → `users`, `owner_org_id` → `organizations`; `ON DELETE SET NULL` mencionado                           |
| `calendar_events`             | `calendar_id` → `calendars` com cascade; `recurrence_rule_id` → `recurrence_rules`                                     |
| `calendar_event_participants` | `(event_id, user_id)` e papel `CALENDAR_EVENT_ROLE`                                                                    |
| `posts`                       | `author_id` → `users`; `organization_id` → `organizations`; `event_id` → `calendar_events`; `parent_post_id` → `posts` |
| `comments`                    | `post_id` → `posts`; `author_id` → `users`                                                                             |
| `portfolios`                  | `user_id` → `users`                                                                                                    |
| `portfolio_medias`            | `portfolio_id` → `portfolios`                                                                                          |
| `portfolio_role_ref`          | `(portfolio_id, portfolio_role_id)` com experiência                                                                    |
| `portfolio_tool_ref`          | `(portfolio_id, portfolio_tool_id)` com experiência                                                                    |
| `roles`                       | `id`, `name` único                                                                                                     |
| `user_roles`                  | `(user_id, role_id)`                                                                                                   |
| `moderation_actions`          | `target_user`, `performed_by` → `users`; tipo `ban`/`block`                                                            |
| `notifications`               | FKs opcionais para usuário origem, post, evento, portfólio                                                             |
| `event_instances`             | `event_id` → `calendar_events` com cascade                                                                             |
| `store_page`                  | `store_type_id` → `game_store` em SQL histórico                                                                        |

### Restrições históricas importantes

- `recurrence_rules.interval DEFAULT 1 CHECK (interval >= 1)`.
- `recurrence_rules.count CHECK (count > 0)`.
- `recurrence_rules.until TIMESTAMP`; `by_day VARCHAR(20)`; `by_month_day VARCHAR(50)`; `by_month VARCHAR(50)`.
- `calendar_events.created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`; `is_recurring BOOLEAN DEFAULT false`.
- `posts.visibility` default público; o SQL histórico teve erro por usar `DEFAULT public` sem aspas.
- Mistura histórica de `TIMESTAMP` e `TIMESTAMPTZ` e FKs com ações `NO ACTION`, `SET NULL` e `CASCADE`; verificar consistência e efeitos antes de alterar.

**Atenção:** há menções a `org_role` com exemplos `Programer` e `Artist`, inclusive grafia histórica. Não corrigir nomes de ENUM diretamente em produção sem migração de compatibilidade.

## 11. Erros anteriores com migrations — lições obrigatórias

Ferramenta histórica: `npx node-pg-migrate up`, com migrations mencionadas `1754361140791_database_enums` e `1754362362211_tables`.

Erros e riscos discutidos:

1. **Aspas em ENUMs:** valores com apóstrofo precisam de escaping SQL, como `'Beat ''em up'` e `'Coco''s'`.
2. **Conflito de nomes:** PostgreSQL não permite colisão entre tipo composto da tabela e ENUM com o mesmo nome no mesmo schema; nomes como `game_store_enum` evitam conflito com tabela `game_store`.
3. **DEFAULT de ENUM:** `DEFAULT 'public'`, não `DEFAULT public` (que pode ser interpretado como referência de coluna; erro `cannot use column reference in DEFAULT expression`).
4. **Ordem de dependências:** criar tipos antes de tabelas, e tabelas referenciadas antes de FKs dependentes, ou separar constraints quando necessário.
5. **Identificadores com maiúsculas:** `"Roles"` em `org_members` é case-sensitive; preferir consistência em novas estruturas sem quebrar legado.
6. **Referências inexistentes:** `contact_type`, `game_store` e outras entidades precisam existir na ordem correta.
7. **Scripts SQL embutidos:** houve pedido de migration `node-pg-migrate` com SQL completo embutido; em outros contextos discutiu-se `pgm.sql(...)` para SQL bruto. Para o projeto atual, inspecionar convenções reais antes de escolher.
8. **Migrations já registradas:** histórico de execução em `pgmigrations`; não tentar corrigir retroativamente migrations aplicadas sem estratégia de reparo explícita.
9. **Erro Next.js independente:** `ReferenceError: Cannot access {default export} before initialization`, observado em rota de API de migrations, sugere possível dependência circular/ordem de inicialização; investigar import graph, não confundir com erro SQL.

### Endpoint histórico de migrations

Foi discutida uma rota Next.js com `next-connect`, middleware `controller.injectAnonymousOrUser`, `GET` protegido por `controller.canRequest('read:migration')` e `POST` por `controller.canRequest('create:migration')`, chamando `migrator.listPendingMigrations()` e `migrator.runPendingMigrations()`, com `authorization.filterOutput(...)`. Módulos: `infra/controller.js`, `models/migrator.js`, `models/authorization.js`. O erro de inicialização foi reportado nesse contexto. **Verificar se essa rota ainda existe e não acioná-la durante auditoria.**

## 12. Requisitos funcionais consolidados para planejamento

### Identidade e comunidade

- Registro, login, recuperação, perfil e sessão segura.
- Perfis pessoais e de estúdios/organizações, papéis, convites, seguidores.
- Posts, comentários, likes, compartilhamentos, feed e notificações.
- Calendários de pessoas/organizações, eventos e recorrência.
- Portfólio profissional, mídias, experiências e ferramentas.
- Avaliações e moderação, denúncias, bloqueios/banimentos.

### Catálogo e distribuição

- Cadastro e gestão de jogos por proprietários autorizados.
- Metadados de jogo: plataformas, gêneros, engine, estágio, mídias, versão.
- Upload de builds por plataforma, armazenamento seguro e revisão.
- Página pública de jogo, download autorizado, integridade e histórico de versões.
- Biblioteca e gerenciamento de instalação no desktop.
- Canal de atualização, compatibilidade Windows/Linux e revogação de builds.

### Administração, operação e segurança

- Auditoria de ações críticas e trilha de publicação.
- Gestão de conteúdo abusivo e binários potencialmente perigosos.
- Controle de acesso por papel e propriedade.
- Limites de upload, rate limiting, validação de entradas, proteção de URLs.
- Observabilidade e recuperação de falhas.
- Backup/restauração e rollout reversível.

## 13. Contratos API/OpenAPI — requisitos, não especificação final

O usuário pediu contratos OpenAPI. Criar somente após inventário das rotas existentes. Evitar endpoints paralelos e preservar compatibilidade de `app/api/v1`.

Grupos conceituais possíveis:

- `auth` / `me` / `sessions` / `desktop authorization`.
- `users`, `studios`, `memberships`, `roles`.
- `games`, `game versions`, `builds`, `packages`, `platforms`.
- `uploads`, `scans`, `downloads`, `installations`.
- `posts`, `comments`, `feed`, `notifications`, `events`.
- `moderation` e `admin`.

Para cada operação, documentar autenticação, escopos, schema de request/response, erros padronizados, paginação, idempotência e versionamento. Não criar rotas apenas para corresponder a nomes ilustrativos.

## 14. Plano de integração incremental proposto

**Fase 0 — Auditoria (somente leitura):** inventário de arquivos, arquitetura, scripts, migrations, banco, autenticação, Galene, deploy, testes, contratos e riscos. Entregar relatório com referências a caminhos e linhas, sem editar.

**Fase 1 — Base segura:** ADRs, plano de rollback, backup/restauração validado, testes de regressão, mapa de dependências e contratos iniciais. Nenhuma migração destrutiva.

**Fase 2 — Monorepo:** introduzir workspaces minimamente; garantir que build, testes, migrations, deploy e Galene continuem funcionando. Só depois considerar mover app para `apps/web`.

**Fase 3 — Distribuição backend:** migrations aditivas, autorização de builds, upload/quarentena, SHA-256, scans, publicação, URLs temporárias, outbox e métricas.

**Fase 4 — Desktop:** scaffold Tauri 2, autenticação com identidade única, catálogo/biblioteca, download verificado, instalação e atualizações com consentimento.

**Fase 5 — Rollout:** piloto controlado, observabilidade, documentação, suporte, endurecimento de segurança, testes cross-platform e lançamento gradual.

Foi discutido um **roadmap de cerca de 12 semanas** e um backlog com identificadores **JS-001 a JS-016**. Os títulos/detalhes exatos de cada issue não estão integralmente disponíveis nesta reconstrução; **não inventar correspondência exata**. O Codex deve produzir backlog atualizado após auditoria, com dependências, critérios de aceite, risco e estimativa.

## 15. Critérios de aceite e gates técnicos

- Nenhuma perda ou duplicação de identidade/dados.
- Rotas, autenticação e módulos sociais existentes continuam operando.
- `npm`/lockfile e pipelines atuais preservados, salvo mudança justificada.
- Migrations novas seguem histórico existente e são testadas em banco restaurado.
- Build/testes web e desktop passam nos sistemas suportados.
- Pacotes de jogos passam por integridade e controles de segurança.
- Publicação social assíncrona não impede transação principal.
- Nenhum instalador externo executado sem consentimento.
- Deploy e rollback documentados.
- Cada mudança tem PR/commit pequeno, descrição de impacto e testes.

## 16. Instruções operacionais ao Codex

1. Responder em português brasileiro; usar nomes de código e APIs em inglês quando apropriado.
2. **Primeira interação:** ler `AGENTS.md` e este documento, auditar o checkout **sem modificar arquivos** e apresentar achados.
3. Não assumir que todos os recursos descritos no README estão implementados.
4. Não executar `npm run dev`, `npm test`, `migrations:up`, scripts de deploy, comandos Docker ou endpoints com efeito colateral durante auditoria sem autorização. Preferir leitura de código e configuração.
5. Não executar SQL DDL/DML nem comandos destrutivos sem aprovação e plano de recuperação.
6. Nunca imprimir `.env`, tokens, hashes de senha, credenciais, dados pessoais ou strings de conexão.
7. Citar caminhos reais para cada afirmação sobre o repositório; distinguir **confirmado**, **inferido**, **proposto** e **pendente**.
8. Inspecionar primeiro: `package.json`, `package-lock.json`, `README.md`, `CLAUDE.md`, `infra/migrations/`, `infra/database.js`, `models/`, `app/api/v1/`, `pages/`, `context/`, `components/`, `lib/`, `tests/`, `deploy/`, `infra/compose.yaml`, `Dockerfile`, `.github/workflows/`, `galene/`.
9. Para banco, produzir inventário das migrations em ordem, tipos, tabelas, FKs, índices e possíveis conflitos; verificar se o esquema histórico da seção 10 ainda se aplica.
10. Para autenticação, desenhar fluxo real web e proposta compatível para desktop.
11. Para monorepo, apresentar opções de migração mínima e efeitos em imports, scripts, CI, Docker, paths, Galene e deploy.
12. Não criar estrutura nova até comparar com estruturas existentes.
13. Encerrar auditoria com **primeira alteração mínima, reversível e testável**, incluindo arquivos afetados, critérios de aceite e riscos; **aguardar aprovação**.

### Prompt inicial recomendado

> Leia `AGENTS.md` e `CONTEXTO_COMPLETO_JOGOS_SOCIAL.md` integralmente. Audite o repositório atual em modo somente leitura, verificando as decisões e hipóteses dos documentos contra os arquivos reais. Produza um relatório de arquitetura, inventário das migrations e entidades PostgreSQL, mapa de autenticação e dependências, riscos e um plano incremental priorizado. Não edite arquivos, não execute migrations, não inicie serviços e não divulgue segredos. Aguarde minha aprovação.

## 17. Itens pendentes de confirmação no repositório

- Schema real PostgreSQL, tipos de PK e convenções de FKs.
- Histórico e estado das migrations já aplicadas.
- Fluxo real de autenticação/sessões, cookies, papéis e autorização.
- Integração e ownership de estúdios/jogos.
- Cobertura real de feed, calendário, portfólio, catálogo, cursos, loja, Galene e moderação.
- Convenções de endpoints, testes, builds e CI/CD.
- Cloudinary e armazenamento atual; requisitos para pacotes grandes.
- Limites de tamanho, regras de assinatura, políticas de antivírus e distribuição.
- Domínio, URLs, migração de marca e SEO.
- Escopo de MVP, prioridades, responsáveis e prazos.

## 18. Limites e proveniência deste arquivo

Este texto consolida o conteúdo acessível das conversas anteriores, incluindo decisões de produto, contexto de projeto, detalhes técnicos históricos e recomendações. **Não contém uma transcrição integral palavra por palavra**, pois nem todas as mensagens anteriores estão disponíveis em forma literal. Não inclui código-fonte integral do repositório, dumps de banco, esquemas Prisma ou contratos OpenAPI completos anteriormente imaginados; estes precisam ser recuperados de arquivos originais, se existirem, ou gerados após auditoria. Nenhum código do GitHub foi alterado por este documento.

**Regra final:** preservar o que existe, verificar antes de presumir, migrar incrementalmente, não perder dados, não duplicar identidades e não executar operações perigosas sem aprovação explícita.
