# Roadmap — Jogos Social (2025 → 2029)

Plano de evolução da plataforma em cinco fases. Cada fase entrega algo utilizável por si mesmo: nada aqui depende de a seguinte existir.

> Status conferido no código em 05/12/2026. Para o retrato do que já está no ar, ver [funcionalidades.md](./funcionalidades.md) — este arquivo fala do que vem depois. O único item aberto da fase atual está detalhado em [verificacao-de-membros.md](./verificacao-de-membros.md).

---

## Como ler

- **Fases são cumulativas.** A fase 3 não substitui a 2; ela acrescenta.
- **O ano é janela, não promessa.** Serve para ordenar prioridade, não para anunciar data.
- **Status**: ✅ pronto · 🟡 parcial (base existe, falta o essencial) · ⬜ planejado.
- **Cada fase tem um critério de saída.** Sem isso a fase vira lista de desejos: o critério é o que autoriza dizer "acabou" e passar para a próxima.

## Visão geral

| Fase | Ano  | Tema                         | Estado                                                         |
| ---- | ---- | ---------------------------- | -------------------------------------------------------------- |
| 1    | 2025 | Infraestrutura               | ✅ concluída                                                   |
| 2    | 2026 | Rede social                  | 🟡 em andamento                                                |
| 3    | 2027 | Armazenamento e distribuição | 🟡 em andamento (jams, builds, player web e publicação por CI) |
| 4    | 2028 | Gestão de projetos           | ⬜ planejado                                                   |
| 5    | 2029 | Loja                         | 🟡 base pronta, vendas desligadas                              |

---

## Fase 1 — 2025: Infraestrutura ✅

Objetivo: existir de pé, com dado guardado, seguro e testado. Sem esta fase, todo o resto é protótipo.

| Item                                  | O que foi feito                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **APIs de frontend e backend**        | Next.js (Pages Router) + `next-connect`; rotas em `pages/api/v1/**` e `app/api/v1/**`, com autorização por feature em middleware                 |
| **Armazenamento de informações**      | PostgreSQL com `node-pg-migrate` (migrations versionadas e reversíveis); imagens e PDFs no Cloudinary                                            |
| **Segurança de dados**                | Features por usuário, sessão guardando o hash SHA-256 do token, rate limit por rota, sanitização de HTML, `safeFetch` contra SSRF e CSP no nginx |
| **Configuração de rede e containers** | `docker compose` (Postgres, Mailcatcher, Galene, nginx) com volumes e healthcheck                                                                |
| **Hospedagem**                        | VPS com nginx + HTTPS e host canônico único (`jogos.social.br`; `www` e `http` respondem 301)                                                    |
| **Testes unitários**                  | 536 testes unitários e suíte de integração por rota — a maior parte dos arquivos do repositório é teste                                          |
| **Desenvolvimento de utilitários**    | Sete ferramentas públicas que rodam no navegador (Markdown, HTML, recorte de imagem, imagens para PDF, OCR, QR Code, compressão de vídeo)        |
| **Automação do projeto**              | Scripts de auditoria (`audit-image-presets`, `audit-css-modules`, `repair-migration-order`, `sync-ffmpeg-core`), husky, commitizen e CI          |

**Critério de saída:** `npm run dev` sobe do zero numa máquina limpa, com migrations aplicadas, testes verdes e deploy reproduzível.

---

## Fase 2 — 2026: Rede social 🟡

Objetivo: virar a comunidade onde o desenvolvedor indie brasileiro se apresenta, publica e encontra estúdio.

