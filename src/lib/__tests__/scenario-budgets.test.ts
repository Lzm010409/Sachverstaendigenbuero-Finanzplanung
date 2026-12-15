import { describe, expect, it } from "vitest";
import { applyScenarioBudgets, budgetRestEvents, type BudgetDef } from "../plan-events";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const benzin: BudgetDef = {
  id: "benzin", kind: "EXPENSE", amount: 740_00, period: "MONTHLY",
  startDate: d("2027-01-01"), endDate: null, categoryId: "kfz-benzin",
};
const miete: BudgetDef = { ...benzin, id: "miete", amount: 1000_00, categoryId: "miete", startDate: null };

/** Summe der Restbudgets je Monat (Jahr 2027) für eine Kategorie. */
function perMonth(budgets: Parameters<typeof budgetRestEvents>[0]["budgets"], cat: string): number[] {
  const ev = budgetRestEvents({
    budgets, today: d("2026-12-15"), horizonEnd: d("2027-12-31"), actualThisMonth: new Map(),
    plannedEvents: [], parentOf: new Map(), transferIds: new Set(),
  });
  const out = new Array(12).fill(0);
  for (const e of ev) {
    if (e.categoryId !== cat || e.date.getUTCFullYear() !== 2027) continue;
    out[e.date.getUTCMonth()] += -e.amount;
  }
  return out;
}

describe("applyScenarioBudgets", () => {
  it("ohne Szenario-Budgets bleibt alles unverändert", () => {
    expect(applyScenarioBudgets([benzin, miete], [])).toEqual([benzin, miete]);
  });

  it("Ersatz ab 01.03.2027 (E-Auto): Jan–Feb Basis, ab März Szenario-Betrag", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 686_72, period: "MONTHLY", startDate: d("2027-03-01"), endDate: null, categoryId: null, replacesId: "benzin" },
    ]);
    const m = perMonth(r, "kfz-benzin");
    expect(m.slice(0, 2)).toEqual([740_00, 740_00]);
    expect(m.slice(2)).toEqual(new Array(10).fill(686_72));
  });

  it("zwei aufeinanderfolgende Ersatz-Budgets (E-Auto ab März, Verkauf ab April)", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 586_72, period: "MONTHLY", startDate: d("2027-04-01"), endDate: null, categoryId: null, replacesId: "benzin" },
      { kind: "EXPENSE", amount: 686_72, period: "MONTHLY", startDate: d("2027-03-01"), endDate: d("2027-03-31"), categoryId: null, replacesId: "benzin" },
    ]);
    const m = perMonth(r, "kfz-benzin");
    expect(m).toEqual([740_00, 740_00, 686_72, ...new Array(9).fill(586_72)]);
  });

  it("Ersatz mit Ende: danach gilt wieder das Basis-Budget", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 0, period: "MONTHLY", startDate: d("2027-06-01"), endDate: d("2027-08-31"), categoryId: null, replacesId: "benzin" },
    ]);
    const m = perMonth(r, "kfz-benzin");
    expect(m.slice(4, 9)).toEqual([740_00, 0, 0, 0, 740_00]);
  });

  it("Zeitraum wird auf ganze Monate gerundet (Budgets sind monatsgenau)", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 640_00, period: "MONTHLY", startDate: d("2027-04-15"), endDate: d("2027-05-10"), categoryId: null, replacesId: "benzin" },
    ]);
    const m = perMonth(r, "kfz-benzin");
    expect(m.slice(2, 6)).toEqual([740_00, 640_00, 640_00, 740_00]);
  });

  it("übernimmt Art, Kategorie und Rhythmus vom Basis-Budget; andere Budgets unberührt", () => {
    const r = applyScenarioBudgets([benzin, miete], [
      { kind: "INCOME", amount: 600_00, period: "YEARLY", startDate: d("2027-04-01"), endDate: null, categoryId: "falsch", replacesId: "benzin" },
    ]);
    expect(r).toContainEqual(miete);
    const m = perMonth(r, "kfz-benzin");
    expect(m[3]).toBe(600_00);
  });

  it("zusätzliches Budget (ohne Ersatz) kommt mit eigenem Zeitraum dazu", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 120_00, period: "MONTHLY", startDate: d("2027-07-01"), endDate: null, categoryId: "wallbox", replacesId: null },
    ]);
    const m = perMonth(r, "wallbox");
    expect(m.slice(5, 8)).toEqual([0, 120_00, 120_00]);
    expect(perMonth(r, "kfz-benzin")).toEqual(new Array(12).fill(740_00));
  });

  it("Ersatz für ein unbekanntes Basis-Budget wird ignoriert", () => {
    const r = applyScenarioBudgets([benzin], [
      { kind: "EXPENSE", amount: 1_00, period: "MONTHLY", startDate: d("2027-04-01"), endDate: null, categoryId: null, replacesId: "weg" },
    ]);
    expect(r).toEqual([benzin]);
  });
});
