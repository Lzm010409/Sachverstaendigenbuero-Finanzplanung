import { parseAmountToCents } from "./money";

/** Argumente für das MCP-Werkzeug `create_scenario_planned_item`. */
export interface ScenarioItemArgs {
  scenarioId?: string;
  name?: string;
  amountEur: number;
  recurrence?: string;
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  replacesPlannedItemId?: string;
}

/**
 * Formularwerte → Werkzeug-Argumente. Leere Felder werden weggelassen; bei einem
 * Ersatzposten kommen Rhythmus und Kategorie vom Basis-Planposten (ADR-0008),
 * deshalb werden sie hier verworfen. Liefert einen Fehlertext, wenn der Betrag fehlt.
 */
export function scenarioItemArgsFromForm(get: (key: string) => unknown): ScenarioItemArgs | { error: string } {
  const text = (k: string) => {
    const v = String(get(k) ?? "").trim();
    return v === "" ? undefined : v;
  };
  const cents = parseAmountToCents(text("amount") ?? "");
  if (cents === null || cents === 0) return { error: "Betrag erforderlich (− für Auszahlung)." };
  const replaces = text("replacesPlannedItemId");
  return {
    scenarioId: text("scenarioId"),
    name: text("name"),
    amountEur: cents / 100,
    recurrence: replaces ? undefined : text("recurrence"),
    startDate: text("startDate"),
    endDate: text("endDate"),
    categoryId: replaces ? undefined : text("categoryId"),
    replacesPlannedItemId: replaces,
  };
}
