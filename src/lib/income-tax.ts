// Ertragsteuer-Schätzung (ADR-0010): Einkommensteuer, Solidaritätszuschlag,
// Kirchensteuer und Gewerbesteuer für einen Einzelunternehmer aus dem
// Gewinn eines Jahres. Reine Funktionen ohne Datenbankzugriff.
//
// Geldbeträge kommen und gehen als Cent (Integer). Der Tarif selbst rechnet
// in Euro, so wie § 32a EStG es vorgibt (Abrundung auf volle Euro).
// Bewusst vereinfacht: keine Hinzurechnungen/Kürzungen bei der GewSt, keine
// Progressionsvorbehalte, keine Sonderabschreibungen. Ergebnis = Planungswert,
// keine Steuerberechnung im Rechtssinn.

/** Tarifparameter § 32a Abs. 1 EStG je Veranlagungsjahr. */
interface Tariff {
  basicAllowance: number; // Grundfreibetrag
  zone2End: number;
  zone3End: number;
  zone4End: number;
  zone2: [number, number]; // (y·a + b)·y
  zone3: [number, number, number]; // (z·a + b)·z + c
  zone4: [number, number]; // a·x − b
  zone5: [number, number]; // a·x − b
  /** Freigrenze Soli bei Zusammenveranlagung (Grundtarif = Hälfte). */
  soliExemptionJoint: number;
}

const TARIFFS: Record<number, Tariff> = {
  2024: {
    basicAllowance: 11_784, zone2End: 17_005, zone3End: 66_760, zone4End: 277_825,
    zone2: [954.8, 1_400], zone3: [181.19, 2_397, 991.21], zone4: [0.42, 10_636.31], zone5: [0.45, 18_971.06],
    soliExemptionJoint: 36_260,
  },
  2025: {
    basicAllowance: 12_096, zone2End: 17_443, zone3End: 68_480, zone4End: 277_825,
    zone2: [932.3, 1_400], zone3: [176.64, 2_397, 1_015.13], zone4: [0.42, 10_911.92], zone5: [0.45, 19_246.67],
    soliExemptionJoint: 39_900,
  },
  2026: {
    basicAllowance: 12_348, zone2End: 17_799, zone3End: 69_878, zone4End: 277_825,
    zone2: [914.51, 1_400], zone3: [173.1, 2_397, 1_034.87], zone4: [0.42, 11_135.63], zone5: [0.45, 19_470.38],
    soliExemptionJoint: 40_700,
  },
};

const KNOWN_YEARS = Object.keys(TARIFFS).map(Number).sort((a, b) => a - b);

/** Tarif des Jahres oder – wenn (noch) nicht hinterlegt – der nächstliegende. */
function tariffFor(year: number): { tariff: Tariff; tariffYear: number } {
  const exact = TARIFFS[year];
  if (exact) return { tariff: exact, tariffYear: year };
  const tariffYear = year > KNOWN_YEARS[KNOWN_YEARS.length - 1] ? KNOWN_YEARS[KNOWN_YEARS.length - 1] : KNOWN_YEARS[0];
  return { tariff: TARIFFS[tariffYear], tariffYear };
}

/** Einkommensteuer nach Grundtarif (Euro, abgerundet), § 32a Abs. 1 EStG. */
export function incomeTaxTariff(taxableIncomeEur: number, year: number): { tax: number; tariffYear: number } {
  const { tariff: t, tariffYear } = tariffFor(year);
  const x = Math.floor(taxableIncomeEur);
  let tax: number;
  if (x <= t.basicAllowance) tax = 0;
  else if (x <= t.zone2End) {
    const y = (x - t.basicAllowance) / 10_000;
    tax = (t.zone2[0] * y + t.zone2[1]) * y;
  } else if (x <= t.zone3End) {
    const z = (x - t.zone2End) / 10_000;
    tax = (t.zone3[0] * z + t.zone3[1]) * z + t.zone3[2];
  } else if (x <= t.zone4End) tax = t.zone4[0] * x - t.zone4[1];
  else tax = t.zone5[0] * x - t.zone5[1];
  return { tax: Math.max(0, Math.floor(tax)), tariffYear };
}

