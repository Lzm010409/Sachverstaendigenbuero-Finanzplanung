// Nächste Steuerzahlungen laut Plan (ADR-0012): ESt, GewSt und USt je Monat aus den
// Planposten, daneben die USt, die sich aus Voranmeldung bzw. Schätzung ergibt.
import { addDays, addMonths, isoDate, todayUTC } from "./dates";
import { prisma } from "./db";
import { getPlanEvents } from "./queries";
import { occurrencesBetween } from "./recurrence";
import { getVatForecast } from "./tax";

export type TaxKind = "est" | "gewst" | "ust";

export interface TaxPaymentMonth {
  month: string; // JJJJ-MM
  /** Beträge in Cent, positiv = Zahlung. */
  est: number;
  gewst: number;
  ust: number;
  total: number;
  /** USt laut Steuerseite (Voranmeldung, sonst Schätzung); null = Zeitraum noch nicht abgelaufen. */
  vatExpected: number | null;
  items: string[];
}

export function groupTaxPayments(
  payments: { date: Date; amount: number; kind: TaxKind; name: string }[],
  vat: { dueDate: Date; payable: number }[],
): TaxPaymentMonth[] {
  const key = (d: Date) => isoDate(d).slice(0, 7);
  const months = new Map<string, TaxPaymentMonth>();
  const get = (month: string) => {
    const m = months.get(month) ?? { month, est: 0, gewst: 0, ust: 0, total: 0, vatExpected: null, items: [] };
    months.set(month, m);
    return m;
  };
  for (const p of [...payments].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const m = get(key(p.date));
    m[p.kind] -= p.amount;
    m.total -= p.amount;
    if (!m.items.includes(p.name)) m.items.push(p.name);
  }
  for (const v of vat) {
    const m = get(key(v.dueDate));
    m.vatExpected = (m.vatExpected ?? 0) + v.payable;
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

const kindOf = (category: string): TaxKind | null =>
  category === "Einkommensteuer" ? "est" : category === "Gewerbesteuer" ? "gewst" : category.startsWith("Umsatzsteuer") ? "ust" : null;

/** Geplante Steuerzahlungen der nächsten zwölf Monate. */
export async function getUpcomingTaxPayments(): Promise<TaxPaymentMonth[]> {
  const today = todayUTC();
  const end = addDays(addMonths(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), 12), -1);
  const [{ planned }, categories, vat] = await Promise.all([
    getPlanEvents(isoDate(end)),
    prisma.category.findMany({ where: { deletedAt: null, isGroup: false }, select: { id: true, name: true } }),
    getVatForecast(3, 3),
  ]);
  const kinds = new Map(categories.map((c) => [c.id, kindOf(c.name)]));
  const payments = planned.flatMap((p) => {
    const kind = p.categoryId ? kinds.get(p.categoryId) : null;
    return kind ? occurrencesBetween(p, today, end).map((date) => ({ date, amount: p.amount, kind, name: p.name })) : [];
  });
  const expected = vat.periods
    .filter((p) => p.periodEnd <= today && p.dueDate >= today)
    .map((p) => ({ dueDate: p.dueDate, payable: p.vatPayable }));
  if (vat.prepayment && vat.prepayment.dueDate >= today) expected.push({ dueDate: vat.prepayment.dueDate, payable: vat.prepayment.amount });
  return groupTaxPayments(payments, expected);
}
