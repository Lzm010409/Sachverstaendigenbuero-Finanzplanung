import { describe, expect, it } from "vitest";
import { BASIS, overviewHref, rangeTotals, resolveOverviewRange, resolveOverviewScenario } from "../overview-range";

const today = new Date(Date.UTC(2026, 11, 15)); // 15.12.2026

describe("resolveOverviewRange", () => {
  it("ohne Parameter: rollierend 6 zurück / 6 voraus", () => {
    expect(resolveOverviewRange({}, today)).toEqual({ mode: "rolling", offset: 0, monthsBack: 6, monthsForward: 6, monthOffset: 0 });
  });

  it("offset verschiebt das rollierende Fenster zurück, negative Werte zählen als 0", () => {
    expect(resolveOverviewRange({ offset: "6" }, today)).toMatchObject({ mode: "rolling", monthOffset: 6 });
    expect(resolveOverviewRange({ offset: "-3" }, today)).toMatchObject({ mode: "rolling", monthOffset: 0 });
  });

  it("Kalenderjahr in der Zukunft: Fenstermitte Januar 2027 liegt einen Monat voraus", () => {
    expect(resolveOverviewRange({ y: "2027" }, today)).toEqual({ mode: "year", year: 2027, monthsBack: 0, monthsForward: 11, monthOffset: -1 });
  });

  it("laufendes Kalenderjahr: Fenstermitte Januar 2026 liegt 11 Monate zurück", () => {
    expect(resolveOverviewRange({ y: "2026" }, today)).toMatchObject({ year: 2026, monthOffset: 11 });
  });

  it("Jahr wird auf −3 … +2 begrenzt, Unsinn fällt auf rollierend zurück", () => {
    expect(resolveOverviewRange({ y: "2040" }, today)).toMatchObject({ year: 2028, monthOffset: -13 });
    expect(resolveOverviewRange({ y: "1990" }, today)).toMatchObject({ year: 2023 });
    expect(resolveOverviewRange({ y: "abc" }, today)).toMatchObject({ mode: "rolling" });
  });
});

describe("resolveOverviewScenario", () => {
  it("URL hat Vorrang, basis erzwingt Basis, sonst gespeichertes Szenario", () => {
    expect(resolveOverviewScenario("s1", "s2")).toBe("s1");
    expect(resolveOverviewScenario(BASIS, "s2")).toBeUndefined();
    expect(resolveOverviewScenario(undefined, "s2")).toBe("s2");
    expect(resolveOverviewScenario(undefined, "")).toBeUndefined();
    expect(resolveOverviewScenario(undefined, undefined)).toBeUndefined();
  });
});

describe("rangeTotals", () => {
  it("summiert Ein-/Auszahlungen und nimmt Liquidität vom ersten bzw. letzten Monat", () => {
    expect(
      rangeTotals([
        { inflow: 100, outflow: 40, startLiquidity: 1000, endLiquidity: 1060 },
        { inflow: 50, outflow: 80, startLiquidity: 1060, endLiquidity: 1030 },
      ]),
    ).toEqual({ inflow: 150, outflow: 120, net: 30, startLiquidity: 1000, endLiquidity: 1030 });
    expect(rangeTotals([])).toBeNull();
  });
});

describe("overviewHref", () => {
  it("Jahr verdrängt offset, Szenario bleibt erhalten", () => {
    expect(overviewHref({})).toBe("/");
    expect(overviewHref({ offset: 6 })).toBe("/?offset=6");
    expect(overviewHref({ y: 2027, offset: 6, s: "abc" })).toBe("/?y=2027&s=abc");
    expect(overviewHref({ s: BASIS })).toBe("/?s=basis");
  });
});
