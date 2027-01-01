import { describe, expect, it } from "vitest";
import { budgetCellColor, budgetLevel, AMPEL } from "../budget-color";

describe("budgetLevel – Ausgaben", () => {
  it("genau im Budget ist grün (nicht rot)", () => {
    expect(budgetLevel(100_00, 100_00, false)).toBe("gut");
  });
  it("deutlich unter Budget ist grün", () => {
    expect(budgetLevel(40_00, 100_00, false)).toBe("gut");
  });
  it("bis 10 % über Budget ist gelb", () => {
    expect(budgetLevel(105_00, 100_00, false)).toBe("knapp");
    expect(budgetLevel(110_00, 100_00, false)).toBe("knapp");
  });
  it("mehr als 10 % über Budget ist rot", () => {
    expect(budgetLevel(111_00, 100_00, false)).toBe("schlecht");
  });
});

describe("budgetLevel – Einnahmen", () => {
  it("Ziel erreicht ist grün", () => {
    expect(budgetLevel(100_00, 100_00, true)).toBe("gut");
    expect(budgetLevel(150_00, 100_00, true)).toBe("gut");
  });
  it("90–100 % ist neutral", () => {
    expect(budgetLevel(95_00, 100_00, true)).toBe("neutral");
  });
  it("75–90 % ist gelb, darunter rot", () => {
    expect(budgetLevel(80_00, 100_00, true)).toBe("knapp");
    expect(budgetLevel(70_00, 100_00, true)).toBe("schlecht");
  });
});

describe("budgetLevel – Zeitbezug", () => {
  it("künftige Zeiträume werden nicht bewertet", () => {
    expect(budgetLevel(500_00, 100_00, false, { future: true })).toBe("neutral");
  });
  it("laufender Monat: Ist wird gegen das anteilige Soll gemessen", () => {
    // Halber Monat, halbes Einnahmenziel erreicht -> im Plan.
    expect(budgetLevel(50_00, 100_00, true, { elapsedShare: 0.5 })).toBe("gut");
    // Ohne Zeitbezug wäre das rot.
    expect(budgetLevel(50_00, 100_00, true)).toBe("schlecht");
  });
  it("ohne Budget keine Bewertung", () => {
    expect(budgetLevel(10_00, 0, false)).toBe("neutral");
  });
});

describe("budgetCellColor", () => {
  it("liefert für neutral keine Farbe", () => {
    expect(budgetCellColor(10_00, 0, false)).toBeUndefined();
    expect(budgetCellColor(500_00, 100_00, false, { future: true })).toBeUndefined();
  });
  it("liefert für die Stufen feste Farben", () => {
    expect(budgetCellColor(100_00, 100_00, false)).toBe(AMPEL.gut);
    expect(budgetCellColor(105_00, 100_00, false)).toBe(AMPEL.knapp);
    expect(budgetCellColor(200_00, 100_00, false)).toBe(AMPEL.schlecht);
  });
});

import { rangeTimeOptions } from "../budget-color";

describe("rangeTimeOptions", () => {
  const today = new Date("2026-12-14T00:00:00.000Z");
  it("vergangener Zeitraum: volle Bewertung", () => {
    expect(rangeTimeOptions("2026-11-01", "2026-11-30", today)).toEqual({});
  });
  it("künftiger Zeitraum: keine Bewertung", () => {
    expect(rangeTimeOptions("2027-01-01", "2027-01-31", today)).toEqual({ future: true });
  });
  it("laufender Zeitraum: Anteil der verstrichenen Tage inkl. heute", () => {
    expect(rangeTimeOptions("2026-12-01", "2026-12-31", today)).toEqual({ elapsedShare: 14 / 31 });
  });
  it("laufendes Jahr", () => {
    const o = rangeTimeOptions("2026-01-01", "2026-12-31", today);
    expect(o.elapsedShare).toBeCloseTo(348 / 365, 6);
  });
});
