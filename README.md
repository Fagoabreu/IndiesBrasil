# Jogos Social

Portal da comunidade de desenvolvedores indie brasileiros. Plataforma web com feed de posts, perfis de usuários, compartilhamento de projetos, sistema de comentários e muito mais.

---

## Funcionalidades

### Contas e perfis

- Criação de conta com e-mail, **ativação por token** e recuperação de senha; sessão segura por cookie.
- **Perfil público** por `@username` com foto, capa e biografia.
- **Currículo do membro**: formações, histórico profissional (com reordenação), profissões, ferramentas/softwares dominados e contatos (Discord, e-mail, redes sociais etc.).
- **Caderno de endereços** (endereços salvos) para agilizar pedidos na loja.
- **Seguir membros** e receber **notificações** de atividade.
- **Sistema de reputação**: pontos por ações positivas (criar posts, comentar, publicar obras, denúncias validadas), com limites diários — sinal de confiança e atividade, não gamificação.

### Comunidade / Social

- **Home** com vitrine de conteúdo em destaque, tags em alta e sugestões de quem seguir.
- **Posts** com texto e imagens, incorporação de conteúdo externo (YouTube, Vimeo, Twitch, Steam, Instagram etc.), **enquetes**, curtidas, comentários, compartilhamento por link, **embed público do post** e denúncia.
- **Mensagens diretas** entre membros e entre membro e estúdio, com histórico, contador de não lidas, silenciar (e lista das silenciadas) e denúncia da conversa. O estúdio **só responde**: quem inicia é sempre o membro. Na caixa do estúdio, qualquer membro lê e responde em nome dele — e a moderação guarda quem digitou cada mensagem.
- **Diretório de membros** com busca e filtros, incluindo o próprio perfil de quem está logado.

### Estúdios e obras

- **Página de estúdio** completa: logo/capa, pitch, membros com funções, contatos, press kit, obras, loja, streams e reuniões.
- Convites de participação no estúdio e **follow** de estúdios.
- **Relacionamentos entre estúdios** (parceiro, distribuidora, publicadora, incubadora, investidora etc.).
- Catálogos de **Jogos Digitais**, **Jogos de Mesa** e **Livros & Quadrinhos** com ficha completa, galeria de imagens, follow e reviews.
- **Autoclassificação indicativa** por questionário (ClassInd/ECA Digital — jogos) e sugestões para jogos de mesa, livros e quadrinhos, com selos de **monetização** (ECA Digital).
- **Leitor de livros e quadrinhos digitais** em PDF no navegador.

### Artigos e educação

- **Notícias** do cenário indie com comentários e verificação (fact-check).
- **Análises e reviews** de conteúdo em páginas dedicadas.
- **Cursos**: módulos e aulas em vídeo, inscrição, progresso, comentários por aula e avaliação.

### Agenda e eventos

- **Calendário de eventos** com filtro por tipo; criação/edição com banner; confirmação de presença (**RSVP**), convites e posts vinculados ao evento.

### Webconferência (Galene)

- **Reuniões agendadas** por estúdio com sala própria; participação de membros ou **convidados por código**; câmeras e **compartilhamento de tela** com layout em palco + faixa de miniaturas (várias telas dividem o topo em grade).

### Loja

- **Produtos digitais e físicos** por estúdio, com preço, galeria e prazo de entrega.
- **Pedidos** com quantidade, nota do comprador e endereço de entrega (salvo ou novo); acompanhamento de status e cancelamento.
- **E-mails automáticos** para comprador e estúdio (pedido recebido / status atualizado).

### Arquivos de jogo (builds)

- **Um slot por plataforma** (Windows, macOS, Linux, Android e pacote web) mais **um slot de demo**, cada um com teto de **1 GB**. Reenviar substitui o arquivo anterior do slot; o pacote web fica em 100 MB por rodar no navegador. O custo de **US$ 0,0185 por GB/mês** aparece para o estúdio.
- **Upload e download direto do bucket** (Cloudflare R2) por URL assinada: o servidor confirma o objeto e grava o tamanho real, mas nunca transporta o binário.
- **Download livre ou por licença**: arquivo `open` baixa para qualquer visitante; arquivo `entitled` exige licença (`game_entitlements`), concedida na mesma transação que marca o pedido como **Pago** e revogável.

### Streams ao vivo

