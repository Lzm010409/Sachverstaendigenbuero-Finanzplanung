import { describe, expect, it } from "vitest";
import { computeTaxReserve, vatDueDate } from "../tax-reserve";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("vatDueDate", () => {
  it("10. des Folgemonats, mit Dauerfristverlängerung einen Monat später", () => {
    expect(vatDueDate(d("2027-01-01"), false)).toEqual(d("2027-01-10"));
    expect(vatDueDate(d("2027-01-01"), true)).toEqual(d("2027-02-10"));
    expect(vatDueDate(d("2026-12-01"), true)).toEqual(d("2027-01-10"));
  });
});

describe("computeTaxReserve", () => {
  const jahre = [
    { year: 2025, settled: false, low: 5_000_00, high: 20_000_00 },
    { year: 2026, settled: false, low: 30_000_00, high: 40_000_00 },
    { year: 2027, settled: false, low: 6_000_00, high: 12_000_00 },
  ];
  const ust = (label: string, ende: string, faellig: string, payable: number, paid = false) => ({ label, periodEnd: d(ende), dueDate: d(faellig), payable, paid });

  it("zählt abgelaufene Jahre voll und abgelaufene USt-Zeiträume, die noch nicht fällig waren", () => {
    const r = computeTaxReserve({
      today: d("2027-01-01"),
      liquidity: 66_000_00,
      years: jahre,
      vat: [
        ust("Okt 2026", "2026-11-01", "2026-12-10", 9_000_00, true),
        ust("Nov 2026", "2026-12-01", "2027-01-10", 7_000_00),
        ust("Dez 2026", "2027-01-01", "2027-02-10", 5_000_00),
        ust("Jan 2027", "2027-02-01", "2027-03-10", 100_00), // läuft noch
      ],
    });
    expect(r.items.map((i) => i.label)).toEqual(["ESt/GewSt 2025", "ESt/GewSt 2026", "USt Nov 2026", "USt Dez 2026"]);
    expect([r.totalLow, r.totalHigh]).toEqual([47_000_00, 72_000_00]);
    expect([r.freeLow, r.freeHigh]).toEqual([19_000_00, -6_000_00]);
  });

  it("überfällige, nicht gefundene USt-Zahlungen bleiben in der Rücklage", () => {
    const r = computeTaxReserve({ today: d("2027-01-20"), liquidity: 0, years: [], vat: [ust("Nov 2026", "2026-12-01", "2027-01-10", 7_000_00)] });
    expect(r.totalHigh).toBe(7_000_00);
  });

  it("die Sondervorauszahlung fürs neue Jahr wird eigens zurückgelegt, solange sie offen ist", () => {
    const sv = (paid: boolean) => computeTaxReserve({ today: d("2027-01-05"), liquidity: 0, years: [], vat: [], prepayment: { year: 2027, amount: 6_000_00, dueDate: d("2027-02-10"), paid } });
    expect(sv(false).items).toEqual([{ label: "USt-Sondervorauszahlung 2027", low: 6_000_00, high: 6_000_00, due: d("2027-02-10") }]);
    expect(sv(true).items).toEqual([]);
  });

  it("das laufende Jahr zählt anteilig nach abgelaufenen Monaten", () => {
    const r = computeTaxReserve({ today: d("2027-07-15"), liquidity: 0, years: [jahre[2]], vat: [] });
    expect(r.items).toEqual([{ label: "ESt/GewSt 2027 (6 von 12 Monaten)", low: 3_000_00, high: 6_000_00, due: null }]);
  });

  it("erledigte Jahre, Erstattungen und künftige Jahre zählen nicht", () => {
    const r = computeTaxReserve({
      today: d("2027-01-01"),
      liquidity: 10_00,
      years: [{ ...jahre[0], settled: true }, { year: 2026, settled: false, low: -4_000_00, high: -1_000_00 }, { ...jahre[2], year: 2028 }],
      vat: [ust("Dez 2026", "2027-01-01", "2027-02-10", -300_00)],
    });
    expect(r.items).toEqual([]);
    expect([r.totalLow, r.totalHigh, r.freeHigh]).toEqual([0, 0, 10_00]);
  });
});
