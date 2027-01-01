import { describe, expect, it } from "vitest";
import {
  calibrateToBwa,
  computeTaxes,
  incomeTaxTariff,
  projectProfit,
  settlementPlanAmount,
  tradeTax,
  type TaxProfileInput,
} from "../income-tax";

// Synthetische Werte – keine echten Steuerdaten im Repo.
const profil: TaxProfileInput = {
  year: 2026,
  hebesatzPct: 475,
  otherIncome: 40_000_00,
  deductions: 30_000_00,
  childAllowance: 19_000_00,
  childBenefit: 6_000_00,
  withheldTax: 8_000_00,
  churchTaxPct: 9,
  splitting: true,
  prepaymentIncomeTax: 60_000_00,
  prepaymentTradeTax: 25_000_00,
};

describe("incomeTaxTariff (§ 32a EStG, Grundtarif)", () => {
  it("unter dem Grundfreibetrag 0 €", () => {
    expect(incomeTaxTariff(11_784, 2024).tax).toBe(0);
  });
  it("rechnet alle Zonen mit Abrundung auf volle Euro", () => {
    expect(incomeTaxTariff(15_000, 2025).tax).toBe(485);
    expect(incomeTaxTariff(40_000, 2026).tax).toBe(7_209);
    expect(incomeTaxTariff(100_000, 2024).tax).toBe(31_363);
    expect(incomeTaxTariff(300_000, 2026).tax).toBe(115_529);
  });
  it("für Jahre ohne hinterlegten Tarif den letzten bekannten nehmen und das melden", () => {
    const r = incomeTaxTariff(40_000, 2027);
    expect(r.tariffYear).toBe(2026);
    expect(r.tax).toBe(7_209);
  });
});

describe("tradeTax (GewSt)", () => {
  it("Gewerbeertrag auf 100 € abrunden, Freibetrag 24.500 €, Messzahl 3,5 %", () => {
    expect(tradeTax(100_049_00, 475)).toEqual({ assessmentBase: 2_642_50, tax: 12_551_88 });
  });
  it("unter dem Freibetrag keine Gewerbesteuer", () => {
    expect(tradeTax(24_500_00, 475)).toEqual({ assessmentBase: 0, tax: 0 });
  });
});

describe("computeTaxes", () => {
  it("Splitting, Günstigerprüfung Kinder, § 35, Soli in der Milderungszone, KiSt ohne § 35", () => {
    const r = computeTaxes(250_000_00, profil);
    expect(r.taxableIncome).toBe(241_000_00);
    expect(r.usedChildAllowance).toBe(true);
    expect(r.tradeTax).toBe(37_489_38);
    expect(r.tradeTaxCredit).toBe(31_570_00);
    expect(r.incomeTax).toBe(53_378_00);
    expect(r.solidarity).toBe(794_68);
    expect(r.churchTax).toBe(7_105_32);
    expect(r.incomeTaxTotal).toBe(61_278_00);
    expect(r.settlementIncomeTax).toBe(61_278_00 - 8_000_00 - 60_000_00);
    expect(r.settlementTradeTax).toBe(37_489_38 - 25_000_00);
    expect(r.settlementTotal).toBe(r.settlementIncomeTax + r.settlementTradeTax);
  });

  it("kleine Gewinne: Kindergeld statt Freibetrag, nichts wird negativ", () => {
    const r = computeTaxes(30_000_00, { ...profil, otherIncome: 0, deductions: 5_000_00, withheldTax: 0, churchTaxPct: 0, prepaymentIncomeTax: 0, prepaymentTradeTax: 0 });
    expect(r.usedChildAllowance).toBe(false);
    expect(r.incomeTax).toBe(0);
    expect(r.solidarity).toBe(0);
    expect(r.incomeTaxTotal).toBe(0);
  });

  it("feste ESt-Zu-/Abschläge (z. B. Kapitalerträge, Handwerkerleistungen) wirken auf die festzusetzende ESt", () => {
    const ohne = computeTaxes(250_000_00, profil);
    const mit = computeTaxes(250_000_00, { ...profil, incomeTaxAdjustment: 239_00 });
    expect(mit.incomeTax - ohne.incomeTax).toBe(239_00);
    expect(mit.settlementTotal - ohne.settlementTotal).toBe(239_00);
  });

  it("ohne Splitting: Grundtarif", () => {
    const r = computeTaxes(100_000_00, { ...profil, splitting: false, otherIncome: 0, deductions: 0, childAllowance: 0, childBenefit: 0, churchTaxPct: 0 });
    const ohneGewSt = incomeTaxTariff(100_000, 2026).tax * 100;
    expect(r.incomeTax).toBe(ohneGewSt - r.tradeTaxCredit);
  });
});