- Agrega **canais Twitch e YouTube** dos estúdios com status ao vivo/offline, título, audiência e miniatura.
- **Página de assistir** por estúdio (`/streams/<estúdio>`) no estilo das plataformas de streaming: o player embutido grande com tela cheia, as informações da transmissão e as ações do canal, com a lista de outros canais ao lado. O endereço é o do estúdio, então ele continua o mesmo quando a transmissão troca de plataforma.
- As traduções de plataforma (rótulo, endereço público do canal, endereço do player embutido) ficam no registro único `lib/streams.js`. Uma plataforma nova — a Kick, por exemplo — entra como uma entrada nesse registro e a coluna do canal no banco; nenhuma tela precisa saber que ela existe. A plataforma própria do site (a webconferência em `apps/webconference/`) entra do mesmo jeito.

### Ferramentas

- **Gerador de QR Code**, **recorte de imagem** (crop), **visualizador/formatador XML e JSON**, **visualizador de HTML**, **visualizador de Markdown**, **conversão de imagens para PDF** e **compressão de vídeo**.

### Administração e moderação

- Cadastros base: **tipos de contato**, **ferramentas** e **profissões**.
- **Fila de denúncias** com resolução (impacta a reputação) e **moderação** de conteúdo.
- **Leitura de conversas denunciadas** (somente leitura, restrita a administradores) e **congelamento** de conversa: os dois lados continuam lendo o histórico, mas ninguém envia novas mensagens.
- **Página de status do servidor** (banco, API etc.).

### Plataforma

- **SEO**: meta tags, Open Graph/Twitter Cards, `sitemap.xml` e `robots.txt`.
- **Tema claro/escuro** por cookie.
- **Proxies de imagem e PDF** com proteção contra SSRF, **preview de links** e uploads via **Cloudinary**.

---

## Sumário

