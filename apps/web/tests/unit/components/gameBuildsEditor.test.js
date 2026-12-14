import { renderToStaticMarkup } from "react-dom/server";
import GameBuildsEditor, { visibleSlotDefs } from "@/components/Studio/GameBuildsEditor/GameBuildsEditor";

/**
 * Aba "Arquivos" da edição do jogo.
 *
 * Renderização no servidor: os efeitos não rodam, então o que se fixa aqui é o
 * **primeiro** desenho e as decisões que não dependem de rede.
 *
 * Três coisas merecem teste porque quebram em silêncio:
 *
 *  1. **os números** (1 GiB por slot, custo por GB/mês) vêm de
 *     `lib/gameBuilds.js` e aparecem no texto — uma cópia local divergiria da
 *     API sem ninguém notar;
 *  2. **nada de `<form>` aqui dentro**: o componente vive dentro do formulário
 *     de edição do jogo, e um `<form>` aninhado é descartado pelo navegador ao
 *     interpretar o HTML do SSR — a hidratação passaria a divergir;
 *  3. **quais slots aparecem**: plataforma fora da ficha do jogo (aba
 *     Informações) não pode virar cartão vazio; um build já publicado, porém,
 *     continua na tela mesmo se a plataforma foi desmarcada.
 */

function render(props = { gameSlug: "meu-jogo" }) {
  return renderToStaticMarkup(<GameBuildsEditor {...props} />);
}

describe("components/Studio/GameBuildsEditor", () => {
  test("o cabeçalho nomeia a seção, o limite por slot e o custo do GB", () => {
    const html = render();

    expect(html).toContain("Arquivos do jogo");
    expect(html).toContain("por plataforma");
    expect(html).toContain("1,0 GB");
    expect(html).toContain("US$ 0,0185 por GB/mês");
  });

  test("não abre um <form> dentro do formulário de edição do jogo", () => {
    const html = render();

    expect(html).not.toContain("<form");
  });

  test("o primeiro desenho é o carregamento, sem o formulário de envio", () => {
    const html = render();

    expect(html).not.toContain("Publicar novo arquivo");
    expect(html).not.toContain("Publicar arquivo");
  });

  test("o bloco de CI não aparece para visitante", () => {
    // O token de build é assunto de quem publica, e `canManage` só vira `true`
    // depois da resposta da API: no primeiro desenho (servidor) ele não existe.
    const html = render();

    expect(html).not.toContain("GitHub Actions");
    expect(html).not.toContain("INDIES_BUILD_TOKEN");
  });
});

describe("visibleSlotDefs", () => {
  test("mostra as plataformas da ficha mais a demo, na ordem do catálogo", () => {
    // A ficha chama o slot web de `browser`; a tradução é do componente.
    const slots = visibleSlotDefs(["windows", "browser"], []);

    expect(slots.map((slot) => slot.key)).toEqual(["full:windows", "full:web", "demo"]);
  });

  test("ficha ainda não carregada mostra todos os slots", () => {
    // `null` é "não sei ainda"; `[]` é "o jogo não declara plataforma".
    expect(visibleSlotDefs(null, [])).toHaveLength(6);
  });

  test("plataforma sem arquivo e fora da ficha não vira cartão", () => {
    const slots = visibleSlotDefs(["windows"], []);

    expect(slots.map((slot) => slot.key)).toEqual(["full:windows", "demo"]);
  });

  test("plataforma desmarcada na ficha continua visível enquanto tiver arquivo", () => {
    // Sem o cartão, o dono não teria como ver nem remover o build publicado.
    const slots = visibleSlotDefs(["windows"], [{ kind: "full", platform: "linux" }]);

    expect(slots.map((slot) => slot.key)).toEqual(["full:windows", "full:linux", "demo"]);
  });

  test("jogo sem plataforma declarada mantém só a demo", () => {
    expect(visibleSlotDefs([], []).map((slot) => slot.key)).toEqual(["demo"]);
  });
});
