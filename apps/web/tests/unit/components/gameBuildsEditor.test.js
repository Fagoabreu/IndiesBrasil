import { renderToStaticMarkup } from "react-dom/server";
import GameBuildsEditor from "@/components/Studio/GameBuildsEditor/GameBuildsEditor";

/**
 * Aba "Arquivos" da edição do jogo.
 *
 * Renderização no servidor: os efeitos não rodam, então o que se fixa aqui é o
 * **primeiro** desenho e as decisões que não dependem de rede.
 *
 * Duas coisas merecem teste porque quebram em silêncio:
 *
 *  1. **os números** (2 GB por arquivo, 4 por jogo) vêm de `lib/gameBuilds.js` e
 *     aparecem no texto — uma cópia local divergiria da API sem ninguém notar;
 *  2. **nada de `<form>` aqui dentro**: o componente vive dentro do formulário
 *     de edição do jogo, e um `<form>` aninhado é descartado pelo navegador ao
 *     interpretar o HTML do SSR — a hidratação passaria a divergir.
 */

function render(props = { gameSlug: "meu-jogo" }) {
  return renderToStaticMarkup(<GameBuildsEditor {...props} />);
}

describe("components/Studio/GameBuildsEditor", () => {
  test("o cabeçalho nomeia a seção e mostra os limites de lib/gameBuilds", () => {
    const html = render();

    expect(html).toContain("Arquivos do jogo");
    expect(html).toContain("4 arquivos por jogo");
    expect(html).toContain("2,0 GB");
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
