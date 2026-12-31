import { describe, expect, it } from "vitest";
import { summarizeScenarioRange } from "../scenario-range";

const punkt = (date: string, balance: number, inflow = 0, outflow = 0) => ({ date, balance, inflow, outflow });

describe("summarizeScenarioRange", () => {
  it("Beginn in der Zukunft: nur Vorschau, Startsaldo vom Vortag", () => {
    const r = summarizeScenarioRange({
      from: "2027-01-01", to: "2027-01-02", currentBalance: 100, actuals: [], minLiquidity: 90,
      points: [punkt("2026-12-31", 110, 10), punkt("2027-01-01", 80, 0, 30), punkt("2027-01-02", 130, 50)],
    });
    expect(r).toEqual({
      inflow: 50, outflow: 30, startBalance: 110, endBalance: 130,
      lowest: { date: "2027-01-01", balance: 80 }, daysBelowMin: 1,
    });
  });

  it("Beginn in der Vergangenheit: Ist bis heute plus Vorschau, Transfers nur im Saldo", () => {
    const r = summarizeScenarioRange({
      from: "2027-01-01", to: "2027-12-31", currentBalance: 1000, minLiquidity: 0,
      actuals: [
        { date: "2026-12-30", amount: 999, isTransfer: false }, // vor dem Zeitraum
        { date: "2027-01-05", amount: -700, isTransfer: false },
        { date: "2027-01-10", amount: 400, isTransfer: false },
        { date: "2027-01-10", amount: -100, isTransfer: true },
      ],
      points: [punkt("2027-01-15", 1000), punkt("2027-01-16", 1200, 200)],
    });
    expect(r.startBalance).toBe(1400);
    expect(r.inflow).toBe(600);
    expect(r.outflow).toBe(700);
    expect(r.endBalance).toBe(1200);
    expect(r.lowest).toEqual({ date: "2027-01-05", balance: 700 });
  });

  it("Beginn heute: heutige Buchungen zählen zum Zeitraum", () => {
    const r = summarizeScenarioRange({
      from: "2027-01-01", to: "2027-01-01", currentBalance: 500, minLiquidity: 0,
      actuals: [{ date: "2027-01-01", amount: 200, isTransfer: false }],
      points: [punkt("2027-01-01", 450, 0, 50)],
    });
    expect(r).toMatchObject({ startBalance: 300, inflow: 200, outflow: 50, endBalance: 450 });
  });
});