| Item                                                                                     | Estado | O que existe hoje                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rede social** (posts, membros, cadastro, ativação, pontuações, tags, compartilhamento) | ✅     | Cadastro com ativação por e-mail, perfil público, reputação, tags e compartilhamento com card de OG por conteúdo                                                                                                                                                                                                                               |
| **Interações** (enquetes, curtir, comentar, integrações)                                 | ✅     | Enquetes em post, curtidas, comentários com resposta, embed de YouTube/Twitch/Instagram/Steam e cartão de prévia de link                                                                                                                                                                                                                       |
| **Currículo e press kit**                                                                | ✅     | Currículo imprimível por membro, press kit por obra nos três catálogos e press kit do estúdio                                                                                                                                                                                                                                                  |
| **Foco em estúdios**                                                                     | ✅     | Estúdios com papéis e hierarquia, jogos, jogos de mesa, livros/quadrinhos, assets, stream ao vivo e catálogo de serviços prestados                                                                                                                                                                                                             |
| **Classificação indicativa e de IA**                                                     | ✅     | Questionário alinhado ao ClassInd e ao ECA Digital, selos de monetização e faixas de uso de IA (0 a 5)                                                                                                                                                                                                                                         |
| **Videoconferência de estúdios**                                                         | ✅     | Galene por estúdio, sala por reunião, JWT com escopo de estúdio e encerramento com expulsão                                                                                                                                                                                                                                                    |
| **Notícias, avaliações e aulas**                                                         | ✅     | Notícias com checagem, análises de jogo/jogo de mesa/livro/asset e cursos com aula em PDF                                                                                                                                                                                                                                                      |
| **Moderação, sugestões e denúncias**                                                     | ✅     | Fila de denúncias, moderação por tipo de alvo, bloqueio aplicado em listagem/detalhe/sitemap/download e filas de sugestão de profissão, serviço e gênero                                                                                                                                                                                       |
| **Verificação de estúdio**                                                               | 🟢     | Dois selos com nomes próprios: **CNPJ conferido** (pedido pelo estúdio, fila em `/admin/verificacoes`, revogação com motivo, prazo de 12 meses) e **Domínio verificado** (desafio `TXT` em `_jogosocial.<domínio>`, conferência automática, prazo de 6 meses); ambos na ficha, no press kit e no card. Falta só a verificação de pessoa física |
| **Verificação de pessoa física**                                                         | ⏳     | Só pela porta da gov.br — documento de identificação é dado de risco alto sob a LGPD e não entra na plataforma                                                                                                                                                                                                                                 |

**Sobre "verificação de membros":** a decisão de produto foi tomada e está em [verificacao-de-membros.md](./verificacao-de-membros.md) — dois selos com nomes distintos (**CNPJ conferido** e **Domínio verificado**), nenhum guardando documento. Os dois estão implementados; `evidence` é comparado com o dado **atual** do estúdio, então trocar o CNPJ ou o site derruba o selo na hora.

**Atenção ao calendário:** 2026 está no fim. O que resta da fase é a verificação de pessoa física, que só faz sentido pela porta da gov.br, nunca por documento.

**Critério de saída:** um desenvolvedor que nunca ouviu falar do site consegue se cadastrar, publicar o próprio jogo, conversar com um estúdio e receber uma proposta de serviço sem sair da plataforma.

---

## Fase 3 — 2027: Armazenamento e distribuição 🟡

Objetivo: parar de ser catálogo e passar a hospedar. É a fase mais cara e a que muda a natureza do projeto: hoje o site **não hospeda** o asset — `assets.external_url` aponta para itch.io, Kenney, OpenGameArt e afins, justamente para não pagar banda de terceiros.

> **Começou pelo item que não dependia da decisão de storage.** Game jams não hospedam arquivo: inscrevem um jogo que já está no catálogo, recebem votos e publicam ranking. Foi o único item da fase que podia sair sem escolher fornecedor de banda — e o que a comunidade usa antes de precisar de download.

> **Depois veio o binário, já com o fornecedor escolhido.** `game_builds` guarda o metadado e `game_entitlements` guarda o direito — o arquivo em si nunca passa pelo servidor: o navegador envia e baixa direto do bucket por URL assinada, e o driver local só existe para `npm run dev` e para a suíte de integração. O binário também já pode ser retirado do ar: `game_build` virou tipo de alvo da moderação, e o bloqueio derruba o arquivo da lista e do download sem apagar o objeto no bucket.

> **E o pacote `web` fechou a trilha que faltava.** Jogar no navegador não é baixar: o jogo precisa de uma URL por arquivo (`index.html`, o `.js` do motor, o `.wasm`, o atlas). Na confirmação do envio o zip é **aberto no servidor** e cada arquivo vira um objeto no storage, com um manifesto ao lado dizendo qual é a entrada (`lib/gamePlay.js`); o player serve um arquivo por requisição a partir do manifesto — caminho fora dele não existe, então `../` não é caso especial. O `iframe` roda com `sandbox` e **sem** `allow-same-origin`: o build não lê cookie, não alcança a sessão de quem joga e não conversa com a API. Como origem opaca não manda credencial, a autorização de cada arquivo vai assinada **no caminho** da URL (`lib/playToken.js`), herdada pelos caminhos relativos do HTML. O bloqueio da moderação é reconferido a cada arquivo: token vale duas horas, e takedown não espera bilhete expirar.

