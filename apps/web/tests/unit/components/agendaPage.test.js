import { renderToStaticMarkup } from "react-dom/server";

/**
 * O mês que a agenda abre **não** pode vir do relógio do processo que renderiza.
 *
 * `new Date()` no corpo do render dava dois meses para o mesmo pedido: o SSR
 * roda no contentor (UTC) e a hidratação no navegador (BRT), então entre as 21h
 * e a meia-noite do último dia do mês o HTML saía com o mês seguinte e o
 * primeiro render do cliente com o corrente — `#418`, e o cabeçalho trocando na
 * frente de quem olhava. No modo estático era pior: o HTML ficava no mês do
 * build até alguém navegar.
 *
 * A página agora recebe `initialYear`/`initialMonth` do `getServerSideProps`
 * (que lê `siteCivilDate()`, no fuso do site). O teste usa um ano que nenhum
 * relógio devolveria: se alguém voltar a ler `new Date()` aqui, o cabeçalho
 * passa a dizer o ano corrente e este teste falha.
 */

jest.mock("../../../context/UserContext", () => ({ useUser: () => ({ user: null }) }));
jest.mock("../../../components/SeoHead", () => () => null);
jest.mock("../../../components/ShareModal/ShareModal", () => () => null);
jest.mock("../../../components/Agenda/StudioMeetingList", () => () => null);
jest.mock("../../../components/Agenda/EventCard", () => () => null);
jest.mock("@primer/react", () => ({ Spinner: () => null }));
jest.mock("@primer/octicons-react", () => ({ CalendarIcon: () => null, PlusIcon: () => null }));
jest.mock("next/link", () => ({ __esModule: true, default: "a" }));

import AgendaPage from "@/pages/agenda/index";

describe("pages/agenda — mês inicial", () => {
  test("o cabeçalho mostra o mês das props, não o do relógio", () => {
    const html = renderToStaticMarkup(<AgendaPage initialYear={2031} initialMonth={5} />);

    expect(html).toContain("Junho 2031");
  });

  test("janeiro é o índice 0 das props (`month - 1` do servidor)", () => {
    const html = renderToStaticMarkup(<AgendaPage initialYear={2031} initialMonth={0} />);

    expect(html).toContain("Janeiro 2031");
    expect(html).not.toContain("Dezembro");
  });
});
