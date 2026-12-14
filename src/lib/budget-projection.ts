// Hochrechnung des laufenden Monats und Budget-Status (ADR-0006).
//
// Bisher wurde linear hochgerechnet (Ist / verstrichener Anteil). Das erzeugt
// Fehlalarme bei Fixkosten: ein Gehalt, das am 14. komplett gezahlt ist, wurde
// auf 221 % hochgerechnet. Jetzt:
// - Fixkosten (höchstens eine Buchung je Monat): Hochrechnung = Ist, solange
//   noch nichts gebucht ist = Budget.
// - Variable Kosten: Ist bisher + Planrate für den restlichen Monat.

export interface ProjectionInput {
  actual: number; // Cent, Betrag (positiv)
  monthlyBudget: number; // Cent, positiv
  progress: number; // verstrichener Anteil des Monats (0..1)
  fixed: boolean;
}

export function projectMonthEnd({ actual, monthlyBudget, progress, fixed }: ProjectionInput): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return actual;
  if (fixed) return actual > 0 ? actual : monthlyBudget;
  return Math.round(actual + monthlyBudget * (1 - p));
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

/**
 * Fixkosten-Muster: in keinem der betrachteten Monate mehr als eine Buchung und
 * mindestens eine Buchung insgesamt.
 */
export function isFixedCostPattern(bookingsPerMonth: number[]): boolean {
  const total = bookingsPerMonth.reduce((s, n) => s + n, 0);
  return total > 0 && bookingsPerMonth.every((n) => n <= 1);
}