describe("projectProfit", () => {
  const basis = {
    bwaMonth: 10,
    bwaResultYtd: 200_000_00,
    afaYtd: 20_000_00,
    tradeTaxBookedYtd: 30_000_00,
    monthsAfterBwa: [10_000_00, 12_000_00],
    adjustment: 1_000_00,
    expectedClosing: 0,
  };
  // AfA-Rest = 20.000 / 10 × 2 = 4.000
  const steuerlich = 200_000_00 + 30_000_00 + 22_000_00 - 4_000_00 + 1_000_00;

  it("rechnet die in der BWA gebuchte Gewerbesteuer in BEIDEN Varianten zurück (nicht abziehbar)", () => {
    const r = projectProfit(basis);
    expect(r.high).toBe(steuerlich);
    expect(r.low).toBe(steuerlich);
  });
  it("günstige Variante zieht erwartete Abschlussbuchungen ab, die pessimistische nicht", () => {
    const r = projectProfit({ ...basis, expectedClosing: -15_000_00 });
    expect(r.high).toBe(steuerlich);
    expect(r.low).toBe(steuerlich - 15_000_00);
  });
  it("gewinnerhöhende Abschlussbuchungen machen die günstige Variante nicht schlechter als die pessimistische", () => {
    const r = projectProfit({ ...basis, expectedClosing: 5_000_00 });
    expect(r.low).toBe(r.high);
  });
  it("Monate ohne BWA: Buchungen plus übliche Abweichung zur BWA, pessimistisch mindestens der BWA-Durchschnitt", () => {
    const r = projectProfit({ ...basis, calibration: { deviation: 3_000_00, average: 15_000_00 } });
    // AfA je Monat 2.000 €; günstig 10.000+3.000 und 12.000+3.000, pessimistisch mindestens 15.000+2.000 vor AfA
    expect(r.low).toBe(steuerlich + 6_000_00);
    expect(r.high).toBe(steuerlich - 22_000_00 + 2 * 17_000_00);
  });
  it("ohne BWA zählt nur die Monatsprojektion; AfA aus der Vorgabe je Monat", () => {
    const r = projectProfit({
      bwaMonth: 0,
      bwaResultYtd: 0,
      afaYtd: 0,
      afaPerMonthFallback: 2_000_00,
      tradeTaxBookedYtd: 0,
      monthsAfterBwa: new Array(12).fill(15_000_00),
      adjustment: 0,
      expectedClosing: 0,
    });
    expect(r.low).toBe(12 * 15_000_00 - 12 * 2_000_00);
    expect(r.high).toBe(r.low);
  });
});

describe("calibrateToBwa", () => {
  it("vergleicht BWA (Gewerbesteuer zurückgerechnet) mit den Buchungen derselben Monate", () => {
    const k = calibrateToBwa([{ months: 10, resultYtd: 200_000_00, tradeTaxBooked: 30_000_00, afaYtd: 20_000_00, bookings: 210_000_00 }]);
    expect(k).toEqual({ average: 23_000_00, deviation: 4_000_00 });
  });
  it("fasst Vorjahr und laufendes Jahr nach Monaten gewichtet zusammen", () => {
    const k = calibrateToBwa([
      { months: 2, resultYtd: 20_000_00, tradeTaxBooked: 0, afaYtd: 0, bookings: 20_000_00 },
      { months: 10, resultYtd: 220_000_00, tradeTaxBooked: 0, afaYtd: 0, bookings: 196_000_00 },
    ]);
    expect(k).toEqual({ average: 20_000_00, deviation: 2_000_00 });
  });
  it("ohne BWA keine Angleichung", () => expect(calibrateToBwa([])).toBeNull());
});

describe("settlementPlanAmount", () => {
  it("nur nach oben: nie unter der festgelegten Untergrenze, Erstattungen ergeben 0", () => {
    expect(settlementPlanAmount(30_000_00, 25_000_00)).toBe(30_000_00);
    expect(settlementPlanAmount(20_000_00, 25_000_00)).toBe(25_000_00);
    expect(settlementPlanAmount(-5_000_00, null)).toBe(0);
  });
});
