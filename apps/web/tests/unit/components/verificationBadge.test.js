import { renderToStaticMarkup } from "react-dom/server";

import StudioCard from "@/components/Card/StudioCard";
import VerificationBadge from "@/components/Verification/VerificationBadge";

/**
 * O selo é informação acessível, não decoração.
 *
 * Duas garantias:
 *
 * 1. **O nome do selo aparece no HTML.** O ícone sozinho não é informação: quem
 *    usa leitor de tela precisa ouvir "CNPJ conferido", e o texto alternativo é
 *    o que impede o selo de virar um enfeite colorido.
 * 2. **Sem selo, o cartão não afirma nada.** `cnpj_verified` é derivado da
 *    tabela `verifications` (aprovado + dentro do prazo + CNPJ atual); um
 *    cartão sem o selo não pode ganhar um chip "verificado" de consolação.
 */

function studio(overrides = {}) {
  return {
    slug: "estudio-do-selo",
    name: "Estúdio do Selo",
    pitch: "Jogos pequenos e honestos.",
    member_count: 2,
    follower_count: 0,
    services: [],
    ...overrides,
  };
}

describe("components/Verification/VerificationBadge", () => {
  test("o selo de CNPJ tem texto alternativo com o nome do selo", () => {
    const html = renderToStaticMarkup(<VerificationBadge kind="cnpj" />);

    expect(html).toContain("CNPJ conferido");
    expect(html).not.toContain("Verificado");
  });

  test("showLabel mostra o nome visível ao lado do ícone", () => {
    const html = renderToStaticMarkup(<VerificationBadge kind="cnpj" showLabel />);

    expect(html).toContain("CNPJ conferido");
  });

  test("tipo desconhecido não desenha selo nenhum", () => {
    expect(renderToStaticMarkup(<VerificationBadge kind="kyc" />)).toBe("");
  });
});

describe("components/Card/StudioCard — selo derivado", () => {
  test("sem selo, o cartão não afirma nada", () => {
    const html = renderToStaticMarkup(<StudioCard studio={studio()} />);

    expect(html).toContain("Estúdio do Selo");
    expect(html).not.toContain("CNPJ conferido");
  });

  test("com selo, o nome do selo acompanha o nome do estúdio", () => {
    const html = renderToStaticMarkup(<StudioCard studio={studio({ cnpj_verified: true })} />);

    expect(html).toContain("CNPJ conferido");
  });

  test("o selo de domínio tem nome próprio no cartão", () => {
    // Dois selos, dois nomes: o cartão não pode chamar os dois de "verificado".
    const html = renderToStaticMarkup(<StudioCard studio={studio({ domain_verified: true })} />);

    expect(html).toContain("Domínio verificado");
    expect(html).not.toContain("CNPJ conferido");
  });
});
