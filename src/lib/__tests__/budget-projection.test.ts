import { describe, expect, it } from "vitest";
import { projectMonthEnd, budgetRowStatus, bookedShareByDay } from "../budget-projection";

describe("projectMonthEnd", () => {
  it("üblicherweise bis heute komplett gebucht (Gehalt): Hochrechnung = Ist (keine 155 %)", () => {
    expect(projectMonthEnd({ actual: 5150_00, monthlyBudget: 5150_00, progress: 14 / 31, bookedShare: 1 })).toBe(5150_00);
  });
  it("üblicherweise schon gebucht, diesen Monat aber noch nicht: Hochrechnung = Budget", () => {
    expect(projectMonthEnd({ actual: 0, monthlyBudget: 5150_00, progress: 14 / 31, bookedShare: 1 })).toBe(5150_00);
  });
  it("mit Historie: Ist + nicht üblicherweise schon gebuchter Anteil des Budgets", () => {
    // 60 % fallen üblicherweise bis heute an → Rest 40 % von 1000 €.
    expect(projectMonthEnd({ actual: 500_00, monthlyBudget: 1000_00, progress: 0.5, bookedShare: 0.6 })).toBe(900_00);
  });
  it("ohne Historie: Ist bisher + Planrate für den Rest des Monats", () => {
    // 773 € bei 100 € Budget, Tag 14/31: 773 + 100 × 17/31 = 827,84 €
    expect(projectMonthEnd({ actual: 773_00, monthlyBudget: 100_00, progress: 14 / 31, bookedShare: null })).toBe(82784);
  });
  it("ohne Historie am Monatsanfang ohne Ist: Hochrechnung ≈ Budget", () => {
    expect(projectMonthEnd({ actual: 0, monthlyBudget: 300_00, progress: 1 / 31, bookedShare: null })).toBe(29032);
  });
  it("abgelaufener Monat: Hochrechnung = Ist", () => {
    expect(projectMonthEnd({ actual: 120_00, monthlyBudget: 100_00, progress: 1, bookedShare: 0.2 })).toBe(120_00);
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

describe("bookedShareByDay", () => {
  const tx = (y: number, m: number, d: number, eur: number) => ({ date: new Date(Date.UTC(y, m - 1, d)), amount: eur * 100 });

  it("Gehalt mit mehreren Buchungen am 1. und 10.: bis Tag 14 zu 100 % gebucht", () => {
    const h = [tx(2026, 9, 1, -3000), tx(2026, 9, 10, -2150), tx(2026, 10, 1, -3000), tx(2026, 10, 10, -2150), tx(2026, 11, 2, -3000), tx(2026, 11, 10, -2150)];
    expect(bookedShareByDay(h, 14)).toBe(1);
  });
  it("Hälfte der Monatssumme fällt üblicherweise nach dem Stichtag an", () => {
    const h = [tx(2026, 10, 5, -100), tx(2026, 10, 25, -100), tx(2026, 11, 5, -100), tx(2026, 11, 25, -100)];
    expect(bookedShareByDay(h, 14)).toBe(0.5);
  });
  it("ohne Historie: null", () => {
    expect(bookedShareByDay([], 14)).toBeNull();
  });
  it("Gutschriften (Vorzeichen) werden mit verrechnet, Anteil bleibt 0..1", () => {
    const h = [tx(2026, 11, 3, -100), tx(2026, 11, 20, 30)];
    const s = bookedShareByDay(h, 14)!;
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThanOrEqual(1);
  });
});
