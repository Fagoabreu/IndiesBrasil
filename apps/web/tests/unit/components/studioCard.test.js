import { renderToStaticMarkup } from "react-dom/server";

import StudioCard from "@/components/Card/StudioCard";

/**
 * Cartão de estúdio (listagens `/estudios` e `/servicos`).
 *
 * O que estes testes fixam é o desenho que o cartão tomou, não a estética:
 *
 * 1. **O banner é o fundo da placa; a marca é a frente.** Sozinho, o banner de
 *    968×150 virava uma tira de cor de 6,45:1 e a marca (a única coisa que
 *    identifica o estúdio) aparecia num avatar de 48px. Agora ele fica atrás do
 *    logo (`cover`, com véu) e a marca ocupa a placa inteira (`contain`).
 * 2. **O rótulo diz a especialidade e os chips, o resto.** O serviço principal
 *    vem na ordem dos grupos de serviço, não na ordem que o banco devolve
 *    (`SERVICES_AGG` ordena por `group_key` alfabético, o que faria
 *    "arte-audio" vencer "desenvolvimento"). Os demais serviços viram chips (até
 *    três) e o excedente vira `+N` — sem repetir o principal, que já está no
 *    rótulo.
 * 3. **Nada de buraco no cartão:** sem logo, sobram as iniciais; sem pitch,
 *    entra a descrição; sem banner, fica o gradiente da marca.
 */

function studio(overrides = {}) {
  return {
    slug: "lumo",
    name: "Lumo Entertainment",
    pitch: "Um estúdio indie apaixonado por criar experiências envolventes.",
    member_count: 3,
    follower_count: 0,
    services: [],
    ...overrides,
  };
}

function render(overrides) {
  return renderToStaticMarkup(<StudioCard studio={studio(overrides)} />);
}

describe("components/Card/StudioCard", () => {
  test("o banner fica atrás do logo, como fundo da placa", () => {
    const banner = "https://res.cloudinary.com/demo/banner-do-estudio.jpg";
    const html = render({ banner_url: banner, logo_url: "https://res.cloudinary.com/demo/logo.png" });

    expect(html).toContain('class="logoPlate"');
    expect(html).toContain('class="plateBanner"');
    expect(html).toContain('class="plateScrim"');
    // O banner é desenhado antes do logo: a marca é a frente da placa.
    expect(html.indexOf("plateBanner")).toBeLessThan(html.indexOf("logoImg"));
  });

  test("sem banner, a placa fica só com o gradiente da marca", () => {
    const html = render({ logo_url: "https://res.cloudinary.com/demo/logo.png" });

    expect(html).not.toContain("plateBanner");
    expect(html).not.toContain("plateScrim");
  });

  test("sem logo enviado, as iniciais ocupam a placa", () => {
    const html = render();

    expect(html).toContain('class="logoInitials"');
    expect(html).toContain("LE");
    expect(html).not.toContain("<img");
  });

  test("o rótulo é o serviço do primeiro grupo, não o primeiro do banco", () => {
    // O banco devolve os serviços por `group_key` alfabético: "arte-audio" vem
    // antes de "desenvolvimento" mesmo num estúdio que só desenvolve.
    const html = render({
      services: [
        { slug: "trilha", name: "Trilha sonora", group_key: "arte-audio" },
        { slug: "portabilidade", name: "Portabilidade", group_key: "desenvolvimento" },
      ],
    });

    expect(html).toContain('<p class="cardEyebrow">Portabilidade');
    // O principal não se repete num chip: o outro serviço é que vira chip.
    expect(html).toContain('class="serviceChips"');
    expect(html).toContain("Trilha sonora");
  });

  test("até três chips dos demais serviços; o excedente vira +N", () => {
    const html = render({
      services: [
        { slug: "dev", name: "Desenvolvimento", group_key: "desenvolvimento" },
        { slug: "qa", name: "QA", group_key: "qualidade" },
        { slug: "local", name: "Localizacao", group_key: "qualidade" },
        { slug: "arte", name: "Arte 2D", group_key: "arte-audio" },
        { slug: "audio", name: "Audio", group_key: "arte-audio" },
      ],
    });

    // Cinco serviços: rótulo com o principal + três chips + "+1".
    expect(html).toContain('class="serviceChips"');
    expect(html.match(/class="chip"/g)).toHaveLength(3);
    expect(html).toMatch(/class="chip chipNeutral">\+1</);
  });

  test("estúdio sem serviço não ganha rótulo nem chips", () => {
    const html = render();

    expect(html).not.toContain("cardEyebrow");
    expect(html).not.toContain("serviceChips");
  });

  test("sem pitch, a descrição é o resumo", () => {
    const html = render({ pitch: null, description: "Nasceu numa garagem em 2019." });

    expect(html).toContain("Nasceu numa garagem em 2019.");
  });

  test("com pitch, é o pitch que aparece", () => {
    const html = render({ description: "Texto longo de história do estúdio." });

    expect(html).toContain("Um estúdio indie apaixonado");
    expect(html).not.toContain("Texto longo de história do estúdio.");
  });

  test("o nome e o caminho do estúdio continuam no cartão", () => {
    const html = render();

    expect(html).toContain('href="/estudios/lumo"');
    expect(html).toContain("Lumo Entertainment");
  });

  test("a contagem de membros concorda no singular — o `COUNT` do pg vem como string", () => {
    // `member_count` é `COUNT(DISTINCT ...)`, que o node-pg entrega como texto.
    // Comparar "1" com 1 dava "1 membros" no cartão.
    const html = render({ member_count: "1", follower_count: "1" });

    expect(html).toContain("1 membro");
    expect(html).toContain("1 seguidor");
    expect(html).not.toContain("1 membros");
  });
});