> **A esteira entrou sem furar o desenho.** Publicar por CI parecia exigir o contrário do que a fase decidiu: o servidor baixaria o artefato da release e o reenviaria ao bucket. Não foi preciso. O jogo ganhou um **token de build** (`game_build_tokens`): a esteira manda `Authorization: Bearer` nas mesmas três rotas do envio manual e os bytes continuam indo do runner direto ao storage. O segredo é um por jogo, gravado em hash, revogável, com `last_used_at` para a tela dizer se o CI ainda fala com a gente — e **não** apaga arquivo nem emite outro token: vazou, publica; não destrói o histórico. `source_tag` e `source_commit` guardam de onde o arquivo veio, sem o servidor tentar conferir contra o Git.

| Item                                                                                                                 | Nota de partida                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Custo de storage** (Amazon S3, alternativa nacional ou hospedagem própria) e teto de arquivo de post acima de 5 MB | 🟢 Escolhido: **Cloudflare R2**, que não cobra egress — a banda de saída sai da conta e o risco de o sucesso custar caro deixa de ser financeiro. O que continua pago é o armazenamento por GB/mês, e por isso o espaço é **um slot de 1 GB por plataforma + um de demo** (100 MB no pacote web), com reenvio que substitui o anterior: o pior caso por jogo fica previsível e o custo de **US$ 0,0185 por GB/mês** aparece para o estúdio. Falta o teto de arquivo de post acima de 5 MB, que hoje depende do Cloudinary                                                                                                                                                                                                                                                                                                                                |
| **Armazenamento de jogos** — rodar no navegador ou guardar o instalador/executável                                   | ✅ As duas trilhas saíram. **Binário**: plataforma, arquivo e download em `/api/v1/games/[slug]/builds`, regras em `lib/gameBuilds.js`, objeto no bucket — e o servidor não toca no arquivo, o navegador envia e baixa direto por URL assinada. **Web**: `/jogos/[slug]/jogar?build=<id>` roda o pacote `web` em `iframe` com sandbox, servido arquivo por arquivo a partir do manifesto gravado na confirmação. As duas respeitam a mesma licença e o mesmo bloqueio da moderação                                                                                                                                                                                                          |
| **Game jams** com integração com a agenda e postagens                                                                | ✅ O sistema saiu: jam é o sistema de um evento `game_jam` (tema, regras e três prazos), com inscrição por quem administra o jogo, **um voto por pessoa** (troca o voto, sem auto-voto) e ranking com empate dividindo o lugar — contagem só depois do fecho. `/game-jams`, `/game-jams/[slug]` e `/game-jams/nova?event=`. O **resultado vira post no feed**: quem organiza publica (`POST /api/v1/game-jams/[slug]/results`) e o texto é montado do ranking — pódio, totais e link —, com um anúncio por jam                                                                                                                                                                              |
| **Integração Git / deploy automático** de demos e executáveis                                                        | ✅ O caminho escolhido **não move bytes**: o repositório recebe um **token de build por jogo** (`game_build_tokens`, hash SHA-256, um ativo por jogo, `last_used_at`) e a esteira usa `Authorization: Bearer` nas mesmas rotas do envio manual — `POST .../builds`, `PUT` assinado e `confirm` —, com `source_tag`/`source_commit` gravados como procedência. O token não apaga arquivo nem emite outro token, e morre junto com o acesso de quem o emitiu. Workflow em `docs/ci/github-actions-build.yml`. Descartados: webhook de `release` (o servidor baixaria e reenviaria o asset, furando o desenho de banda) e GitHub App/OAuth (custo de infraestrutura alto demais para o escopo) |
| **Storage do jogo final** (jogos gratuitos)                                                                          | 🟢 Jogo gratuito já tem onde morar: `access = open` baixa sem licença, com contador de downloads e link assinado de vida curta. Falta a política escrita de remoção antes de abrir para qualquer conta — a **retirada do ar** já existe: denúncia e bloqueio de `game_build` derrubam o arquivo da lista e do download sem apagar o objeto                                                                                                                                                                                                                                                                                                                                                  |
| **Direito de download do comprador** (entitlement)                                                                   | ✅ Saiu: `game_entitlements` guarda uma linha por pessoa e jogo, concedida **na mesma transação** que grava `store_orders.status = paid` — não existe estado "pago sem licença". Revogar preenche `revoked_at` em vez de apagar, e o download restrito consulta a licença, nunca o preço da loja                                                                                                                                                                                                                                                                                                                                                                                            |
| **Área de divulgação de crowdfunding**                                                                               | Vitrine de campanha em andamento, com link externo e prazo — não é gateway de pagamento                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Financiamento da rede social** (sustentável, sem foco no lucro)                                                    | Definir o modelo antes de crescer: doação recorrente, apoio de estúdios, edital ou serviço pago. Muda o que a fase 5 pode ser                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

