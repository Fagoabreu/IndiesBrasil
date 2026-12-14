import { renderToStaticMarkup } from "react-dom/server";
import ContentRatingBadge from "@/components/ContentRatingBadge";

/**
 * Selo de classificação indicativa — agora também na linha do produto dentro das
 * configurações do estúdio, ao lado do selo de IA.
 *
 * O que o teste fixa: produto **sem** classificação continua mostrando `N/C`.
 * Esconder o selo quando `content_rating` é nulo faria "ninguém classificou"
 * parecer "classificado como livre" — e a linha das configurações precisa dizer
 * ao dono o que falta fazer, não ficar em branco.
 */
function render(props) {
  return renderToStaticMarkup(<ContentRatingBadge {...props} />);
}

describe("components/ContentRatingBadge", () => {
  test("faixa livre aparece como L", () => {
    const html = render({ rating: "L", size: "sm", inline: true });

    expect(html).toContain(">L<");
    expect(html).toContain("Classificação Indicativa: Livre");
  });

  test("faixa numérica vinda do banco (varchar) aparece como número", () => {
    const html = render({ rating: "14", size: "sm", inline: true });

    expect(html).toContain(">14<");
    expect(html).toContain("Classificação Indicativa: 14 anos");
  });

  test("não classificado aparece como N/C", () => {
    const html = render({ rating: null, size: "sm", inline: true });

    expect(html).toContain(">N/C<");
    expect(html).toContain("Não classificado");
  });

  test("motivos viram tooltip", () => {
    const html = render({ rating: "16", reasons: ["Violência extrema"] });

    expect(html).toContain("Violência extrema");
  });
});