/** Tarif mit oder ohne Splitting (§ 32a Abs. 5 EStG), Euro. */
function tariffTax(taxableIncomeEur: number, year: number, splitting: boolean): number {
  if (taxableIncomeEur <= 0) return 0;
  return splitting
    ? 2 * incomeTaxTariff(taxableIncomeEur / 2, year).tax
    : incomeTaxTariff(taxableIncomeEur, year).tax;
}

const GEWST_ALLOWANCE_EUR = 24_500;
const GEWST_RATE = 0.035;

/**
 * Gewerbesteuer: Gewerbeertrag (hier = Gewinn) auf volle 100 € abrunden,
 * Freibetrag 24.500 € abziehen, Messzahl 3,5 % → Messbetrag; × Hebesatz.
 * Ergebnis in Cent: assessmentBase = Steuermessbetrag, tax = Gewerbesteuer.
 */
export function tradeTax(profitCents: number, hebesatzPct: number): { assessmentBase: number; tax: number } {
  const profitEur = Math.floor(profitCents / 100 / 100) * 100;
  const base = Math.max(0, profitEur - GEWST_ALLOWANCE_EUR);
  const assessmentBaseCents = Math.floor(base * GEWST_RATE * 100);
  const taxCents = Math.round((assessmentBaseCents * hebesatzPct) / 100);
  return { assessmentBase: assessmentBaseCents, tax: taxCents };
}

/** Angaben je Veranlagungsjahr (Cent). Kommen aus dem letzten Bescheid. */
export interface TaxProfileInput {
  year: number;
  hebesatzPct: number;
  /** Summe der übrigen Einkünfte (z. B. nichtselbständige Arbeit, Vermietung). */
  otherIncome: number;
  /** Sonderausgaben + außergewöhnliche Belastungen (vom Einkommen abzuziehen). */
  deductions: number;
  /** Freibeträge für Kinder gesamt (für die Günstigerprüfung). */
  childAllowance: number;
  /** Im Jahr erhaltenes Kindergeld (wird bei Freibetrag hinzugerechnet). */
  childBenefit: number;
  /** Anrechenbare Abzugsteuern (Lohnsteuer, KiSt/Soli vom Lohn). */
  withheldTax: number;
  /** Kirchensteuersatz in % (NRW 9, 0 = keine). */
  churchTaxPct: number;
  /** Zusammenveranlagung (Splitting). */
  splitting: boolean;
  /** Festgesetzte Vorauszahlungen für das Jahr: ESt inkl. Soli/KiSt. */
  prepaymentIncomeTax: number;
  /** Festgesetzte Gewerbesteuer-Vorauszahlungen für das Jahr. */
  prepaymentTradeTax: number;
  /**
   * Feste Zu-/Abschläge zur festzusetzenden ESt, die nicht vom Gewinn abhängen
   * (z. B. Steuer nach § 32d auf Kapitalerträge +, Handwerkerleistungen −).
   */
  incomeTaxAdjustment?: number;
}

export interface TaxResult {
  tariffYear: number;
  taxableIncome: number;
  usedChildAllowance: boolean;
  tradeTaxAssessmentBase: number;
  tradeTax: number;
  /** Steuerermäßigung § 35 EStG (Anrechnung GewSt). */
  tradeTaxCredit: number;
  /** Festzusetzende Einkommensteuer (nach § 35, inkl. Kindergeld-Hinzurechnung). */
  incomeTax: number;
  solidarity: number;
  churchTax: number;
  /** ESt + Soli + KiSt. */
  incomeTaxTotal: number;
  /** Abschlusszahlung ESt (+) bzw. Erstattung (−): Summe − Abzugsteuern − Vorauszahlungen. */
  settlementIncomeTax: number;
  /** Abschlusszahlung GewSt (+) bzw. Erstattung (−). */
  settlementTradeTax: number;
  settlementTotal: number;
}