**O que o primeiro upload de binário deixou em aberto:**

- **Custo de armazenamento, não de banda.** Com R2 o egress sai da conta, mas o GB guardado é pago todo mês e o arquivo publicado fica lá indefinidamente: o teto por obra (um slot de até 1 GB por plataforma + um de demo) é o que mantém a conta previsível — falta medir o custo real do primeiro mês.
- **Moderação de executável** é diferente de moderação de texto: malware, licença de conteúdo de terceiro e DMCA exigem política escrita e um canal de remoção. A **mecânica** já saiu — denúncia e bloqueio de `game_build`, com o objeto preservado no bucket e revogação que devolve o arquivo —, mas mecânica não é política: falta o texto e o canal público para quem detém os direitos.
- **O player web paga banda que o download não paga.** O binário sai do bucket direto para o navegador; o jogo no `iframe` passa pelo app, porque um zip não tem URL por arquivo. Isso é aceitável com o teto de 100 MB por pacote e um jogo por sessão, mas o número a acompanhar é o de partidas, não o de downloads — se o player virar o caminho principal, a saída é servir o pacote extraído direto do bucket com URL assinada por arquivo.
- **Save dentro do jogo não sobrevive ao `sandbox`.** Sem `allow-same-origin` não há `localStorage` nem `IndexedDB`: um jogo que salva progresso só no navegador perde tudo entre sessões. A decisão foi consciente (a alternativa é dar ao build a origem da plataforma), mas o estúdio precisa saber — e a saída definitiva é um serviço de save por conta, que ainda não existe.
- **Backup e retenção**: hoje o dado de texto está num único Postgres. Guardar binário sem política de backup é pior que não guardar.

**Critério de saída:** um jogo publicado na plataforma pode ser baixado **ou jogado no navegador** sem sair do site, com custo por obra conhecido e plano de remoção em caso de denúncia. As duas primeiras partes estão de pé (download por URL assinada e player em `iframe` com sandbox); o que falta do critério é o **plano de remoção escrito** — a mecânica de takedown existe, a política não.

---

## Fase 4 — 2028: Gestão de projetos ⬜

Objetivo: acompanhar o projeto, não só divulgá-lo. Referências de mercado: Notion e ClickUp. Hoje o estúdio já tem equipe, papéis, reuniões, agenda e notificações — o que falta é o **documento** e o **fluxo de aprovação**.

| Item                                                   | Nota de partida                                                                                                             |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| **GDD** (Game Design Document)                         | Documento longo, com seções e histórico de versão                                                                           |
| **TDD** (Technical Design Document)                    | Mesma estrutura, com dono por seção — o papel do membro no estúdio já existe                                                |
| **Bíblia da História** (Story Bible)                   | Personagens, locais e cronologia com referência cruzada                                                                     |
| **Cronograma / Gantt**                                 | Tarefas com prazo, responsável e dependência, ligadas às entregas                                                           |
| **SGDD** (GDD resumido)                                | Versão de uma página para apresentar a terceiros — reaproveita o formato do press kit                                       |
| **Fluxo de desenvolvimento com entregas e aprovações** | Estados de entrega (rascunho → em revisão → aprovado) com notificação, no mesmo padrão de `org_notifications` que já existe |
| **Estágio**                                            | Vínculo de estudante com o estúdio, com escopo e duração                                                                    |

