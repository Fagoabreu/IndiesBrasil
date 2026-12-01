# Jogos Social Desktop

O cliente desktop está em `apps/desktop`. A aplicação web e a API Next.js rodam em `apps/web`. O Galene tem build próprio em `apps/webconference/`.

Na raiz, instale as dependências com `npm ci`. Com os [pré-requisitos do Tauri](https://v2.tauri.app/start/prerequisites/) instalados, rode `npm run desktop:dev` para abrir a janela desktop. Use `npm run desktop:build` para gerar o executável local. A configuração desta etapa gera o binário sem instaladores.

Para desenvolvimento da interface no navegador, rode `npm run dev -w @jogos-social/desktop` e abra `http://127.0.0.1:1420`. Para compilar apenas a interface, rode `npm run build -w @jogos-social/desktop`.

O catálogo consulta os endpoints públicos de jogos e estúdios em `https://jogos.social.br`. O desktop faz as consultas pelo comando Rust com destinos fixos. O proxy do Vite existe **só** para a prévia no navegador e aponta para a web local (`http://127.0.0.1:3000`): se ela estiver desligada, a prévia mostra o erro em vez de ler dados de produção sem ninguém perceber.

## Sessão: cofre do sistema, 1 hora e 8 horas

O aplicativo guarda o par de tokens no cofre do sistema operacional — Credential Manager no Windows, Keychain no macOS — sob o serviço `br.social.jogos.desktop` e a entrada `session`. Fechar e reabrir a janela mantém a pessoa logada; não há token em arquivo de configuração nem em `localStorage`.

São duas validades, e é a diferença entre elas que faz a sessão durar um dia de trabalho sem incomodar:

| O quê              | Duração | Para quê                                     |
| ------------------ | ------- | -------------------------------------------- |
| Token de acesso    | 1 hora  | Autentica as chamadas; é o que fica no disco |
| Sessão e renovação | 8 horas | Limite duro, contado do login no navegador   |

Quando o token de acesso vence, o aplicativo chama `POST /api/v1/desktop/refresh` sozinho e segue — a pessoa não vê nada. A renovação é de uso único: cada troca devolve um par novo e invalida o anterior. Se o servidor receber **o mesmo** token de renovação duas vezes, ele entende que existe uma cópia e encerra o dispositivo inteiro (sessões e renovações), porque nesse ponto não há como distinguir o dono da cópia. Um retry honesto logo depois de uma falha de rede cai nesse caso e pede login de novo — é o custo de não deixar uma cópia vazada valendo por 8 horas. A exceção é quando o dispositivo já tem uma sessão **mais nova**: o token antigo é recusado, mas o dispositivo não é revogado, senão um resto do login anterior derrubaria o login que a pessoa acabou de fazer.

Cada login também registra um dispositivo em `desktop_devices` (nome da máquina e plataforma enviados na troca do `code`), que é o que a revogação por reuso derruba e o que a aba **Dispositivos** de `/perfil/<usuário>/configuracoes` lista. Essa tela é a resposta a "onde esta conta está logada": mostra o último acesso de cada máquina e encerra uma ou todas — a sessão do aplicativo cai na hora, sem tocar no cookie do navegador. O nome vem de `COMPUTERNAME` (Windows) ou `HOSTNAME` (Linux/macOS), cortado em 60 caracteres; sem ele, o rótulo é `Jogos Social Desktop`. Entrar de novo na mesma máquina reaproveita o registro e aposenta a credencial anterior, porque o cofre guarda um par por máquina.

Para esquecer a sessão à força, apague a entrada no gerenciador de credenciais do sistema; o aplicativo volta a pedir login. `Sair` no aplicativo já faz isso: revoga no servidor, apaga o par do cofre e limpa a memória.

## Biblioteca: o que é meu, lido com o token do cofre

A aba **Biblioteca** mostra duas listas — os jogos que a pessoa segue e os cursos em que se inscreveu —, vindas de `GET /api/v1/desktop/library`. O catálogo responde "o que existe"; esta rota responde "o que é meu", e são duas listas porque um jogo e um curso não compartilham nem o campo de título (`name` contra `title`).

A leitura é autenticada pelo `Authorization: Bearer` da sessão do aplicativo, nunca pelo cookie da web: a sessão desktop vive 8 horas fora do navegador, e aceitar cookie aqui faria a credencial de um valer no outro. O webview não vê o token — quem chama o servidor é o comando Rust `desktop_library`.

O comando reusa o caminho de renovação da abertura do aplicativo, com uma diferença que importa: um `401` na primeira tentativa **não** apaga o par do cofre. Ele tenta `POST /api/v1/desktop/refresh` e repete a leitura, e só descarta a sessão quando a própria renovação é recusada. Sem isso a biblioteca diria "sua sessão terminou" a cada hora, que é exatamente a validade do token de acesso. O par renovado é gravado no cofre **antes** da segunda chamada: o servidor já o emitiu e considera o refresh antigo gasto, então guardá-lo só no sucesso da leitura faria uma queda de rede no meio derrubar a sessão no próximo arranque.

No servidor as listas são **filtradas** por permissão em vez de a rota exigir as duas: quem perde `read:game:follow` continua vendo os cursos, e só a conta sem nenhuma das duas recebe `403`. A aba só aparece dentro do aplicativo (`isTauri()`), porque na prévia do navegador o comando Rust não existe.

Compras da loja **ainda não aparecem** aqui, e não é esquecimento de tela: `store_products` guarda descrição e prazo de entrega, não um arquivo. Produto digital hoje é entregue pelo estúdio fora da plataforma, e o pedido só registra que existiu. Listar um jogo comprado com botão de instalar exige três peças que ainda não existem — o arquivo hospedado, o direito de download ligado a um pedido pago e um meio confiável de confirmar o pagamento (fases 3 e 5 do [roadmap](../../docs/roadmap.md)). O contrato de hoje já deixa espaço: `{ games, courses }` cresce com uma chave nova (ou um campo `download` dentro do item de jogo) sem quebrar este cliente, que ignora o que não conhece.

## Permissões da janela

`src-tauri/capabilities/default.json` declara o privilégio mínimo: `core:default` e nada mais. O plugin de abrir URL (`tauri-plugin-opener`) **não** é exposto ao JavaScript — quem abre o navegador é o Rust, com a URL montada em `desktop_auth.rs`. Assim, um script injetado na interface não tem como abrir endereços arbitrários nem tocar em arquivos.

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
5. Feche a janela e rode `npm run desktop:dev:local` de novo **sem** sair: o botão abre como "Verificando…" (a janela pergunta ao Rust quem está logado) e em seguida mostra o nome de usuário, vindo do cofre do sistema, sem abrir o navegador. No Gerenciador de Credenciais do Windows a entrada aparece em "Credenciais Genéricas" como `br.social.jogos.desktop/session`.
6. "Sair" revoga a sessão no servidor e limpa o cofre; clicar duas vezes não deve dar erro (logout idempotente).
7. Feche e abra de novo: a tela deve pedir login outra vez — é a prova de que o `Sair` apagou o par do sistema.
8. Com a sessão aberta, clique em **Biblioteca**: devem aparecer os jogos que a conta segue e os cursos em que está inscrita em `http://127.0.0.1:3000`. Conta nova mostra a biblioteca vazia, com a frase explicando o que fazer — não um erro.

O estado da conta é do Rust, não da interface: o React não guarda token nem decide se há sessão. Se a primeira verificação não conseguir falar com o servidor, o botão fica em "Entrar" (não há como afirmar que a pessoa está fora) e clicar nele **confirma o par do cofre** em vez de abrir o navegador — o erro antigo, "Saia da conta atual antes de iniciar outro login", deixava a janela sem saída quando a abertura caía numa rede ruim. Só quando o servidor recusa a renovação é que o par sai do cofre e o navegador abre.

O `desktop:dev:local` não muda o ambiente do shell nem nenhum arquivo: a variável vale só para o processo do Tauri (`scripts/desktop-dev-local.js`). Se você rodar `npm run desktop:dev` direto, sem a variável, o navegador — e o catálogo — vão para produção.
