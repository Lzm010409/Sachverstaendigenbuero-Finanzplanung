import { describe, expect, it } from "vitest";
import { monthlyPlanCents, planFromMonthOps, type PlanBudget } from "../annual-plan";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const b = (over: Partial<PlanBudget>): PlanBudget => ({
  id: "b1", kind: "EXPENSE", amount: 600_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "kfz", ...over,
});
const kfz = { id: "kfz", name: "Kfz", kind: "EXPENSE" as const };

describe("monthlyPlanCents", () => {
  it("summiert Monatswerte aller Budgets, die den Monat überschneiden", () => {
    const budgets = [b({}), b({ id: "b2", amount: 1200_00, period: "YEARLY" })];
    expect(monthlyPlanCents(budgets, d("2027-03-01"))).toBe(700_00);
  });
  it("beachtet Gültigkeit (bis Vormonat zählt nicht, ab Folgemonat zählt nicht)", () => {
    expect(monthlyPlanCents([b({ endDate: d("2027-02-28") })], d("2027-03-01"))).toBe(0);
    expect(monthlyPlanCents([b({ startDate: d("2027-04-01") })], d("2027-03-01"))).toBe(0);
  });
});

describe("planFromMonthOps", () => {
  it("laufendes Budget endet am Vortag, neues Budget ab Monat", () => {
    const ops = planFromMonthOps([b({})], kfz, d("2027-03-01"), 700_00);
    expect(ops).toEqual([
      { op: "end", id: "b1", endDate: d("2027-02-28") },
      { op: "create", title: "Kfz ab 03/2027", kind: "EXPENSE", amount: 700_00, startDate: d("2027-03-01"), categoryId: "kfz" },
    ]);
  });
  it("später beginnende Budgets wandern in den Papierkorb", () => {
    const ops = planFromMonthOps([b({ startDate: d("2027-06-01") })], kfz, d("2027-03-01"), 700_00);
    expect(ops[0]).toEqual({ op: "trash", id: "b1" });
  });
  it("bereits beendete Budgets bleiben unberührt", () => {
    const ops = planFromMonthOps([b({ endDate: d("2026-12-31") })], kfz, d("2027-03-01"), 700_00);
    expect(ops.map((o) => o.op)).toEqual(["create"]);
  });
  it("0 € beendet nur, legt nichts Neues an", () => {
    expect(planFromMonthOps([b({})], kfz, d("2027-03-01"), 0).map((o) => o.op)).toEqual(["end"]);
  });
  it("Budgets anderer Kategorien bleiben unberührt", () => {
    expect(planFromMonthOps([b({ categoryId: "x" })], kfz, d("2027-03-01"), 0)).toEqual([]);
  });
});