**Alavancas que já existem e devem ser reaproveitadas em vez de recriadas:**

- `lib/markdown.js` e `/ferramentas/mdviewer` já renderizam Markdown com sanitização — GDD em Markdown sai quase de graça e continua editável fora do site.
- Os papéis do estúdio (`org_members` / `org_roles`) já respondem "quem pode aprovar".
- O `PrintBar` do press kit e do currículo já resolve "exportar para PDF".
- A agenda e as reuniões já existem: cronograma é a mesma pergunta ("o que acontece quando") num formato diferente.

**Critério de saída:** um estúdio de três pessoas conduz um projeto inteiro na plataforma — documento, tarefa, entrega e aprovação — sem exportar para outra ferramenta.

---

## Fase 5 — 2029: Loja 🟡

Objetivo: vender. A base já está construída e **desligada de propósito**: `STORE_SALES_ENABLED` (`lib/store-constants.js`) bloqueia o pedido no servidor e mostra o aviso em `/loja`. Não é código faltando — é decisão de produto esperando o resto.

| Item                                                        | Estado | Nota                                                                                                                                                                              |
| ----------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Indicar produtos na loja do estúdio**                     | 🟡     | `/estudios/[slug]/loja` e `store_products` existem, com elegibilidade do estúdio (CNPJ válido, endereço e contato)                                                                |
| **Pedido de compra e direcionamento para o estúdio**        | 🟡     | O pedido é registrado e conduzido pelo estúdio; não há checkout                                                                                                                   |
| **Acompanhamento de pedido**                                | 🟡     | `/loja/pedidos` lista o pedido; falta status por etapa com notificação                                                                                                            |
| **Biblioteca de compras no aplicativo**                     | ⬜     | Jogos comprados na loja, com instalador para a máquina, ao lado dos jogos seguidos e cursos em `/api/v1/desktop/library`. Depende do entitlement da fase 3 e do arquivo hospedado |
| **Integração com meios de pagamento** (Pix, boleto, cartão) | ⬜     | Não existe. É o item que autoriza ligar a flag                                                                                                                                    |
| **Conformidade fiscal**                                     | ⬜     | Não existe. É o item que decide se a plataforma **intermedia** ou apenas **indica**                                                                                               |

**A decisão que muda tudo: intermediar ou indicar.**

- **Indicar** (vitrine): a plataforma mostra o produto e leva a pessoa a comprar no site do estúdio. Sem split, sem nota fiscal da plataforma, sem chargeback. Muito mais barato — e é o que o código faz hoje.
- **Intermediar**: a plataforma recebe e repassa. Aí entram emissão de nota, retenção tributária, split, estorno, direito de arrependimento de 7 dias do CDC e contabilidade mensal. É um produto novo, não uma feature.

Recomendação: lançar a fase 5 como **vitrine com pedido registrado** (ligar a flag no modelo atual) e tratar pagamento como um marco separado, só depois de a operação de pedido estar rodando.

**Critério de saída:** um estúdio recebe um pedido e o comprador consegue acompanhá-lo até a entrega, com o modelo fiscal escrito e em dia.

---

## Decisões em aberto (uma por fase)

Cada fase tem **uma** decisão que trava as outras. Adiar essas decisões é o que faz roadmap virar lista.

| Fase | Decisão que destrava a fase                                                                     |
| ---- | ----------------------------------------------------------------------------------------------- |
| 2    | Qual é o critério de "membro verificado": documento, domínio ou CNPJ?                           |
| 3    | Onde o arquivo mora (nuvem estrangeira, nacional ou própria) e quanto se aceita pagar por banda |
| 4    | Documento nasce e morre na plataforma ou é espelho de um repositório?                           |
| 5    | A plataforma intermedeia a venda ou apenas indica?                                              |

## O que este roadmap não promete

- **Data de entrega.** O ano indica ordem de prioridade.
- **Que a fase anterior esteja 100% pronta.** A verificação de membros, por exemplo, pode atravessar 2026/2027 sem travar o resto.
- **Tempo real.** Mensagens e notificações continuam por consulta; tempo real não está em nenhuma fase.
- **App nativo de loja.** Existe um cliente desktop (Tauri, em `apps/desktop`) que é a web numa janela; aplicativo para celular e publicação em App Store/Play Store não estão em nenhuma fase.
