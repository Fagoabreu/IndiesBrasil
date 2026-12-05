import { renderToStaticMarkup } from "react-dom/server";

import StudioCard from "@/components/Card/StudioCard";

/**
 * Cartão de estúdio (listagens `/estudios` e `/servicos`).
 *
 * O que estes testes fixam é o desenho que o cartão tomou, não a estética:
 *
 * 1. **O cartão abre com a marca, não com o banner.** O banner de estúdio é
 *    968×150 — no tamanho de um cartão ele virava uma tira de cor, e a marca
 *    (a única coisa que identifica o estúdio) aparecia num avatar de 48px.
 * 2. **A linha de cima diz o que o estúdio faz**, na ordem dos grupos de
 *    serviço e não na ordem que o banco devolve (`SERVICES_AGG` ordena por
 *    `group_key` alfabético, o que faria "arte-audio" vencer "desenvolvimento").
 * 3. **Nada de buraco no cartão:** sem logo, sobram as iniciais; sem pitch,
 *    entra a descrição.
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
  test("o cartão abre com a placa do logo, não com o banner", () => {
    const banner = "https://res.cloudinary.com/demo/banner-do-estudio.jpg";
    const html = render({ banner_url: banner, logo_url: "https://res.cloudinary.com/demo/logo.png" });

    expect(html).toContain('class="logoPlate"');
    expect(html).not.toContain(banner);
  });

  test("sem logo enviado, as iniciais ocupam a placa", () => {
    const html = render();

    expect(html).toContain('class="logoInitials"');
    expect(html).toContain("LE");
    expect(html).not.toContain("<img");
  });

  test("a especialidade é o serviço do primeiro grupo, não o primeiro do banco", () => {
    // O banco devolve os serviços por `group_key` alfabético: "arte-audio" vem
    // antes de "desenvolvimento" mesmo num estúdio que só desenvolve.
    const html = render({
      services: [
        { slug: "trilha", name: "Trilha sonora", group_key: "arte-audio" },
        { slug: "portabilidade", name: "Portabilidade", group_key: "desenvolvimento" },
      ],
    });

    expect(html).toContain('<p class="cardEyebrow">Portabilidade');
    expect(html).not.toContain("Trilha sonora");
  });

  test("os demais serviços viram uma contagem", () => {
    const html = render({
      services: [
        { slug: "dev", name: "Desenvolvimento", group_key: "desenvolvimento" },
        { slug: "qa", name: "QA", group_key: "qualidade" },
        { slug: "local", name: "Localização", group_key: "qualidade" },
      ],
    });

    expect(html).toContain("+2");
  });

  test("estúdio sem serviço não ganha rótulo vazio", () => {
    expect(render()).not.toContain("cardEyebrow");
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
