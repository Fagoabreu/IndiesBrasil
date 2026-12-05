import { renderToStaticMarkup } from "react-dom/server";
import HighlightCarousel from "@/components/HighlightCarousel/HighlightCarousel";

/**
 * A linha de destaques da home é um carrossel, e o que este arquivo fixa é o
 * que o **servidor** pode prometer: a faixa, o título, o link da listagem e os
 * cards. As setas dependem de medida (`scrollWidth > clientWidth`) e por isso
 * não existem no HTML do servidor — se voltassem a sair no SSR, sairiam
 * desabilitadas e mortas para quem não hidratou.
 */
function items(count = 3, overrides = {}) {
  return Array.from({ length: count }, (_, index) => ({
    type: "game",
    name: `Jogo ${index}`,
    slug: `jogo-${index}`,
    ...overrides,
  }));
}

function render(props = {}) {
  return renderToStaticMarkup(<HighlightCarousel type="game" heading="Jogos" route="/jogos" items={items()} {...props} />);
}

describe("components/HighlightCarousel", () => {
  test("desenha todos os cards da linha, não só os que cabem na tela", () => {
    const html = render({ items: items(8) });

    // O carrossel rola, não pagina: os 8 links saem no HTML (o Google e o
    // leitor de tela recebem a linha inteira).
    for (let index = 0; index < 8; index++) {
      expect(html).toContain(`href="/jogos/jogo-${index}"`);
    }
  });

  test("o título da linha nomeia a faixa rolável", () => {
    const html = render();

    expect(html).toContain('id="highlights-game-title"');
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-labelledby="highlights-game-title"');
    expect(html).toContain(">Jogos</h3>");
  });

  test("o cabeçalho leva à listagem completa do tipo", () => {
    expect(render()).toContain('href="/jogos"');
    expect(render({ type: "book", heading: "Livros e quadrinhos", route: "/quadrinhos" })).toContain('href="/quadrinhos"');
  });

  test("sem medida do navegador, nenhuma seta é servida no HTML", () => {
    const html = render();

    expect(html).not.toContain("<button");
    expect(html).not.toContain("itens anteriores");
  });

  test("a classe vinda da página entra no container, sem criar wrapper extra", () => {
    const html = render({ className: "grupo-da-pagina" });

    expect(html).toContain('class="grupo-da-pagina"');
    expect(html.startsWith("<div")).toBe(true);
  });
});