const floorCents = (eur: number) => Math.floor(eur * 100);

/** Steuern eines Jahres aus dem Gewinn (Cent) und den Profilangaben. */
export function computeTaxes(profitCents: number, p: TaxProfileInput): TaxResult {
  const year = p.year;
  const { tariffYear, tariff } = { ...tariffFor(year) };
  const gew = tradeTax(profitCents, p.hebesatzPct);

  const incomeEur = (profitCents + p.otherIncome - p.deductions) / 100;
  const withAllowanceEur = incomeEur - p.childAllowance / 100;
  const childBenefitEur = p.childBenefit / 100;
  const taxWith = tariffTax(withAllowanceEur, year, p.splitting);
  const taxWithout = tariffTax(incomeEur, year, p.splitting);
  // Günstigerprüfung (§ 31 EStG): Freibetrag nur, wenn er mehr bringt als das Kindergeld.
  const usedChildAllowance = p.childAllowance > 0 && taxWith + childBenefitEur < taxWithout;
  const tariffAmount = usedChildAllowance ? taxWith : taxWithout;

  // § 35 EStG: 4,0 × Messbetrag, höchstens tatsächliche GewSt und tarifliche ESt.
  const creditEur = Math.min((4 * gew.assessmentBase) / 100, gew.tax / 100, tariffAmount);
  const incomeTax = Math.max(0, tariffAmount + (usedChildAllowance ? childBenefitEur : 0) - creditEur);

  // Soli und KiSt immer mit Kinderfreibeträgen (§ 3 Abs. 2a SolZG, § 51a Abs. 2 EStG);
  // § 35 mindert nur den Soli, nicht die KiSt (§ 51a Abs. 2 Satz 3 EStG).
  const soliBase = Math.max(0, taxWith - Math.min(creditEur, taxWith));
  const exemption = p.splitting ? tariff.soliExemptionJoint : tariff.soliExemptionJoint / 2;
  const solidarity = Math.max(0, Math.min(0.055 * soliBase, 0.119 * (soliBase - exemption)));
  const churchTax = (p.churchTaxPct / 100) * taxWith;

  const incomeTaxC = Math.max(0, Math.round(incomeTax * 100) + (p.incomeTaxAdjustment ?? 0));
  const solidarityC = floorCents(solidarity);
  const churchTaxC = floorCents(churchTax);
  const incomeTaxTotal = incomeTaxC + solidarityC + churchTaxC;
  const settlementIncomeTax = incomeTaxTotal - p.withheldTax - p.prepaymentIncomeTax;
  const settlementTradeTax = gew.tax - p.prepaymentTradeTax;

  return {
    tariffYear,
    taxableIncome: Math.round((usedChildAllowance ? withAllowanceEur : incomeEur) * 100),
    usedChildAllowance,
    tradeTaxAssessmentBase: gew.assessmentBase,
    tradeTax: gew.tax,
    tradeTaxCredit: Math.round(creditEur * 100),
    incomeTax: incomeTaxC,
    solidarity: solidarityC,
    churchTax: churchTaxC,
    incomeTaxTotal,
    settlementIncomeTax,
    settlementTradeTax,
    settlementTotal: settlementIncomeTax + settlementTradeTax,
  };
}