- [Funcionalidades](#funcionalidades)
- [Pré-requisitos](#pré-requisitos)
- [Rodando localmente](#rodando-localmente)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Comandos de desenvolvimento](#comandos-de-desenvolvimento)
- [Deploy em VPS Hostinger](#deploy-em-vps-hostinger)
- [GitHub Actions](#github-actions)
- [Variáveis de ambiente](#variáveis-de-ambiente)

---

## Pré-requisitos

Você precisa ter instalado na sua máquina:

| Ferramenta  | Versão | Como instalar                                      |
| ----------- | ------ | -------------------------------------------------- |
| **Node.js** | 24.x   | https://nodejs.org (use a versão LTS mais recente) |
| **Docker**  | 24+    | https://docs.docker.com/get-docker/                |
| **Git**     | 2.x    | https://git-scm.com/downloads                      |

Para verificar se tudo está instalado, abra um terminal e execute:

```bash
node --version   # Deve retornar v24.x.x
docker --version # Deve retornar 24.x.x ou superior
git --version    # Deve retornar 2.x.x ou superior
```

---

## Aplicações no repositório

- **Web e API** — Next.js em `apps/web`. Use os comandos da raiz para subir a infraestrutura e a aplicação. Os arquivos de ambiente continuam na raiz.
- **Desktop** — workspace React e Tauri em [apps/desktop](apps/desktop/README.md). Use `npm run desktop:dev` para abrir o aplicativo e `npm run desktop:dev:local` para testar login e catálogo contra a web local (o release gerado por `npm run desktop:build` fala sempre com `https://jogos.social.br`). A sessão do aplicativo fica no cofre do sistema, dura 8 horas e o token de acesso, de 1 hora, é renovado sozinho.
- **Videoconferência** — build e serviço do [Galene](apps/webconference/README.md) em `apps/webconference/`.

## Rodando localmente

Siga cada passo na ordem. Se algum comando falhar, volte e verifique o passo anterior.

### 1. Clone o repositório

```bash
git clone https://github.com/Fagoabreu/IndiesBrasil.git
cd Jogos Social
```

### 2. Configure as variáveis de ambiente

Crie um arquivo chamado `.env.development` na raiz do projeto com o seguinte conteúdo:

```bash
# App
PORT=3000
NEXT_PUBLIC_SITE_NAME="Jogos Social"
NEXT_PUBLIC_BASE_URL=localhost
NEXT_PUBLIC_SITE_URL=http://localhost:3000

# Segurança
PEPPER="3.14mentinha"

# Banco de dados (PostgreSQL)
POSTGRES_HOST=localhost
POSTGRES_DB=local_db
POSTGRES_PORT=5432
POSTGRES_USER=local_user
POSTGRES_PASSWORD=local_password
DATABASE_URL=postgres://local_user:local_password@localhost:5432/local_db
POSTGRES_CA_PATH=/etc/ssl/postgres/root.crt

# Email (Mailcatcher para desenvolvimento local)
EMAIL_HTTP_HOST=localhost
EMAIL_HTTP_PORT=1080
EMAIL_SMTP_HOST=localhost
EMAIL_SMTP_PORT=1025
EMAIL_SMTP_USER=
EMAIL_SMTP_PASSWORD=

# Storage dos arquivos de jogo (sem as R2_*, usa o disco local)
STORAGE_LOCAL_DIR=.storage
STORAGE_LOCAL_SECRET="troque-este-segredo-de-desenvolvimento"
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
```

> 💡 **O que é cada coisa?** `PEPPER` é uma string secreta usada para aumentar a segurança das senhas. `DATABASE_URL` é o endereço de conexão com o banco de dados. `EMAIL_SMTP_*` são as credenciais do servidor de email — no desenvolvimento local usamos o Mailcatcher, que não precisa de usuário nem senha. `STORAGE_LOCAL_*` só valem no driver local: o arquivo de jogo cai em `apps/web/.storage/` (fora do git) e a "URL assinada" é conferida pelo próprio Next. Preencher **as quatro** `R2_*` troca o driver para o bucket do Cloudflare R2 — não existe flag separada.

### 3. Instale as dependências

```bash
npm install
```

Este comando baixa todas as bibliotecas que o projeto precisa. Pode levar alguns minutos na primeira vez.

### 4. Suba a aplicação

```bash
npm run dev
```

Este comando faz três coisas automaticamente:

1. **Sobe os serviços** (PostgreSQL na porta `5432`, Mailcatcher nas portas
   `1025`/`1080` e o Galene da webconferência na porta `8000`) usando Docker
2. **Aguarda o banco de dados** ficar pronto para receber conexões
3. **Executa as migrações** (cria as tabelas no banco de dados)
4. **Inicia o Next.js** em modo desenvolvimento

### 5. Acesse a aplicação

| Serviço                     | Endereço                  |
| --------------------------- | ------------------------- |
| **Frontend**                | http://localhost:3000     |
| **API**                     | http://localhost:3000/api |
| **Emails (Mailcatcher)**    | http://localhost:1080     |
| **Webconferência (Galene)** | http://localhost:8000     |

Se tudo deu certo, você verá a página inicial do Jogos Social no navegador.

---

## Estrutura do projeto

```text
apps/
  web/              # Next.js, API v1, modelos, assets e testes
  desktop/          # Tauri, React e Rust
  webconference/    # Galene, serviço de videoconferência
infra/
  migrations/      # Histórico único do PostgreSQL
  compose.yaml     # Serviços locais
deploy/            # Compose e Nginx de produção
docs/              # Documentação do projeto
package.json       # Workspaces e comandos da raiz
```

---

## Comandos de desenvolvimento

| Comando                                       | O que faz                                                    |
| --------------------------------------------- | ------------------------------------------------------------ |
| `npm run dev`                                 | Sobe tudo (banco, email, Galene, app) em modo dev            |
| `npm run services:up`                         | Sobe os containers de desenvolvimento (banco, email, Galene) |
| `npm test`                                    | Roda os testes automatizados                                 |
| `npm run lint`                                | Verifica o código com ESLint                                 |
| `npm run lint:prettier:fix`                   | Formata o código automaticamente                             |
| `npm run migrations:create nome_da_migration` | Cria uma nova migration do banco                             |
| `npm run services:stop`                       | Para os containers Docker                                    |
| `npm run services:down`                       | Remove os containers Docker                                  |
| `npm run build`                               | Gera o build de produção                                     |

---

## Deploy em VPS Hostinger

O deploy é feito automaticamente via GitHub Actions com um **runner auto-hospedado** no VPS. Isso significa que não há SSH entre servidores — o próprio VPS puxa o código e faz o deploy.

### Parte 1: Preparar o VPS

Faça login no seu VPS Hostinger como root via SSH.

#### 1.1 Instalar Docker e Git

```bash
# Atualizar pacotes
apt update && apt upgrade -y

# Instalar Docker
curl -fsSL https://get.docker.com | sh
systemctl enable docker
systemctl start docker

# Instalar Docker Compose (plugin)
apt install -y docker-compose-plugin

# Verificar instalação
docker --version
docker compose version
```

> 💡 O VPS da Hostinger geralmente já vem com Git instalado. Verifique com `git --version`.

#### 1.2 Criar estrutura de diretórios

```bash
mkdir -p /var/www/indies/nginx /var/www/indies/certs
```

Estas são as pastas onde a aplicação vai morar no servidor:

| Pasta                    | Conteúdo                                                 |
| ------------------------ | -------------------------------------------------------- |
| `/var/www/indies/`       | Arquivo `.env.production`, `compose.yaml`, imagem Docker |
| `/var/www/indies/nginx/` | Configurações do Nginx (HTTP e HTTPS)                    |
| `/var/www/indies/certs/` | Certificados SSL                                         |

#### 1.3 Abrir portas no firewall

```bash
# Se estiver usando UFW
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable

# Verificar se as portas estão abertas
ufw status
```

As portas `80` (HTTP) e `443` (HTTPS) precisam estar acessíveis da internet.

#### 1.4 Configurar DNS

No painel da Hostinger (ou onde seu domínio estiver registrado), crie um registro A apontando seu domínio para o IP do VPS:

```
Tipo: A
Nome: @
Valor: 69.62.94.15  (substitua pelo IP do seu VPS)
TTL: 3600
```

> ⚠️ A propagação do DNS pode levar até 48 horas, mas geralmente leva de 5 a 30 minutos.

### Parte 2: Instalar o GitHub Actions Runner

O runner auto-hospedado é o que permite o deploy automático. Ele roda no próprio VPS e se conecta ao GitHub.

#### 2.1 Criar usuário para o runner

```bash
useradd -m -s /bin/bash github-runner
usermod -aG docker github-runner
```

> 💡 O runner **nunca** deve rodar como root por segurança. O grupo `docker` permite que ele execute containers.

#### 2.2 Baixar e configurar o runner

```bash
# Entrar como o usuário do runner
su - github-runner

# Baixar o runner
mkdir -p actions-runner && cd actions-runner
curl -o actions-runner.tar.gz -L \
  https://github.com/actions/runner/releases/download/v2.322.0/actions-runner-linux-x64-2.322.0.tar.gz
tar xzf actions-runner.tar.gz
```

Agora gere um token de autenticação:

1. Vá para GitHub → seu repositório → **Settings** → **Actions** → **Runners**
2. Clique em **New self-hosted runner**
3. Escolha **Linux** e copie apenas o token (não o comando inteiro)
4. Execute no VPS:

```bash
./config.sh --url https://github.com/Fagoabreu/IndiesBrasil --token TOKEN_AQUI
```

Quando perguntar o nome do runner, pressione Enter para aceitar o padrão.

#### 2.3 Instalar como serviço (inicia automaticamente após reboot)

```bash
exit  # Volta para root
cd /home/github-runner/actions-runner
sudo ./svc.sh install github-runner
sudo ./svc.sh start github-runner
```

#### 2.4 Verificar se está funcionando

```bash
sudo ./svc.sh status
# Deve mostrar: "Active: active (running)"
```

No GitHub, vá em **Settings → Actions → Runners**. Deve aparecer um runner com status verde "Idle".

#### 2.5 Dar permissão de escrita nas pastas do deploy

```bash
chown -R github-runner:github-runner /var/www/indies
```

### Parte 3: Configurar variáveis de produção no GitHub

Vá para o GitHub: **Settings → Secrets and variables → Actions**.

#### Variáveis de ambiente (`Variables`)

| Nome                      | Valor                                    | Exemplo                                                    |
| ------------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `CERTBOT_DOMAIN`          | Seus domínios (separados por vírgula)    | `jogos.social.br,meet.jogos.social.br,www.jogos.social.br` |
| `CERTBOT_EMAIL`           | Email para notificações do Let's Encrypt | `seu@email.com`                                            |
| `NEXT_PUBLIC_SITE_NAME`   | Nome do site                             | `Jogos Social`                                             |
| `NEXT_PUBLIC_BASE_URL`    | Domínio principal                        | `jogos.social.br`                                          |
| `NEXT_PUBLIC_SITE_URL`    | URL completa                             | `https://jogos.social.br`                                  |
| `POSTGRES_HOST`           | Host do banco                            | `postgres`                                                 |
| `POSTGRES_PORT`           | Porta do banco                           | `5432`                                                     |
| `POSTGRES_DB`             | Nome do banco                            | `indies_prod`                                              |
| `POSTGRES_USER`           | Usuário do banco                         | `indies_user`                                              |
| `POSTGRES_CA_PATH`        | Caminho do certificado CA                | `/etc/ssl/postgres/root.crt`                               |
| `EMAIL_SMTP_HOST`         | Servidor SMTP                            | `smtp.seuprovedor.com`                                     |
| `EMAIL_SMTP_PORT`         | Porta SMTP                               | `587`                                                      |
| `EMAIL_SMTP_USER`         | Usuário SMTP                             | `seu@email.com`                                            |
| `CLOUDINARY_CLOUD_NAME`   | Cloudinary cloud name                    | `seu-cloud`                                                |
| `FILE_UPLOAD_BASE_FOLDER` | Pasta de uploads                         | `/tmp/indies-uploads`                                      |
| `MEET_URL`                | Base pública do Galene (produção)        | `wss://meet.jogos.social.br`                               |

#### Segredos (`Secrets`)

| Nome                    | Descrição                                |
| ----------------------- | ---------------------------------------- |
| `PEPPER`                | String secreta para hash de senhas       |
| `POSTGRES_PASSWORD`     | Senha do banco de dados                  |
| `EMAIL_SMTP_PASSWORD`   | Senha do servidor SMTP                   |
| `CLOUDINARY_API_KEY`    | Chave da API do Cloudinary               |
| `CLOUDINARY_API_SECRET` | Segredo da API do Cloudinary             |
| `TWITCH_CLIENT_ID`      | Client ID da API da Twitch               |
| `TWITCH_CLIENT_SECRET`  | Client Secret da API da Twitch           |
| `YOUTUBE_API_KEY`       | Chave da API do YouTube                  |
| `GALENE_AUTH_SECRET`    | Chave HS256 (assinatura dos JWTs Galene) |

### Parte 4: Primeiro deploy

Agora que tudo está configurado, faça um push para a branch `main`:

```bash
git add .
git commit -m "chore: deploy initial"
git push origin main
```

O deploy será executado automaticamente. Você pode acompanhar em: **GitHub → Actions → Deploy Jogos Social**.

#### 4.1 Emitir certificado SSL (executar UMA VEZ após o primeiro deploy)

Vá para **GitHub → Actions → Deploy Infra (Manual)** → **Run workflow** e digite `DEPLOY` no campo de confirmação.

Isso irá:

- Solicitar o certificado SSL via Let's Encrypt (Certbot)
- Configurar o Nginx para servir HTTPS
- Seu site estará acessível em `https://seudominio.com.br`

#### 4.2 Verificar o deploy

Acesse seu domínio no navegador:

```
https://seudominio.com.br
```

Para verificar os containers que estão rodando no servidor:

```bash
docker ps
```

Você deve ver 5 containers: `postgres`, `indies-app`, `galene`, `nginx` e `certbot`.

#### 4.3 Acessar o banco de produção (túnel SSH)

O Postgres **não** fica aberto na internet: a única porta publicada é `127.0.0.1:5432`, aceita somente por processos do próprio servidor. O acesso de fora é por túnel SSH.

No DBeaver (ou outro cliente), na aba **SSH**:

| Campo                    | Valor                                       |
| ------------------------ | ------------------------------------------- |
| Host/IP                  | `SEU_DOMINIO` — porta `22`                  |
| Autenticação             | chave pública (`~/.ssh/id_rsa`)             |
| **Host remoto**          | **`127.0.0.1`**                             |
| **Porta remota**         | `5432`                                      |
| Host local / porta local | `127.0.0.1` / `5433` (qualquer porta livre) |

Na aba **Principal**, use `localhost:5433` com o banco e o usuário de `POSTGRES_DB`/`POSTGRES_USER`.

> **Não use o IP do container** (`172.18.0.x`) como host remoto. Ele é atribuído pelo Docker na criação e muda quando outro container é recriado no deploy — o túnel passa a encaminhar para um endereço sem Postgres e o cliente mostra `EOFException`, como se o túnel tivesse parado de funcionar. `127.0.0.1` é o host, não o container, então não muda.

Alternativa sem abrir porta nenhuma: `docker exec -it postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`.

---

## GitHub Actions

O projeto tem 5 workflows configurados:

| Workflow                              | Quando executa                | O que faz                                        |
| ------------------------------------- | ----------------------------- | ------------------------------------------------ |
| **Deploy** (`deploy.yml`)             | Push na `main`                | Builda a imagem Docker e sobe a aplicação        |
| **Deploy Infra** (`deploy-infra.yml`) | Manual                        | Provisiona certificado SSL e sobe nginx/postgres |
| **Renew SSL** (`renew-ssl.yml`)       | Todo dia às 3h                | Renova o certificado SSL automaticamente         |
| **Linting** (`linting.yaml`)          | Pull request                  | ESLint + Prettier + CommitLint                   |
| **Tests** (`tests.yaml`)              | Pull request e push na `main` | Testes automatizados com Jest                    |

Todos os workflows de deploy (`deploy.yml`, `deploy-infra.yml`, `renew-ssl.yml`) rodam no **runner auto-hospedado** — os comandos são executados diretamente no VPS, sem SSH.

---

## Variáveis de ambiente

### `.env.development` (desenvolvimento local)

```bash
PORT=3000
NEXT_PUBLIC_SITE_NAME="Jogos Social"
NEXT_PUBLIC_BASE_URL=localhost
NEXT_PUBLIC_SITE_URL=http://localhost:3000
PEPPER="uma-string-secreta"
POSTGRES_HOST=localhost
POSTGRES_DB=local_db
POSTGRES_PORT=5432
POSTGRES_USER=local_user
POSTGRES_PASSWORD=local_password
DATABASE_URL=postgres://local_user:local_password@localhost:5432/local_db
POSTGRES_CA_PATH=/etc/ssl/postgres/root.crt
EMAIL_HTTP_HOST=localhost
EMAIL_HTTP_PORT=1080
EMAIL_SMTP_HOST=localhost
EMAIL_SMTP_PORT=1025
EMAIL_SMTP_USER=
EMAIL_SMTP_PASSWORD=
STORAGE_LOCAL_DIR=.storage
STORAGE_LOCAL_SECRET="uma-string-secreta"
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
```

> 💡 No desenvolvimento local, `EMAIL_SMTP_USER` e `EMAIL_SMTP_PASSWORD` podem ficar vazios porque o Mailcatcher não exige autenticação.
>
> 📦 **Arquivos de jogo:** com `R2_*` vazio o binário fica em `apps/web/.storage/` (fora do git) e as URLs são assinadas com `STORAGE_LOCAL_SECRET`. Em produção, preencha as **quatro** variáveis `R2_*` — o driver passa a ser o Cloudflare R2 e o navegador envia e baixa direto do bucket, sem o servidor tocar no arquivo.
>
> 🖥️ **Webconferência:** o Galene é provisionado pelo próprio `infra/compose.yaml`
> (porta `8000`) e não exige variáveis extras em dev — `lib/galene.js` usa
> `MEET_URL=ws://localhost:8000` e uma chave de desenvolvimento fixa. Para
> apontar para outro servidor, defina `MEET_URL` e `GALENE_AUTH_SECRET`.

### `.env.production` (produção — gerado automaticamente pelo CI)

Este arquivo é gerado pelo GitHub Actions no momento do deploy usando os valores de **Variables** e **Secrets** configurados no repositório. Você **não precisa criá-lo manualmente**.

---

## Tecnologias

- **Next.js 16** (Pages Router) + React 19
- **PostgreSQL** com node-pg-migrate
- **Primer React** (design system do GitHub)
- **Docker** + Docker Compose
- **Nginx** (proxy reverso)
- **Certbot** (certificados SSL via Let's Encrypt)
- **Galene** (SFU de webconferência, sem IA no servidor)
- **Cloudinary** (upload de imagens)
- **Cloudflare R2** (arquivos de jogo, via URL assinada; disco local em dev e nos testes)
- **GitHub Actions** (CI/CD com runner auto-hospedado)

---

## Licença

MIT © Fabio Gomes de Abreu
