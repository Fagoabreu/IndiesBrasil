import { SHORT_DATE_TIME, SITE_TIME_ZONE, formatDateBR, formatDateTimeBR, siteCivilDate } from "@/lib/dateFormat";

/**
 * Data/hora de exibição no fuso do site.
 *
 * O caso que originou o arquivo: as telas formatavam com
 * `toLocaleDateString("pt-BR")`/`toLocaleString("pt-BR")` sem `timeZone`. O SSR
 * roda em UTC (contentor sem `TZ`) e o navegador em BRT, então o mesmo instante
 * saía como dois textos diferentes — com hora, **sempre** (23:30 × 20:30); sem
 * hora, entre as 21h e a meia-noite de Brasília. O React descartava a árvore e
 * logava o erro de hidratação (#418 na build de produção).
 *
 * Os testes rodam no fuso do runner (o do contentor, UTC), e **este é o ponto**:
 * a saída não pode depender dele. Se algum helper voltasse a formatar sem
 * `timeZone`, os valores abaixo mudariam conforme a máquina.
 */

// Espaços que o `Intl` às vezes usa em vez do espaço comum (NBSP/NNBSP).
const semEspacosEspeciais = (texto) => texto.replace(/\s/g, " ");

describe("lib/dateFormat.js", () => {
  test("o fuso de exibição é o de Brasília", () => {
    expect(SITE_TIME_ZONE).toBe("America/Sao_Paulo");
  });

  describe("formatDateBR()", () => {
    test("instante que já virou o dia em UTC continua no dia de Brasília", () => {
      // 30/11 às 01:30 em UTC é 29/11 às 22:30 em Brasília.
      expect(formatDateBR("2026-11-30T01:30:00.000Z")).toBe("29/11/2026");
    });

    test("aceita `Date` e número, não só string", () => {
      const instante = new Date("2026-11-29T23:30:00.000Z");

      expect(formatDateBR(instante)).toBe("29/11/2026");
      expect(formatDateBR(instante.getTime())).toBe("29/11/2026");
    });

    test("repassa as opções de `Intl.DateTimeFormat`", () => {
      const texto = formatDateBR("2026-11-30T01:30:00.000Z", { day: "numeric", month: "long", year: "numeric" });

      expect(semEspacosEspeciais(texto)).toBe("29 de novembro de 2026");
    });

    test("o `timeZone` da opção vence o padrão (data gravada em UTC)", () => {
      // É o caso do press-kit de produto: a data de lançamento é cadastrada como
      // dia civil e lida em UTC, senão o lançamento do dia 12 vira dia 11.
      expect(formatDateBR("2026-11-30T01:30:00.000Z", { timeZone: "UTC" })).toBe("30/11/2026");
    });

    test("valor ausente ou inválido devolve string vazia", () => {
      expect(formatDateBR(null)).toBe("");
      expect(formatDateBR(undefined)).toBe("");
      expect(formatDateBR("")).toBe("");
      expect(formatDateBR("não é uma data")).toBe("");
    });
  });

  describe("formatDateTimeBR()", () => {
    test("mostra a hora de Brasília, não a do processo", () => {
      // 23:30 em UTC é 20:30 em Brasília — a diferença que abortava a hidratação.
      expect(formatDateTimeBR("2026-11-29T23:30:00.000Z")).toBe("29/11/2026, 20:30:00");
    });

    test("`dateStyle`/`timeStyle` continuam a mostrar data e hora", () => {
      // `toLocaleString` aceita os dois, mas são opções que trocam o conjunto
      // inteiro: se o helper as filtrasse, o painel de reputação perderia a hora.
      const texto = formatDateTimeBR("2026-11-30T01:30:00.000Z", { dateStyle: "short", timeStyle: "short" });

      expect(texto).toBe("29/11/2026, 22:30");
    });

    test("valor ausente ou inválido devolve string vazia", () => {
      expect(formatDateTimeBR(null)).toBe("");
      expect(formatDateTimeBR("não é uma data")).toBe("");
    });
  });

  describe("SHORT_DATE_TIME", () => {
    test("é o carimbo curto do painel: dd/mm/aaaa, hh:mm (sem segundos)", () => {
      // 01:30 de 30/11 em UTC ainda é 29/11 em Brasília, às 22:30.
      expect(formatDateTimeBR("2026-11-30T01:30:00.000Z", SHORT_DATE_TIME)).toBe("29/11/2026, 22:30");
    });
  });

  describe("siteCivilDate()", () => {
    test("devolve o dia civil de Brasília, não o do processo", () => {
      // 30/11 às 01:30 em UTC ainda é 29/11 em Brasília.
      expect(siteCivilDate("2026-11-30T01:30:00.000Z")).toEqual({ year: 2026, month: 11, day: 29 });
    });

    test("na viragem do mês devolve o mês de Brasília — o que a agenda abre", () => {
      // 01/12 às 02:00 em UTC é 30/11 às 23:00 em Brasília. O `month - 1` que a
      // agenda faz para indexar `EVENT_MONTHS` tem de dar 10 (novembro), não 11.
      const today = siteCivilDate("2026-12-01T02:00:00.000Z");

      expect(today).toEqual({ year: 2026, month: 11, day: 30 });
      expect(today.month - 1).toBe(10);
    });

    test("sem argumento lê o instante atual", () => {
      const today = siteCivilDate();

      expect(today.year).toBeGreaterThan(2000);
      expect(today.month).toBeGreaterThanOrEqual(1);
      expect(today.month).toBeLessThanOrEqual(12);
      expect(today.day).toBeGreaterThanOrEqual(1);
      expect(today.day).toBeLessThanOrEqual(31);
    });

    test("instante inválido devolve `null`, não um objecto sem números", () => {
      // Os formatadores devolvem `""`; aqui `{ year: undefined }` seguiria para o
      // `useState` da agenda e renderizaria "undefined de undefined".
      expect(siteCivilDate("não é uma data")).toBeNull();
      expect(siteCivilDate(null)).toBeNull();
      expect(siteCivilDate("")).toBeNull();
    });
  });
});
