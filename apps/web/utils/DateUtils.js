import { formatDateBR } from "@/lib/dateFormat";

/**
 * "03/2026" — mês e ano de um período (histórico, formação, "Desde ...").
 *
 * Delega em `lib/dateFormat.js`, e não em `Intl` local, pelo motivo de lá: o
 * perfil que mostra "Desde 03/2026" é renderizado no servidor (UTC) enquanto o
 * navegador roda em BRT. Fora da virada do mês o texto coincide, mas entre as
 * 21h e a meia-noite de Brasília do **último dia do mês** o HTML saía com o mês
 * seguinte e o primeiro render do cliente trocava — mismatch de hidratação
 * (#418) que só aparecia num dia por mês, o que o tornava impossível de
 * reproduzir de propósito.
 *
 * Valor ausente ou inválido devolve `""` (antes o `Intl` lançava `RangeError`
 * por "Invalid time value").
 */
export const formatMonthYear = (value) => formatDateBR(value, { month: "2-digit", year: "numeric" });

const DateUtils = {
  formatMonthYear,
};

export default DateUtils;
