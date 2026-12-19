import { renderToStaticMarkup } from "react-dom/server";
import GameWebPlayer, { WebGamePlayerView } from "@/components/GameWebPlayer/GameWebPlayer";

/**
 * Player de build web (cartão da ficha + página de tela cheia).
 *
 * Renderização no servidor: os efeitos não rodam, então o que se fixa aqui são
 * as decisões que não dependem de rede — e são justamente as que quebram em
 * silêncio:
 *
 *  1. **o cartão nasce fechado**: nenhum `iframe` antes do clique em "Jogar
 *     agora" (a ficha de quem só quer ler não deve baixar o pacote web);
 *  2. **o `sandbox` não pode perder `allow-scripts` nem ganhar
 *     `allow-same-origin`**: é o que impede o build de ler a sessão de quem
 *     joga;
 *  3. **sem sessão em build pago, o caminho é o login** com retorno para a
 *     ficha — e **sem licença** o erro explica a compra em vez de mandar de
 *     novo para o login;
 *  4. **a página** não repete a barra do cartão (o "Voltar" fica na moldura
 *     dela).
 */

const SESSION = {
  build_id: "b1",
  game_name: "Meu Jogo",
  url: "/api/v1/builds/b1/play/token/index.html",
};

function renderView(state, props = {}) {
  return renderToStaticMarkup(<WebGamePlayerView state={state} gameName="Meu Jogo" loginNext="/jogos/meu-jogo" {...props} />);
}

describe("components/GameWebPlayer", () => {
  test("o cartão nasce fechado: botão Jogar agora e nenhum iframe", () => {
    const html = renderToStaticMarkup(<GameWebPlayer buildId="b1" gameName="Meu Jogo" loginNext="/jogos/meu-jogo" />);

    expect(html).toContain("Jogar agora");
    expect(html).toContain("Roda direto no navegador");
    expect(html).not.toContain("<iframe");
  });

  test("carregando mostra o aviso no lugar do jogo", () => {
    const html = renderView({ status: "loading", session: null, error: null });

    expect(html).toContain("Preparando o jogo");
    expect(html).not.toContain("<iframe");
  });

  test("sessão pronta monta o iframe com origem opaca", () => {
    const html = renderView({ status: "ready", session: SESSION, error: null });

    expect(html).toContain("<iframe");
    expect(html).toContain('src="/api/v1/builds/b1/play/token/index.html"');
    expect(html).toContain('sandbox="allow-scripts allow-forms allow-pointer-lock allow-popups allow-downloads"');
    expect(html).not.toContain("allow-same-origin");
    expect(html.toLowerCase()).toContain("allowfullscreen");
    expect(html).toContain("Fechar");
    expect(html).toContain("Progresso salvo pelo próprio jogo");
  });

  test("sem sessão em build pago, o erro leva ao login e volta para a ficha", () => {
    const html = renderView({
      status: "error",
      session: null,
      error: { name: "UnauthorizedError", message: "Entre na plataforma para abrir este arquivo.", action: "Faça login." },
    });

    expect(html).toContain("Entre na plataforma para abrir este arquivo.");
    expect(html).toContain('href="/login?next=%2Fjogos%2Fmeu-jogo"');
    expect(html).toContain("Entrar");
  });

  test("sem licença, o erro explica a compra e não manda de novo para o login", () => {
    const html = renderView({
      status: "error",
      session: null,
      error: { name: "ForbiddenError", message: "Este arquivo é liberado para quem comprou o jogo.", action: "Veja a loja." },
    });

    expect(html).toContain("Este arquivo é liberado para quem comprou o jogo.");
    expect(html).not.toContain("/login?next=");
    expect(html).toContain("Tentar de novo");
  });

  test("a página usa o mesmo desenho sem repetir a barra do cartão", () => {
    const html = renderView({ status: "ready", session: SESSION, error: null }, { variant: "page" });

    expect(html).toContain("<iframe");
    expect(html).not.toContain(">Tela cheia<");
    expect(html).not.toContain(">Fechar<");
  });
});
