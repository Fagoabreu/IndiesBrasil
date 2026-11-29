# AGENTS.md — Contexto e instruções para o Codex

> **Projeto:** Jogos Social (integração incremental do repositório IndiesBrasil)  
> **Idioma de trabalho:** português brasileiro  
> **Objetivo deste documento:** fornecer ao Codex o contexto consolidado das decisões e dos requisitos discutidos com o usuário.  
> **Importante:** este arquivo é uma síntese operacional da conversa e do contexto disponível, **não uma transcrição literal**. Detalhes do repositório devem ser verificados localmente antes de qualquer implementação.

## 1. Missão do produto

Construir **Jogos Social**, uma plataforma brasileira para jogos digitais independentes, integrando a rede social e o ecossistema existentes no projeto **IndiesBrasil**. A experiência deve combinar comunidade, descoberta de jogos, perfis de estúdios, catálogo e distribuição de jogos, com interface web e aplicativo desktop, em uma proposta semelhante em alguns aspectos a Steam e itch.io, mas com identidade própria e foco no ecossistema indie brasileiro.

**Decisões confirmadas pelo usuário:**

- **Marca única:** Jogos Social. IndiesBrasil será incorporado à marca Jogos Social; evitar duas identidades de produto ou duas bases de usuários.
- **Estratégia técnica:** monorepo com **migração gradual** do projeto existente, sem reescrita total.
- **Web:** manter Next.js + React; TypeScript é o alvo da arquitetura, mas verificar a linguagem real dos módulos antes de converter arquivos existentes.
- **Desktop:** Tauri 2 + React + Rust.
- **Sistemas desktop:** Windows 10/11 e Linux.
- **Distribuição:** jogos em arquivos ZIP e instaladores compatíveis com cada sistema operacional.
- **Experiência visual:** estilo **Hybrid** — base escura com cores vibrantes.
- **Monetização inicial:** abordagem free, sem impor pagamentos ou regras comerciais não aprovadas.
- **Banco de dados:** preservar PostgreSQL e todos os dados existentes.
- **Persistência/migrations:** manter `pg` e `node-pg-migrate`; **não** introduzir Prisma ou migrations concorrentes nesta fase.

## 2. Estado conhecido do repositório — validar no checkout local

Repositório de origem: `https://github.com/Fagoabreu/IndiesBrasil`.

Informações observadas anteriormente em README, árvore de arquivos e `package.json` públicos, sujeitas a mudanças desde a consulta:

- Aplicação Next.js com React e Node.js; versões observadas: **Next.js 16.2.9**, **React 19.2.4**, **Node.js 24**.
- Banco PostgreSQL, driver `pg` (versão observada **8.20.0**) e `node-pg-migrate` (versão observada **^8.0.4**).
- `package-lock.json` e scripts npm existentes; preservar o gerenciador de pacotes até haver justificativa e aprovação para alteração.
- Estrutura de diretórios observada:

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
Dockerfile
README.md
CLAUDE.md
eslint.config.mjs
jest.config.js
jsconfig.json
next.config.js
package.json
package-lock.json
```

- README descreve uso de **Pages Router** em `pages/` e rotas de API em `app/api/v1/`; **inspecionar a organização real** e o comportamento da versão instalada antes de refatorar.
- `infra/database.js` e `infra/migrations/` foram identificados como pontos relevantes de banco de dados.
- Scripts observados no `package.json` incluem `dev`, `test`, `build`, `lint`, `services:up`, `services:stop`, `services:down`, `services:wait:database`, `migrations:create`, `migrations:up`, `migrations:repair-order`, `ffmpeg:sync`.
- Ambiente usa Docker Compose em `infra/compose.yaml`; existem configurações de deploy, Nginx, GitHub Actions e runner de VPS.
- Há integração de videoconferência **Galene**, incluindo código/customizações que devem ser tratados como integração existente, não substituídos automaticamente.
- O README descreve funcionalidades de cadastro e autenticação, perfis, publicações, comentários, curtidas, mensagens privadas, seguidores, estúdios, catálogo, avaliações, artigos, cursos, eventos, conferências, loja, streams, ferramentas administrativas e moderação.

**Limitação fundamental:** os conteúdos integrais de `infra/migrations/`, `models/`, `app/api/v1/`, `context/`, `deploy/` e workflows **não foram auditados linha a linha na conversa**. Não inventar tabelas, chaves estrangeiras, contratos de API, estrutura de sessões ou fluxos de autorização. O checkout local é a fonte de verdade.

## 3. Princípios arquiteturais obrigatórios

1. **Preservar o sistema existente.** Preferir integração e refatoração incremental a reescrita.
2. **Monólito modular inicialmente.** Não criar microserviços prematuramente.
3. **Uma identidade, uma autenticação, um catálogo.** Aplicações web e desktop compartilham os mesmos usuários e entidades de domínio.
4. **Compatibilidade antes de reorganização.** Mover arquivos apenas quando importações, scripts, builds, testes, CI e deploy puderem ser ajustados e validados juntos.
5. **PostgreSQL existente como fonte de verdade.** Não criar banco substituto, não reinicializar schemas e não perder dados históricos.
6. **Uma única linha de migrations.** Continuar usando `node-pg-migrate` e a convenção real do repositório.
7. **Segurança por padrão.** Distribuição de executáveis exige verificação, autorização, rastreabilidade e consentimento explícito.
8. **Separar fatos, hipóteses e propostas.** Não apresentar exemplos de DDL como scripts prontos para produção.
9. **Alterações pequenas e reversíveis.** Cada etapa deve incluir escopo, impacto, testes e plano de reversão.
10. **Não executar ações destrutivas sem aprovação explícita.** Inclui DDL destrutivo, `DROP`, truncamentos, exclusão de arquivos, migrações em produção e alterações de infraestrutura.

## 4. Estrutura-alvo sugerida para o monorepo

**Proposta de arquitetura, ainda não aprovada arquivo a arquivo:**

```text
apps/
  web/             # Next.js existente, migrado gradualmente
  desktop/         # Tauri 2 + React + Rust
  worker/          # Processamento assíncrono
packages/
  contracts/       # Tipos e contratos compartilhados
  validation/      # Schemas de validação
  api-client/      # Cliente de API web/desktop
  ui/              # Componentes compartilháveis, quando fizer sentido
  shared/          # Utilitários isomórficos
infra/
  migrations/      # Preservar histórico existente de node-pg-migrate
  ...              # Infra atual adaptada gradualmente
docs/
  architecture/
  decisions/
