// Lädt die Daten für die Steuerrücklage (Rechenkern: tax-reserve.ts).
import { cache } from "react";
import { todayUTC } from "./dates";
import { getPlanningSettings } from "./planning";
import { getTotalBalanceCents } from "./queries";
import { getVatForecast } from "./tax";
import { estimateAllYears } from "./tax-estimate";
import { computeTaxReserve, type TaxReserve } from "./tax-reserve";

export const TAX_RESERVE_NOTES = [
  "Festgesetzte Vorauszahlungen gelten als bezahlt. Noch offene Vorauszahlungen stehen als Planposten in der Prognose, nicht hier.",
  "USt laut Voranmeldung des Steuerberaters. Sie bleibt offen, bis genau dieser Betrag vom Konto abgebucht ist. Monate ohne Voranmeldung sind vorsichtig geschätzt und gelten nach der Fälligkeit als bezahlt.",
  "Planungswert, keine Steuerberechnung.",
];

export const getTaxReserve = cache(async (): Promise<TaxReserve & { liquidity: number; minLiquidity: number }> => {
  const [liquidity, years, vat, settings] = await Promise.all([
    getTotalBalanceCents(), estimateAllYears(), getVatForecast(3, 3), getPlanningSettings(),
  ]);
  const reserve = computeTaxReserve({
    today: todayUTC(),
    liquidity,
    years: years.map((y) => ({ year: y.year, settled: y.settled, low: y.low.settlementTotal, high: y.high.settlementTotal })),
    vat: vat.periods.map((p) => ({ label: p.label, periodEnd: p.periodEnd, dueDate: p.dueDate, payable: p.vatPayable, paid: p.paid })),
    prepayment: vat.prepayment,
  });
  return { ...reserve, liquidity, minLiquidity: settings.minLiquidityCents };
});
