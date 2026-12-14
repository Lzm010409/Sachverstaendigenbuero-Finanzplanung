import { describe, expect, it } from "vitest";
import { applyScenarioItems } from "../plan-events";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);
const base = {
  id: "marie", name: "Gehalt Marie", amount: -500_00, recurrence: "MONTHLY" as const, interval: 1,
  startDate: d("2026-01-28"), endDate: d("2027-12-31"), categoryId: "gehalt",
};
const other = { ...base, id: "x", name: "Miete", amount: -1000_00, categoryId: "miete" };
const from = d("2026-12-14");
const to = d("2027-12-31");

describe("applyScenarioItems", () => {
  it("ohne Szenario-Posten bleibt alles unverändert", () => {
    const r = applyScenarioItems([base, other], [], from, to);
    expect(r.planned).toEqual([base, other]);
    expect(r.oneOffs).toEqual([]);
  });

  it("zusätzlicher Posten (neues Auto ab 01.03.2027) kommt dazu, Basis bleibt", () => {
    const r = applyScenarioItems([base], [{
      amount: -620_00, recurrence: "MONTHLY", interval: 1, startDate: d("2027-03-01"), endDate: null, categoryId: "kfz", replacesId: null,
    }], from, to);
    expect(r.planned).toEqual([base]);
    expect(r.oneOffs).toHaveLength(10); // März–Dezember 2027
    expect(sum(r.oneOffs)).toBe(-6200_00);
    expect(r.oneOffs[0]).toEqual({ date: d("2027-03-01"), amount: -620_00, categoryId: "kfz" });
  });

  it("Ersatz ab 01.01.2027: Basis bis Dez. 2026, danach Szenario-Betrag zu den Basis-Terminen", () => {
    const r = applyScenarioItems([base, other], [{
      amount: -1211_50, recurrence: "MONTHLY", interval: 1, startDate: d("2027-01-01"), endDate: d("2027-12-31"), categoryId: null, replacesId: "marie",
    }], from, to);
    expect(r.planned).toEqual([other]);
    const dez26 = r.oneOffs.filter((o) => o.date.getUTCFullYear() === 2026);
    const j27 = r.oneOffs.filter((o) => o.date.getUTCFullYear() === 2027);
    expect(sum(dez26)).toBe(-500_00); // 28.12.2026 noch Basis
    expect(j27).toHaveLength(12);
    expect(sum(j27)).toBe(-1211_50 * 12);
    expect(j27[0].categoryId).toBe("gehalt"); // Kategorie vom Basis-Posten geerbt
    expect(j27[0].date).toEqual(d("2027-01-28")); // Zahltermin des Basis-Postens bleibt
  });

  it("Ersatz ohne Enddatum endet mit dem Basis-Posten", () => {
    const r = applyScenarioItems([{ ...base, endDate: d("2027-06-30") }], [{
      amount: -900_00, recurrence: "MONTHLY", interval: 1, startDate: d("2027-01-01"), endDate: null, categoryId: null, replacesId: "marie",
    }], from, to);
    expect(r.oneOffs.filter((o) => o.date.getUTCFullYear() === 2027)).toHaveLength(6);
  });

  it("Ersatz mit Enddatum: danach gilt wieder der Basis-Posten", () => {
    const r = applyScenarioItems([base], [{
      amount: -800_00, recurrence: "MONTHLY", interval: 1, startDate: d("2027-01-01"), endDate: d("2027-03-31"), categoryId: null, replacesId: "marie",
    }], from, to);
    const apr = r.oneOffs.filter((o) => o.date.getUTCFullYear() === 2027 && o.date.getUTCMonth() === 3);
    expect(sum(apr)).toBe(-500_00);
    const feb = r.oneOffs.filter((o) => o.date.getUTCFullYear() === 2027 && o.date.getUTCMonth() === 1);
    expect(sum(feb)).toBe(-800_00);
  });

  it("Ersatz für unbekannten Basis-Posten wird ignoriert (kein Doppel, kein Fehler)", () => {
    const r = applyScenarioItems([other], [{
      amount: -800_00, recurrence: "MONTHLY", interval: 1, startDate: d("2027-01-01"), endDate: null, categoryId: null, replacesId: "gibtsnicht",
    }], from, to);
    expect(r.planned).toEqual([other]);
    expect(r.oneOffs).toEqual([]);
  });
});
