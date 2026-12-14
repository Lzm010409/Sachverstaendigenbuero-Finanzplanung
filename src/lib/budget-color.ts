// Einheitliche Budget-Ampel für alle Ist-gegen-Soll-Anzeigen (ADR-0006).
//
// Regeln (bewusst wenige, feste Stufen statt stufenloser Verlauf):
// - Ausgaben: bis 100 % des Solls = gut (grün), bis 110 % = knapp (gelb),
//   darüber = schlecht (rot). Wer sein Budget genau einhält, ist im Plan.
// - Einnahmen: ab 100 % = gut, 90–100 % = neutral, 75–90 % = knapp,
//   darunter = schlecht.
// - Künftige Zeiträume (reine Planwerte) werden nicht bewertet.
// - Laufender Zeitraum: Ist wird gegen das zeitanteilige Soll gemessen
//   (elapsedShare = verstrichener Anteil, z. B. Tag 14/31).
// - Ohne Soll (≤ 0) keine Bewertung.

export type BudgetLevel = "gut" | "neutral" | "knapp" | "schlecht";

/** Hintergrundfarben je Stufe = Projekt-Tokens emerald-50 / amber-100 / red-100 (tailwind.config.ts). */
export const AMPEL: Record<Exclude<BudgetLevel, "neutral">, string> = {
  gut: "#e7f7f1",
  knapp: "#fff3cd",
  schlecht: "#fae1d8",
};

export interface BudgetTimeOptions {
  /** Zeitraum liegt komplett in der Zukunft → keine Bewertung. */
  future?: boolean;
  /** Verstrichener Anteil des laufenden Zeitraums (0..1). */
  elapsedShare?: number;
}

export function budgetLevel(
  magnitude: number,
  periodBudget: number,
  isIncome: boolean,
  opts: BudgetTimeOptions = {},
): BudgetLevel {
  if (opts.future) return "neutral";
  const share = opts.elapsedShare != null ? Math.min(1, Math.max(0, opts.elapsedShare)) : 1;
  const soll = periodBudget * share;
  if (!(soll > 0)) return "neutral";
  const ratio = Math.abs(magnitude) / soll;
  if (isIncome) {
    if (ratio >= 1) return "gut";
    if (ratio >= 0.9) return "neutral";
    if (ratio >= 0.75) return "knapp";
    return "schlecht";
  }
  if (ratio <= 1) return "gut";
  if (ratio <= 1.1) return "knapp";
  return "schlecht";
}

/** Hintergrundfarbe einer Zelle oder undefined (neutral = ohne Farbe). */
export function budgetCellColor(
  magnitude: number,
  periodBudget: number,
  isIncome: boolean,
  opts: BudgetTimeOptions = {},
): string | undefined {
  const level = budgetLevel(magnitude, periodBudget, isIncome, opts);
  return level === "neutral" ? undefined : AMPEL[level];
}

/**
 * Zeitbezug eines Zeitraums [fromISO, toISO] (inklusive) relativ zu heute:
 * vergangen → {} (volle Bewertung), künftig → { future: true },
 * laufend → { elapsedShare } (verstrichene Tage inkl. heute / Gesamttage).
 */
export function rangeTimeOptions(fromISO: string, toISO: string, today: Date = new Date()): BudgetTimeOptions {
  const DAY = 86_400_000;
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const from = Date.parse(`${fromISO}T00:00:00.000Z`);
  const to = Date.parse(`${toISO}T00:00:00.000Z`);
  if (t > to) return {};
  if (t < from) return { future: true };
  const total = Math.round((to - from) / DAY) + 1;
  const elapsed = Math.round((t - from) / DAY) + 1;
  return { elapsedShare: elapsed / total };
}

/** Zeitbezug des laufenden Kalenderjahres (für „Ist Jahr gegen Jahresbudget"). */
export function yearTimeOptions(today: Date = new Date()): BudgetTimeOptions {
  const y = today.getUTCFullYear();
  return rangeTimeOptions(`${y}-01-01`, `${y}-12-31`, today);
}

/** Zeitbezug einer Periode mit exklusivem Ende (start ≤ t < end). */
export function periodTimeOptions(p: { start: Date; end: Date }, today: Date = new Date()): BudgetTimeOptions {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return rangeTimeOptions(iso(p.start), iso(new Date(p.end.getTime() - 86_400_000)), today);
}
