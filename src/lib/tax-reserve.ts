// Steuerrücklage (ADR-0011): Wie viel vom Kontostand gehört schon dem Finanzamt?
// Zählt nur, was wirtschaftlich entstanden, aber noch nicht gezahlt ist:
// abgelaufene Jahre ohne bezahlten Bescheid, der abgelaufene Teil des laufenden
// Jahres und abgelaufene USt-Zeiträume, deren Zahlung noch aussteht. Erwartete
// Erstattungen mindern die Rücklage bewusst nicht.
import { addMonths } from "./dates";

/** Fälligkeit der USt-Voranmeldung: 10. des Folgemonats, mit Dauerfristverlängerung einen Monat später. */
export function vatDueDate(periodEnd: Date, extension: boolean): Date {
  const month = addMonths(new Date(Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), 1)), extension ? 1 : 0);
  return new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 10));
}

export interface TaxReserveInput {
  today: Date;
  /** Verfügbare Liquidität (Cent). */
  liquidity: number;
  /** Erwartete Abschlusszahlung je Jahr (Cent, positiv = Nachzahlung). */
  years: { year: number; settled: boolean; low: number; high: number }[];
  /** periodEnd exklusiv; payable positiv = Zahllast. */
  vat: { label: string; periodEnd: Date; dueDate: Date; payable: number; paid: boolean }[];
  /** USt-Sondervorauszahlung fürs Folgejahr (ADR-0012). */
  prepayment?: { year: number; amount: number; dueDate: Date; paid: boolean } | null;
}

export interface TaxReserveItem {
  label: string;
  low: number;
  high: number;
  due: Date | null;
}

export interface TaxReserve {
  items: TaxReserveItem[];
  totalLow: number;
  totalHigh: number;
  /** Liquidität nach Abzug der Rücklage (Cent). */
  freeLow: number;
  freeHigh: number;
}

export function computeTaxReserve({ today, liquidity, years, vat, prepayment }: TaxReserveInput): TaxReserve {
  const items: TaxReserveItem[] = [];
  const thisYear = today.getUTCFullYear();
  for (const y of [...years].sort((a, b) => a.year - b.year)) {
    if (y.settled || y.year > thisYear) continue;
    const months = y.year < thisYear ? 12 : today.getUTCMonth();
    const share = (cents: number) => Math.round((Math.max(0, cents) * months) / 12);
    if (share(y.high) <= 0) continue;
    items.push({
      label: `ESt/GewSt ${y.year}${months < 12 ? ` (${months} von 12 Monaten)` : ""}`,
      low: Math.min(share(y.low), share(y.high)),
      high: share(y.high),
      due: null,
    });
  }
  for (const v of vat) {
    if (v.periodEnd.getTime() > today.getTime() || v.paid || v.payable <= 0) continue;
    items.push({ label: `USt ${v.label}`, low: v.payable, high: v.payable, due: v.dueDate });
  }
  if (prepayment && !prepayment.paid && prepayment.amount > 0) {
    items.push({ label: `USt-Sondervorauszahlung ${prepayment.year}`, low: prepayment.amount, high: prepayment.amount, due: prepayment.dueDate });
  }
  const totalLow = items.reduce((s, i) => s + i.low, 0);
  const totalHigh = items.reduce((s, i) => s + i.high, 0);
  return { items, totalLow, totalHigh, freeLow: liquidity - totalLow, freeHigh: liquidity - totalHigh };
}
