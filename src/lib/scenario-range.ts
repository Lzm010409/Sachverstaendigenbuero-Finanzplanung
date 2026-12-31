import type { ForecastPoint } from "./forecast";

// Jahres-/Zeitraumwerte eines Szenarios. Liegt der Beginn in der Zukunft, zählt
// nur die Vorschau. Liegt er in der Vergangenheit oder heute, kommen die
// gebuchten Umsätze ab Beginn dazu – sonst wäre z. B. „2027 gesamt" ab dem
// 1. Januar 2027 nicht mehr auswertbar.

export interface ActualBooking {
  date: string; // ISO YYYY-MM-DD
  amount: number; // Cent, + Einzahlung / − Auszahlung
  isTransfer: boolean; // neutral: ändert den Saldo, zählt aber nicht als Ein-/Auszahlung
}

export interface RangeSummary {
  inflow: number;
  outflow: number;
  startBalance: number; // Saldo vor dem ersten Tag des Zeitraums
  endBalance: number;
  lowest: { date: string; balance: number };
  daysBelowMin: number;
}

/**
 * Fasst einen Zeitraum aus Ist (gebuchte Umsätze bis heute) und Vorschau
 * zusammen. `points[0]` ist heute; `currentBalance` der heutige Kontostand.
 * `actuals` enthält die Umsätze von `from` bis heute (bei künftigem Beginn leer).
 */
export function summarizeScenarioRange(input: {
  from: string;
  to: string;
  points: ForecastPoint[];
  currentBalance: number;
  actuals: ActualBooking[];
  minLiquidity: number;
}): RangeSummary {
  const { from, to, points, currentBalance, minLiquidity } = input;
  const today = points[0].date;
  const startsInPast = from <= today;
  const actuals = startsInPast ? input.actuals.filter((b) => b.date >= from && b.date <= today) : [];

  let inflow = 0;
  let outflow = 0;
  const netByDay = new Map<string, number>();
  for (const b of actuals) {
    netByDay.set(b.date, (netByDay.get(b.date) ?? 0) + b.amount);
    if (b.isTransfer) continue;
    if (b.amount >= 0) inflow += b.amount;
    else outflow += -b.amount;
  }

  const inRange = points.filter((p) => p.date >= from && p.date <= to);
  for (const p of inRange) {
    inflow += p.inflow;
    outflow += p.outflow;
  }

  let startBalance: number;
  if (startsInPast) {
    startBalance = currentBalance - actuals.reduce((s, b) => s + b.amount, 0);
  } else {
    const before = points.filter((p) => p.date < from);
    startBalance = before[before.length - 1].balance;
  }

  // Tagesstände der Vergangenheit (nur Tage mit Buchungen) vor die Vorschau setzen.
  const days: { date: string; balance: number }[] = [];
  let balance = startBalance;
  for (const date of [...netByDay.keys()].sort()) {
    balance += netByDay.get(date)!;
    if (date < today) days.push({ date, balance });
  }
  days.push(...points);

  const lowest = days.reduce((m, p) => (p.balance < m.balance ? p : m), days[0]);
  return {
    inflow,
    outflow,
    startBalance,
    endBalance: inRange.length ? inRange[inRange.length - 1].balance : startBalance,
    lowest: { date: lowest.date, balance: lowest.balance },
    daysBelowMin: minLiquidity > 0 ? points.filter((p) => p.balance < minLiquidity).length : 0,
  };
}
