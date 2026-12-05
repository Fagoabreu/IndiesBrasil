import { renderToStaticMarkup } from "react-dom/server";

/**
 * A lista de anos de nascimento termina no ano que o **servidor** calculou.
 *
 * Com `new Date().getFullYear()` no corpo do render, o HTML e a hidratação
 * discordavam nas três últimas horas de 31 de dezembro — e a divergência ali era
 * estrutural (um `<option>` a mais e todos os valores deslocados), que o React
 * não remenda: ele descarta a árvore e loga `#418`. O ano vem por prop do
 * `getServerSideProps`, que lê `siteCivilDate()` no fuso do site.
 *
 * O teste usa 2031 de propósito: nenhum relógio devolve esse ano, então voltar a
 * ler o relógio aqui faz o teste falhar.
 */

jest.mock("next/router", () => ({ useRouter: () => ({ push: () => {}, query: {} }) }));

import Cadastro from "@/pages/cadastro/index";

describe("pages/cadastro — anos de nascimento", () => {
  test("o ano que fecha a lista é o da prop, e não há ano a mais", () => {
    const html = renderToStaticMarkup(<Cadastro currentYear={2031} />);

    expect(html).toContain('value="2031"');
    expect(html).not.toContain('value="2032"');
  });
});
