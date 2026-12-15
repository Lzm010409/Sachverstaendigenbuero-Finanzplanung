// Hochrechnung des laufenden Monats und Budget-Status (ADR-0006).
//
// Bisher wurde linear hochgerechnet (Ist / verstrichener Anteil). Das erzeugt
// Fehlalarme bei Fixkosten: ein Gehalt, das am 14. komplett gezahlt ist, wurde
// auf über 200 % hochgerechnet. Jetzt zählt, welcher Anteil der Monatssumme in
// den Vormonaten bis zum gleichen Kalendertag üblicherweise schon gebucht war
// (bookedShare, siehe bookedShareByDay):
// - ≥ 95 % üblicherweise schon gebucht (z. B. Gehälter): Hochrechnung = Ist;
//   solange diesen Monat noch nichts gebucht ist = Budget.
// - sonst: Ist + (1 − bookedShare) × Budget.
// - ohne Historie: Ist + Budget × Restanteil des Monats.

export interface ProjectionInput {
  actual: number; // Cent, Betrag (positiv)
  monthlyBudget: number; // Cent, positiv
  progress: number; // verstrichener Anteil des Monats (0..1)
  /** Üblicher Anteil der Monatssumme, der bis heute gebucht ist (0..1), null = keine Historie. */
  bookedShare: number | null;
}

export function projectMonthEnd({ actual, monthlyBudget, progress, bookedShare }: ProjectionInput): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return actual;
  if (bookedShare != null) {
    const share = Math.min(1, Math.max(0, bookedShare));
    if (share >= 0.95) return actual > 0 ? actual : monthlyBudget;
    return Math.round(actual + monthlyBudget * (1 - share));
  }
  return Math.round(actual + monthlyBudget * (1 - p));
}

/**
 * Anteil der Monatssummen, der in den übergebenen Vormonaten bis einschließlich
 * Kalendertag `day` gebucht war (summiert über alle Monate mit Umsatz).
 * Beträge vorzeichenbehaftet; Gutschriften werden verrechnet. null = keine Historie.
 */
export function bookedShareByDay(history: { date: Date; amount: number }[], day: number): number | null {
  const months = new Map<string, { total: number; byDay: number }>();
  for (const h of history) {
    const k = `${h.date.getUTCFullYear()}-${h.date.getUTCMonth()}`;
    const m = months.get(k) ?? { total: 0, byDay: 0 };
    m.total += h.amount;
    if (h.date.getUTCDate() <= day) m.byDay += h.amount;
    months.set(k, m);
  }
  let total = 0;
  let byDay = 0;
  for (const m of months.values()) {
    const t = Math.abs(m.total);
    if (t === 0) continue;
    total += t;
    byDay += Math.min(t, Math.abs(m.byDay));
  }
  return total > 0 ? byDay / total : null;
}

export type BudgetRowStatus = "ok" | "warn" | "over";

/**
 * Status aus der hochgerechneten Auslastung (projected / Budget).
 * Ausgaben: over = Limit gerissen (> 110 %), warn = leicht drüber (> 100 %).
 * Einnahmen: over = Ziel erreicht (positiv), warn = deutlich unter Ziel (< 75 %).
 */
export function budgetRowStatus(kind: "INCOME" | "EXPENSE", projectedPct: number): BudgetRowStatus {
  if (kind === "EXPENSE") {
    if (projectedPct > 1.1) return "over";
    if (projectedPct > 1.0) return "warn";
    return "ok";
  }
  if (projectedPct >= 1) return "over";
  if (projectedPct >= 0.75) return "ok";
  return "warn";
}
