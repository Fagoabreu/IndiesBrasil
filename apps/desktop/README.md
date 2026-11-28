# Jogos Social Desktop

O cliente desktop está em `apps/desktop`. A aplicação web e a API Next.js rodam em `apps/web`. O Galene tem build próprio em `apps/webconference/`.

Na raiz, instale as dependências com `npm ci`. Com os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) instalados, rode `npm run desktop:dev` para abrir a janela desktop. Use `npm run desktop:build` para gerar o executável local. A configuração desta etapa gera o binário sem instaladores.

Para desenvolvimento da interface no navegador, rode `npm run dev -w @jogos-social/desktop` e abra `http://127.0.0.1:1420`. Para compilar apenas a interface, rode `npm run build -w @jogos-social/desktop`.

O catálogo consulta os endpoints públicos de jogos e estúdios em `https://jogos.social.br`. O desktop faz as consultas pelo comando Rust com destinos fixos. O Vite fornece um proxy durante a prévia no navegador.
