// Zeitraum und Szenario der Übersicht (`/`) aus den URL-Parametern ableiten.
// Reine Funktionen ohne DB-Zugriff, damit sie leicht testbar sind.

/** Erlaubte Jahre in der Kalenderjahr-Ansicht relativ zum laufenden Jahr. */
export const YEAR_MIN_OFFSET = -3;
export const YEAR_MAX_OFFSET = 2;

/** Wert im Auswahlfeld für „kein Szenario". */
export const BASIS = "basis";

export type OverviewRange =
  | { mode: "rolling"; offset: number; monthsBack: number; monthsForward: number; monthOffset: number }
  | { mode: "year"; year: number; monthsBack: number; monthsForward: number; monthOffset: number };

/**
 * `?y=2027` → Kalenderjahr Jan–Dez (Jahr begrenzt auf laufendes Jahr −3 … +2),
 * sonst rollierend 6 Monate zurück / 6 voraus mit `?offset=` (Monate zurück).
 * `monthOffset` ist der Wert für `getCashflowMatrix` (negativ = Zukunft).
 */
export function resolveOverviewRange(params: { y?: string; offset?: string }, today: Date): OverviewRange {
  const thisYear = today.getUTCFullYear();
  const y = Number(params.y);
  if (params.y && Number.isInteger(y)) {
    const year = Math.min(thisYear + YEAR_MAX_OFFSET, Math.max(thisYear + YEAR_MIN_OFFSET, y));
    // Fenstermitte = Januar des Jahres: Monate vom Januar bis zum laufenden Monat.
    const monthOffset = thisYear * 12 + today.getUTCMonth() - year * 12;
    return { mode: "year", year, monthsBack: 0, monthsForward: 11, monthOffset };
  }
  const offset = Math.max(0, Math.floor(Number(params.offset) || 0));
  return { mode: "rolling", offset, monthsBack: 6, monthsForward: 6, monthOffset: offset };
}

/**
 * Szenario der Übersicht: `?s=<id>` hat Vorrang, `?s=basis` erzwingt die Basis,
 * ohne Parameter gilt das gespeicherte aktive Szenario (falls gesetzt).
 */
export function resolveOverviewScenario(param: string | undefined, persistedId: string | undefined): string | undefined {
  if (param === BASIS) return undefined;
  if (param) return param;
  return persistedId || undefined;
}

export interface MonthTotals {
  inflow: number;
  outflow: number;
  startLiquidity: number;
  endLiquidity: number;
}

/** Summen über die angezeigten Monate (Cent): Ein-/Auszahlungen, Ergebnis, Liquidität Anfang/Ende. */
export function rangeTotals(months: MonthTotals[]): {
  inflow: number;
  outflow: number;
  net: number;
  startLiquidity: number;
  endLiquidity: number;
} | null {
  if (months.length === 0) return null;
  const inflow = months.reduce((s, m) => s + m.inflow, 0);
  const outflow = months.reduce((s, m) => s + m.outflow, 0);
  return {
    inflow,
    outflow,
    net: inflow - outflow,
    startLiquidity: months[0].startLiquidity,
    endLiquidity: months[months.length - 1].endLiquidity,
  };
}

/** Baut die Query-Zeichenkette der Übersicht; leere Werte entfallen. */
export function overviewHref(params: { y?: number | null; offset?: number | null; s?: string | null }): string {
  const p = new URLSearchParams();
  if (params.y) p.set("y", String(params.y));
  else if (params.offset && params.offset > 0) p.set("offset", String(params.offset));
  if (params.s) p.set("s", params.s);
  const q = p.toString();
  return q ? `/?${q}` : "/";
}
