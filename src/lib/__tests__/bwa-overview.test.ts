import { describe, expect, it } from "vitest";
import { buildBwaOverview } from "../bwa-overview";

const zeile = (label: string, month: number, ytd: number) => ({ label, month, ytd });
const bericht = (month: number, ein: [number, number], aus: [number, number], extra = {}) => ({
  year: 2027, month, incomeYtd: ein[1], expensesYtd: aus[1], resultYtd: ein[1] - aus[1], afaYtd: 0, source: `${month}.pdf`, vatPayable: null,
  rows: [zeile("Betriebseinnahmen", ...ein), zeile("Betriebsausgaben", ...aus), zeile("Ergebnis der Einnahmen-Ausgaben-BWA", ein[0] - aus[0], ein[1] - aus[1])],
  ...extra,
});

describe("buildBwaOverview", () => {
  it("zeigt Monatswerte, prüft sie gegen den Vormonat und nennt fehlende Berichte", () => {
    const r = buildBwaOverview(2027, [bericht(1, [100, 100], [40, 40]), bericht(2, [120, 220], [50, 90]), bericht(4, [90, 400], [10, 150])]);
    expect(r.map((z) => [z.month, z.status])).toEqual([[1, "ok"], [2, "ok"], [3, "fehlt"], [4, "ok"]]);
    expect([r[1].income, r[1].expenses, r[1].result, r[1].resultYtd]).toEqual([120, 50, 70, 130]);
  });
  it("meldet, wenn der Steuerberater einen früheren Monat nachträglich geändert hat", () => {
    const r = buildBwaOverview(2027, [bericht(1, [100, 100], [40, 40]), bericht(2, [120, 250], [50, 90])]);
    expect([r[1].status, r[1].correction]).toEqual(["geaendert", 30]);
  });
  it("abgeschlossenes Jahr, von dem nur der Dezemberbericht vorliegt: keine Liste fehlender Monate", () => {
    expect(buildBwaOverview(2027, [bericht(12, [90, 900], [10, 300])]).map((z) => z.month)).toEqual([12]);
  });
  it("Bericht ohne Einzelzeilen: Monatswert aus der Differenz zum Vormonat, sonst leer", () => {
    const r = buildBwaOverview(2027, [bericht(1, [100, 100], [40, 40]), { ...bericht(2, [0, 220], [0, 90]), rows: null }, { ...bericht(5, [0, 500], [0, 200]), rows: null }]);
    expect([r[1].income, r[1].status]).toEqual([120, "ok"]);
    expect([r[4].income, r[4].status]).toEqual([null, "ok"]);
  });
});
