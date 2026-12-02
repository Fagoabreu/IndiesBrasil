import DateUtils, { formatMonthYear } from "@/utils/DateUtils";

/**
 * Mês/ano dos períodos do perfil ("Desde 03/2026", histórico, formação).
 *
 * `formatMonthYear` formatava com `Intl` sem `timeZone`: o perfil é renderizado
 * no servidor (UTC) e hidratado no navegador (BRT), então entre as 21h e a
 * meia-noite de Brasília do **último dia do mês** o HTML saía com o mês seguinte
 * e o primeiro render do cliente trocava o texto — mismatch de hidratação (#418)
 * num único dia por mês. O teste roda no fuso do runner (UTC) de propósito: a
 * saída não pode depender dele.
 */

describe("utils/DateUtils.js", () => {
  test("na virada do mês segue Brasília, não o fuso do processo", () => {
    // 01/12 às 02:00 em UTC é 30/11 às 23:00 em Brasília.
    expect(formatMonthYear("2026-12-01T02:00:00.000Z")).toBe("11/2026");
  });

  test("formato que o perfil mostra: mm/aaaa", () => {
    expect(DateUtils.formatMonthYear("2026-03-15T15:00:00.000Z")).toBe("03/2026");
  });

  test("valor ausente ou inválido devolve string vazia em vez de lançar", () => {
    // Antes o `Intl` estourava `RangeError` e derrubava a página inteira.
    expect(formatMonthYear(null)).toBe("");
    expect(formatMonthYear(undefined)).toBe("");
    expect(formatMonthYear("não é uma data")).toBe("");
  });
});