export interface ProfitProjectionInput {
  /** Letzter Monat mit BWA (1–12), 0 = keine BWA für das Jahr. */
  bwaMonth: number;
  /** Ergebnis der Einnahmen-Ausgaben-BWA kumuliert bis bwaMonth. */
  bwaResultYtd: number;
  /** Abschreibungen laut BWA kumuliert bis bwaMonth. */
  afaYtd: number;
  /** AfA je Monat, wenn es (noch) keine BWA im Jahr gibt (z. B. aus dem Vorjahr). */
  afaPerMonthFallback?: number;
  /** In der BWA als Ausgabe gebuchte Gewerbesteuer bis bwaMonth (steuerlich nicht abziehbar). */
  tradeTaxBookedYtd: number;
  /** Gewinnwirksamer Saldo je Monat nach der BWA (Ist bzw. Plan), Monate bwaMonth+1 … 12. */
  monthsAfterBwa: number[];
  /** Pauschale Korrektur, gilt in beiden Varianten. */
  adjustment: number;
  /** Erwartete, noch unsichere Abschlussbuchungen (negativ = gewinnmindernd). */
  expectedClosing: number;
  /** Angleichung der Monate ohne BWA an die BWA; null = nicht möglich. */
  calibration?: BwaCalibration | null;
}

/** Je Monat, nach Abschreibung, Gewerbesteuer zurückgerechnet (Cent). */
export interface BwaCalibration {
  /** Durchschnittlicher Gewinn laut BWA. */
  average: number;
  /** Um so viel lag die BWA im Schnitt über den eigenen Buchungen. */
  deviation: number;
}

/** Vergleicht BWA-Zeiträume mit den gewinnwirksamen Buchungen derselben Monate. */
export function calibrateToBwa(
  periods: { months: number; resultYtd: number; tradeTaxBooked: number; afaYtd: number; bookings: number }[],
): BwaCalibration | null {
  const months = periods.reduce((s, p) => s + p.months, 0);
  if (months === 0) return null;
  const bwa = periods.reduce((s, p) => s + p.resultYtd + p.tradeTaxBooked, 0);
  const booked = periods.reduce((s, p) => s + p.bookings - p.afaYtd, 0);
  return { average: Math.round(bwa / months), deviation: Math.round((bwa - booked) / months) };
}

/**
 * Gewinn-Hochrechnung fürs Jahr (Cent).
 * high = BWA + gebuchte Gewerbesteuer (nie abziehbar, § 4 Abs. 5b EStG)
 *        + Folgemonate − restliche AfA + Korrektur (pessimistisch)
 * low  = wie high, zusätzlich mit erwarteten Abschlussbuchungen (günstig)
 * Monate ohne BWA werden um die übliche Abweichung zur BWA angehoben; high setzt
 * sie mindestens mit dem BWA-Durchschnitt an (ADR-0012).
 */
export function projectProfit(i: ProfitProjectionInput): { low: number; high: number; afaRest: number } {
  const remaining = Math.max(0, 12 - i.bwaMonth);
  const afaPerMonth = i.bwaMonth > 0 ? i.afaYtd / i.bwaMonth : (i.afaPerMonthFallback ?? 0);
  const afaRest = Math.round(afaPerMonth * remaining);
  const expected = i.monthsAfterBwa.map((v) => v + (i.calibration?.deviation ?? 0));
  const floor = i.calibration ? i.calibration.average + afaPerMonth : -Infinity;
  const sum = (values: number[]) => Math.round(values.reduce((s, v) => s + v, 0));
  const fixed = i.bwaResultYtd + Math.max(0, i.tradeTaxBookedYtd) - afaRest + i.adjustment;
  return {
    low: fixed + sum(expected) + Math.min(0, i.expectedClosing),
    high: fixed + sum(expected.map((v) => Math.max(v, floor))),
    afaRest,
  };
}

/**
 * Betrag für den Planposten „Nachzahlung (Schätzung)“ (positiv, Cent):
 * nie unter der vom Nutzer festgelegten Untergrenze, Erstattungen → 0.
 */
export function settlementPlanAmount(settlementCents: number, floorCentsValue: number | null): number {
  return Math.max(0, settlementCents, floorCentsValue ?? 0);
}
