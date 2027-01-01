import { describe, expect, it } from "vitest";
import { scenarioItemArgsFromForm } from "../scenario-item-form";

const from = (v: Record<string, string>) => (k: string) => v[k];

describe("scenarioItemArgsFromForm", () => {
  it("Zusatzposten: deutscher Betrag, Rhythmus und Kategorie; leere Felder entfallen", () => {
    expect(
      scenarioItemArgsFromForm(from({ scenarioId: "s1", name: "Finanzierung", amount: "-620,00", recurrence: "MONTHLY", startDate: "2027-03-01", endDate: "", categoryId: "c1", replacesPlannedItemId: "" })),
    ).toEqual({
      scenarioId: "s1", name: "Finanzierung", amountEur: -620, recurrence: "MONTHLY", startDate: "2027-03-01",
      endDate: undefined, categoryId: "c1", replacesPlannedItemId: undefined,
    });
  });

  it("Ersatzposten: Rhythmus/Kategorie verworfen, Tausenderpunkt verstanden", () => {
    expect(
      scenarioItemArgsFromForm(from({ scenarioId: "s1", amount: "-1.211,50", recurrence: "MONTHLY", startDate: "2027-01-01", categoryId: "c1", replacesPlannedItemId: "p1" })),
    ).toMatchObject({ amountEur: -1211.5, recurrence: undefined, categoryId: undefined, replacesPlannedItemId: "p1" });
  });

  it("ohne oder mit Null-Betrag → Fehler", () => {
    expect(scenarioItemArgsFromForm(from({ amount: "" }))).toHaveProperty("error");
    expect(scenarioItemArgsFromForm(from({ amount: "0" }))).toHaveProperty("error");
  });
});
