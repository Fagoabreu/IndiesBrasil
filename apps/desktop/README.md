# Jogos Social Desktop

O cliente desktop está em `apps/desktop`. A aplicação web e a API Next.js rodam em `apps/web`. O Galene tem build próprio em `apps/webconference/`.

Na raiz, instale as dependências com `npm ci`. Com os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) instalados, rode `npm run desktop:dev` para abrir a janela desktop. Use `npm run desktop:build` para gerar o executável local. A configuração desta etapa gera o binário sem instaladores.

Para desenvolvimento da interface no navegador, rode `npm run dev -w @jogos-social/desktop` e abra `http://127.0.0.1:1420`. Para compilar apenas a interface, rode `npm run build -w @jogos-social/desktop`.

O catálogo consulta os endpoints públicos de jogos e estúdios em `https://jogos.social.br`. O desktop faz as consultas pelo comando Rust com destinos fixos. O Vite fornece um proxy durante a prévia no navegador.

## Produção ou local: quem decide o endereço

O endereço da aplicação web vem de `desktop_auth::origin()` em `src-tauri/src/desktop_auth.rs`, e a regra é fechada:

| Build                                       | `JOGOS_SOCIAL_DESKTOP_LOCAL=1` | Endereço usado            |
| ------------------------------------------- | ------------------------------ | ------------------------- |
| `desktop:dev` / `desktop:dev:local` (debug) | definida                       | `http://127.0.0.1:3000`   |
| debug                                       | ausente                        | `https://jogos.social.br` |
| `desktop:build` (release)                   | qualquer valor                 | `https://jogos.social.br` |

Release **nunca** aponta para localhost, mesmo com a variável definida: ela pode ser posta por um atalho ou script de instalação, e não deve poder desviar o token de acesso para outro servidor. O teste está em `only_a_debug_build_can_point_at_the_local_app` (`cargo test`).

Daí a divisão de tarefas: **empacotamento** se valida com `npm run desktop:build`; **login** se valida com `npm run desktop:dev:local`, porque `POST /api/v1/desktop/session` e `/desktop/autorizar` precisam existir no servidor que o aplicativo consulta — e em produção essas rotas só existem depois do deploy.

## Testar o login contra a web local

1. `npm run dev` na raiz — sobe a web em `http://127.0.0.1:3000` (Docker, migrations e Next).
2. `npm run desktop:dev:local` — abre a janela do Tauri em modo desenvolvimento já com `JOGOS_SOCIAL_DESKTOP_LOCAL=1`.
3. Clique em "Entrar": o navegador abre `http://127.0.0.1:3000/desktop/autorizar`. Sem sessão, a página manda para `/login` e volta para a autorização depois do login.
4. "Autorizar aplicativo" redireciona para `http://127.0.0.1:<porta aleatória>/callback`, onde o próprio aplicativo escuta. A janela deve mostrar o nome de usuário e o botão passar a "Sair".
5. "Sair" revoga a sessão no servidor e limpa o token local; clicar duas vezes não deve dar erro (logout idempotente).

O `desktop:dev:local` não muda o ambiente do shell nem nenhum arquivo: a variável vale só para o processo do Tauri (`scripts/desktop-dev-local.js`). Se você rodar `npm run desktop:dev` direto, sem a variável, o navegador — e o catálogo — vão para produção.
