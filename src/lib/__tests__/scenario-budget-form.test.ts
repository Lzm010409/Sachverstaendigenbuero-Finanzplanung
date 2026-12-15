import { describe, expect, it } from "vitest";
import { scenarioBudgetArgsFromForm } from "../scenario-budget-form";

const from = (v: Record<string, string>) => (k: string) => v[k];

describe("scenarioBudgetArgsFromForm", () => {
  it("Ersatz-Budget: deutscher Betrag, leeres Ende entfällt", () => {
    expect(
      scenarioBudgetArgsFromForm(from({ scenarioId: "s1", replacesBudgetId: "b1", amount: "586,72", startDate: "2027-04-01", endDate: "" })),
    ).toEqual({ scenarioId: "s1", replacesBudgetId: "b1", amountEur: 586.72, startDate: "2027-04-01", endDate: undefined });
  });

  it("Betrag 0 ist erlaubt (Budget entfällt), Vorzeichen wird ignoriert", () => {
    expect(scenarioBudgetArgsFromForm(from({ scenarioId: "s1", replacesBudgetId: "b1", amount: "0", startDate: "2027-04-01" })))
      .toMatchObject({ amountEur: 0 });
    expect(scenarioBudgetArgsFromForm(from({ scenarioId: "s1", replacesBudgetId: "b1", amount: "-1.200,00", startDate: "2027-04-01" })))
      .toMatchObject({ amountEur: 1200 });
  });

  it("ohne Betrag oder ohne Basis-Budget → Fehler", () => {
    expect(scenarioBudgetArgsFromForm(from({ replacesBudgetId: "b1", amount: "" }))).toHaveProperty("error");
    expect(scenarioBudgetArgsFromForm(from({ amount: "100" }))).toHaveProperty("error");
  });
});
