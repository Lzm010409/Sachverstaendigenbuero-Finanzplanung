import { parseAmountToCents } from "./money";

/** Argumente für das MCP-Werkzeug `create_scenario_budget` (Ersatz-Budget). */
export interface ScenarioBudgetArgs {
  scenarioId?: string;
  replacesBudgetId: string;
  amountEur: number;
  startDate?: string;
  endDate?: string;
}

/**
 * Formularwerte → Werkzeug-Argumente (ADR-0009). Das Formular legt nur
 * Ersatz-Budgets an; Budgetbeträge sind immer positiv (Art kommt vom
 * Basis-Budget), ein Minuszeichen wird daher ignoriert. 0 = Budget entfällt.
 */
export function scenarioBudgetArgsFromForm(get: (key: string) => unknown): ScenarioBudgetArgs | { error: string } {
  const text = (k: string) => {
    const v = String(get(k) ?? "").trim();
    return v === "" ? undefined : v;
  };
  const replaces = text("replacesBudgetId");
  if (!replaces) return { error: "Bitte das Budget wählen, das sich ändert." };
  const cents = parseAmountToCents(text("amount") ?? "");
  if (cents === null) return { error: "Neuer Betrag erforderlich (0 = Budget entfällt)." };
  return {
    scenarioId: text("scenarioId"),
    replacesBudgetId: replaces,
    amountEur: Math.abs(cents) / 100,
    startDate: text("startDate"),
    endDate: text("endDate"),
  };
}
