import { describe, expect, it } from "vitest";
import { projectMonthEnd, budgetRowStatus, isFixedCostPattern } from "../budget-projection";

describe("projectMonthEnd", () => {
  it("Fixkosten, bereits gebucht: Hochrechnung = Ist (keine 221 %)", () => {
    expect(projectMonthEnd({ actual: 5150_00, monthlyBudget: 5150_00, progress: 14 / 31, fixed: true })).toBe(5150_00);
  });
  it("Fixkosten, noch nicht gebucht: Hochrechnung = Budget", () => {
    expect(projectMonthEnd({ actual: 0, monthlyBudget: 5150_00, progress: 0.3, fixed: true })).toBe(5150_00);
  });
  it("variable Kosten: Ist bisher + Planrate für den Rest des Monats", () => {
    // 773 € bei 100 € Budget, Tag 14/31: 773 + 100 × 17/31 = 827,84 €
    expect(projectMonthEnd({ actual: 773_00, monthlyBudget: 100_00, progress: 14 / 31, fixed: false })).toBe(82784);
  });
  it("variable Kosten am Monatsanfang ohne Ist: Hochrechnung = Budget", () => {
    expect(projectMonthEnd({ actual: 0, monthlyBudget: 300_00, progress: 1 / 31, fixed: false })).toBe(29032);
  });
  it("abgelaufener Monat: Hochrechnung = Ist", () => {
    expect(projectMonthEnd({ actual: 120_00, monthlyBudget: 100_00, progress: 1, fixed: false })).toBe(120_00);
  });
});

describe("budgetRowStatus", () => {
  it("Ausgaben: bis 100 % ok, bis 110 % warn, darüber over", () => {
    expect(budgetRowStatus("EXPENSE", 1.0)).toBe("ok");
    expect(budgetRowStatus("EXPENSE", 1.05)).toBe("warn");
    expect(budgetRowStatus("EXPENSE", 1.2)).toBe("over");
  });
  it("Einnahmen: Ziel erreicht = over (positiv), knapp darunter ok, deutlich darunter warn", () => {
    expect(budgetRowStatus("INCOME", 1.0)).toBe("over");
    expect(budgetRowStatus("INCOME", 0.95)).toBe("ok");
    expect(budgetRowStatus("INCOME", 0.5)).toBe("warn");
  });
});

describe("isFixedCostPattern", () => {
  it("höchstens eine Buchung je Monat = Fixkosten", () => {
    expect(isFixedCostPattern([1, 1, 1])).toBe(true);
    expect(isFixedCostPattern([1, 0, 1])).toBe(true);
  });
  it("mehrere Buchungen je Monat = variabel", () => {
    expect(isFixedCostPattern([4, 2, 6])).toBe(false);
  });
  it("ohne Historie: variabel", () => {
    expect(isFixedCostPattern([0, 0, 0])).toBe(false);
    expect(isFixedCostPattern([])).toBe(false);
  });
});