```

A estrutura é **orientativa**: não mover imediatamente `pages/`, `app/`, `models/`, `infra/` ou `galene/`. Primeiro criar um mapa de dependências e identificar o menor passo seguro. Preferir **npm Workspaces** como primeira avaliação, considerando o `package-lock.json` atual; não introduzir pnpm ou Turborepo apenas por conveniência.

Domínios lógicos previstos: `identity`, `social`, `studios`, `marketplace`, `distribution`, `community`, `education` e `moderation`. São fronteiras de módulo propostas, não exigência de diretórios nem de serviços independentes.

## 5. Preservação dos dados e PostgreSQL

### Antes de qualquer migration estrutural

- Identificar ambiente, banco, schemas, tabelas, índices, constraints, FKs, triggers, views, extensões e histórico real de migrations.
- Verificar mecanismos de backup existentes, sem expor credenciais.
- Preparar backup consistente com `pg_dump --format=custom --no-owner --no-acl`, adaptando comando, permissões e destino ao ambiente real.
- Inspecionar o arquivo com `pg_restore --list` e **testar restauração em banco isolado** antes de operações de risco.
- Registrar snapshot de schema, contagens relevantes e verificações de integridade, evitando extrair dados pessoais desnecessariamente.
- Não presumir nomes nem tipos de PK/FK de usuários, estúdios e jogos.

### Política de migrations

- Preservar migrations históricas e sua ordem; **não renumerar nem reexecutar** migrations já aplicadas.
- Usar **expand-contract**: adicionar estruturas compatíveis, adaptar código, migrar/backfill com verificação e só remover estruturas antigas em etapa posterior, mediante aprovação.
- Não usar `prisma migrate`, `drizzle-kit` ou outro mecanismo paralelo.
- Não executar `migrations:repair-order` sem entender exatamente o efeito do script e obter aprovação.
- Projetar scripts idempotentes ou com condições de segurança quando apropriado; especificar estratégia de rollback e limitações.
- Não assumir que `migrations:up` é seguro em produção: confirmar ambiente, variáveis e conectividade antes de qualquer execução.

### Entidades de distribuição a estudar

O novo domínio pode exigir estruturas equivalentes a `game_builds`, `game_packages`, `desktop_devices`, `desktop_installations`, `game_downloads`, `uploads`, `scans`, `update_channels` e `outbox`. **São nomes conceituais**, não tabelas confirmadas. Considerar schema `distribution` se compatível com as convenções existentes; adaptar todas as FKs aos tipos reais do banco.

## 6. Identidade compartilhada entre web e desktop

- **Não duplicar** `users`, senhas, perfis ou contas de estúdios.
- Preservar o mecanismo de autenticação atual, incluindo hashing de senha, eventual pepper, sessões e políticas de segurança.
- Auditar autenticação e autorização existentes antes de introduzir novos fluxos.
- Para desktop, avaliar **OAuth 2.0 Authorization Code com PKCE** ou fluxo equivalente apropriado à arquitetura e ao provedor real de identidade.
- Evitar capturar senhas diretamente no aplicativo desktop quando for possível usar login seguro no navegador do sistema.
- Não copiar cookies de sessão web para o desktop nem armazenar tokens de longa duração em texto puro.
- Armazenar credenciais persistentes no mecanismo seguro disponibilizado pelo sistema operacional; planejar expiração, renovação e revogação.
- Aplicar autorização no servidor para operações sensíveis, downloads e acesso a recursos privados.
- Definir contratos de API compartilhados e versionamento compatível com clientes instalados.

## 7. Distribuição de jogos digitais

### Fluxo proposto

1. Estúdio autorizado cria ou atualiza um jogo no catálogo compartilhado.
2. Estúdio envia um build/pacote com metadados de versão, plataforma, arquitetura e canal.
3. Upload vai para armazenamento privado compatível com S3; disponibilização pública fica bloqueada durante processamento.
4. Worker valida formato, limites, integridade e hash **SHA-256**; realiza varredura antimalware e registra resultados.
5. Moderação e regras de publicação determinam se o build pode ser disponibilizado.
6. API autoriza o download e emite URL temporária/assinada para storage/CDN, sem expor credenciais de infraestrutura.
7. Cliente desktop verifica integridade e acompanha estado de download/instalação.
8. Eventos de lançamento e atualização podem alimentar o sistema social e notificações.

### Formatos e segurança

- **ZIP:** extração controlada para pasta isolada, com defesa contra path traversal/Zip Slip, symlinks indevidos, zip bombs e sobrescrita fora do destino.
- **Windows:** instaladores `.exe` e `.msi`, sujeitos a validação e confirmação explícita do usuário.
- **Linux:** considerar `.AppImage` e `.deb` quando apropriado; instalações devem exigir confirmação e respeitar o gerenciador/ambiente do sistema.
- **Nunca executar instaladores automaticamente** após download.
- Considerar assinatura de código, reputação, quarentena, logs de auditoria, bloqueio de builds reprovados e revogação de artefatos.
- Evitar confiar apenas em extensões de arquivo ou hashes informados pelo cliente.
- Tratar downloads grandes com retomada, falhas parciais, limites de disco e limpeza segura.

### Infraestrutura adicional sugerida

- Armazenamento de objetos **S3 compatível** + CDN.
- **Redis + BullMQ** para filas e worker, se a auditoria demonstrar necessidade e compatibilidade.
- Serviço/processo de varredura antimalware.
- Telemetria e trilha de auditoria para uploads, scans, publicação e downloads.

Esses componentes são **propostas**, não dependências já instaladas ou autorizadas para provisionamento.

## 8. Integração social e consistência

- Um jogo publicado deve continuar associado aos perfis e estúdios existentes.
- Eventos de publicação, atualização e moderação podem gerar feed, notificações ou atividades sociais.
- Preferir padrão **Transactional Outbox** no PostgreSQL com worker para publicação assíncrona.
- Uma falha de notificação/feed **não deve invalidar** a transação de publicação do jogo.
- Planejar idempotência, reprocessamento, ordenação quando necessária e observabilidade.
- Reutilizar regras atuais de moderação, permissões e relacionamentos em vez de duplicá-las.

## 9. Interface e experiência do usuário

- Marca **Jogos Social** consistente na web e no desktop.
- Visual **Hybrid**: superfícies escuras, contraste acessível e acentos vibrantes.
- Reutilizar componentes e padrões existentes quando possível; compartilhar UI apenas onde as diferenças de plataforma permitirem.
- Priorizar jornadas de descoberta de jogos, página de jogo, página de estúdio, biblioteca, downloads, atualizações e comunidade.
- Preservar acessibilidade, responsividade, estados de carregamento/erro e internacionalização futura.
- Não realizar rebranding global em massa antes de inventariar textos, URLs, SEO, assets, rotas, links e implicações de compatibilidade.

## 10. Plano incremental recomendado

**Fase 0 — Auditoria sem alterações**

- Ler README, `package.json`, lockfile, scripts, configs, CI/CD, Docker, deploy, testes, modelos, API, autenticação e todas as migrations.
- Mapear tabelas reais, entidades, relacionamentos, fluxo de login, autorização e catálogo.
- Identificar dependências de caminhos absolutos/relativos e de scripts de build/deploy.
- Produzir diagnóstico de riscos e decisões pendentes, citando caminhos de arquivo e trechos relevantes.

**Fase 1 — Base de integração e documentação**

- Registrar ADRs e contratos de integração.
- Criar testes de regressão para fluxos críticos ainda sem cobertura.
- Preparar plano de backup/restauração e ambientes de validação.
- Propor a menor mudança para habilitar workspaces sem quebrar a web.

**Fase 2 — Monorepo progressivo**

- Introduzir estrutura de workspaces, preservando comandos atuais.
- Migrar `web` somente após validação de imports, assets, Next.js, Docker, workflows, testes e deploy.
- Criar pacotes compartilhados conforme necessidades reais; evitar abstrações prematuras.

**Fase 3 — Domínio de distribuição**

- Criar migrations aditivas compatíveis com o schema real.
- Implementar contratos de API, permissões de estúdio, upload privado, processamento, hashes, scans e publicação moderada.
- Implementar worker e eventos de outbox quando o fluxo principal estiver definido.

**Fase 4 — Aplicativo desktop**

- Inicializar Tauri 2, React e Rust dentro do monorepo.
- Implementar autenticação segura, catálogo, biblioteca e download verificado.
- Implementar extração ZIP isolada e fluxos explícitos de instaladores.
- Validar Windows 10/11 e Linux, empacotamento, atualização e assinatura quando aplicável.

**Fase 5 — Consolidação e lançamento gradual**

- Rebranding controlado, testes ponta a ponta, observabilidade, migração de tráfego e rollout gradual.
- Medir falhas, segurança, integridade de dados e compatibilidade com clientes anteriores.

A conversa anterior discutiu um roadmap indicativo de **12 semanas**, mas esse prazo é **hipótese de planejamento**, não compromisso nem estimativa validada. Reestimar após auditoria.

## 11. Regras operacionais para o Codex

### Antes de editar

1. Verificar `git status`, branch e alterações locais; não sobrescrever trabalho não commitado.
2. Ler `README.md`, `CLAUDE.md` e instruções locais relevantes; identificar conflitos com este arquivo.
3. Inspecionar código real antes de afirmar comportamento.
4. Explicar arquivos afetados, riscos, testes e reversibilidade.
5. Para mudanças significativas de arquitetura, banco, autenticação, segurança ou deploy, **solicitar aprovação**.

### Durante a implementação

- Fazer alterações pequenas, com escopo bem definido.
- Preservar APIs e compatibilidade quando possível; sinalizar qualquer quebra proposta.
- Preferir bibliotecas já utilizadas; justificar novas dependências.
- Não introduzir serviços externos, cobranças ou infraestrutura de produção sem autorização.
- Não editar `.env` com segredos reais, nem registrar tokens, cookies, senhas, credenciais ou dados pessoais em logs/respostas.
- Se houver `.env.development` no repositório, verificar se está ignorado/versionado e relatar risco sem revelar valores; recomendar rotação apenas se houver exposição real.
- Não criar commits, abrir PRs, fazer push ou deploy sem solicitação explícita.
- Não executar migrations contra bancos compartilhados ou de produção sem confirmação do alvo e aprovação.

### Depois de editar

- Executar apenas os testes e comandos apropriados ao ambiente, informando comandos e resultados reais.
- Registrar o que mudou, o que não foi testado, riscos remanescentes e próximos passos.
- Não declarar sucesso de testes que não foram executados.
- Atualizar documentação e ADRs quando decisões arquiteturais forem aprovadas.

## 12. Primeira tarefa obrigatória do Codex

**Executar somente auditoria, sem alterações.**

Investigar prioritariamente:

1. `package.json`, `package-lock.json`, `next.config.js`, `jsconfig.json`, `jest.config.js` e scripts.
2. `infra/migrations/` e `infra/database.js`: esquema real, histórico e riscos de migration.
3. `models/` e `app/api/v1/`: entidades, contratos, autenticação e autorização.
4. `pages/`, `context/`, `components/` e `lib/`: fluxos atuais, dependências e estado.
5. `deploy/`, `infra/compose.yaml`, `Dockerfile` e `.github/workflows/`: build e deploy atuais.
6. `galene/`: dependências e personalizações que precisam ser preservadas.
7. `tests/`: cobertura e lacunas críticas.

**Entregáveis da auditoria:**

- Mapa verificável da arquitetura atual, com referências a arquivos.
- Inventário do banco de dados e migrations existentes, sem expor dados sensíveis.
- Diagrama textual dos fluxos de autenticação e principais entidades.
- Análise de riscos de monorepo, identidade compartilhada e distribuição.
- Proposta da **primeira mudança mínima e reversível**, com arquivos afetados e critérios de aceite.
- Lista curta de perguntas que realmente dependam de decisão do usuário.

**Pare após apresentar a auditoria. Não modifique arquivos nem execute migrations até aprovação.**

## 13. Pontos em aberto — não presumir decisões

- Nomes e tipos reais de tabelas, colunas, FKs e schemas.
- Arquitetura exata de sessão/autenticação, permissões e tokens existentes.
- Convenções reais para APIs e tipos compartilhados.
- Provedor de storage/CDN e antimalware, limites de upload e políticas de retenção.
- Modelo jurídico/comercial de distribuição e responsabilidade por conteúdo.
- Fluxo de instalação, atualização e remoção de jogos por plataforma.
- Escopo de rebranding de URLs, domínios e identidade visual.
- Critérios de lançamento, prioridades de MVP e cronograma real.

## 14. Critério geral de sucesso

A integração será bem-sucedida quando **Jogos Social** operar como produto único, preservando usuários, conteúdo, estúdios, catálogo e histórico do IndiesBrasil, enquanto adiciona distribuição segura de jogos e cliente desktop, sem interrupções evitáveis, perda de dados ou duplicação de identidade.
