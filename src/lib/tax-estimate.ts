// Ertragsteuer-Schätzung (ADR-0010): führt Steuerprofil, BWA-Kurzbericht und
// Monatsmatrix (Ist + Plan) zusammen, schätzt die Abschlusszahlung je Jahr,
// speichert den Verlauf und führt optional den Planposten "Nachzahlung" nach.
import { prisma } from "./db";
import { getCashflowMatrix } from "./analytics";
import { calibrateToBwa, computeTaxes, projectProfit, type BwaCalibration, settlementPlanAmount, type TaxProfileInput, type TaxResult } from "./income-tax";
import { todayUTC } from "./dates";
import { formatCents } from "./money";
import { log } from "./logger";

export type EstimateTrigger = "bwa" | "profil" | "wochenbericht" | "manuell";

export interface YearEstimate {
  year: number;
  /** Bescheid da und bezahlt – zählt nicht mehr zur Steuerrücklage. */
  settled: boolean;
  /** Stand der Daten: letzter BWA-Monat (0 = keine BWA für das Jahr). */
  bwaMonth: number;
  bwaSource: string | null;
  tariffYear: number;
  profit: { low: number; high: number; bwaResultYtd: number; tradeTaxBookedYtd: number; monthsAfterBwa: number; afaRest: number; adjustment: number; expectedClosing: number; calibration: BwaCalibration | null };
  low: TaxResult;
  high: TaxResult;
  /** Hinweise zur Güte (fehlender Tarif, keine BWA …). */
  notes: string[];
}

/** Profil-Datensatz → Eingabe für den Rechenkern. */
function toInput(p: {
  year: number; hebesatzPct: number; otherIncome: number; deductions: number; childAllowance: number; childBenefit: number;
  withheldTax: number; churchTaxPct: number; splitting: boolean; prepaymentIncomeTax: number; prepaymentTradeTax: number; incomeTaxAdjustment: number;
}): TaxProfileInput {
  return { ...p };
}

/** Gebuchte Gewerbesteuer (Kategorie „Gewerbesteuer“) im Jahr bis Monatsende. */
async function tradeTaxPaid(year: number, untilMonth: number): Promise<number> {
  if (untilMonth <= 0) return 0;
  const cat = await prisma.category.findFirst({ where: { name: "Gewerbesteuer", deletedAt: null, isGroup: false }, select: { id: true } });
  if (!cat) return 0;
  const agg = await prisma.transaction.aggregate({
    _sum: { amount: true },
    where: { categoryId: cat.id, bookingDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year, untilMonth, 1)) } },
  });
  return -(agg._sum.amount ?? 0); // Zahlungen sind negativ
}

/**
 * Gewinnwirksamer Saldo je Monat (Index 0 = Januar) aus der Monatsmatrix:
 * Vergangenheit = gebuchte Umsätze, Zukunft = Planposten, offene Posten,
 * Restbudgets (Basis, ohne Szenario). Ohne Kategorien mit notInProfit.
 */
async function monthlyProfitRelevant(year: number): Promise<number[]> {
  const today = todayUTC();
  const offset = today.getUTCFullYear() * 12 + today.getUTCMonth() - year * 12;
  const matrix = await getCashflowMatrix(0, 11, offset);
  const excluded = new Set(
    (await prisma.category.findMany({ where: { notInProfit: true }, select: { id: true } })).map((c) => c.id),
  );
  const sums = new Array(12).fill(0);
  for (const row of [...matrix.incomeRows, ...matrix.expenseRows]) {
    if (row.categoryId && excluded.has(row.categoryId)) continue;
    row.values.forEach((v, i) => { if (i < 12) sums[i] += v; });
  }
  return sums;
}

/** Ab so vielen BWA-Monaten reicht das eigene Jahr als Vergleich, davor zählt das Vorjahr mit. */
const MIN_OWN_MONTHS = 6;

/** Wie weit lag die BWA zuletzt über den Buchungen? Jahre mit Lücken in den Buchungen zählen nicht. */
async function loadCalibration(year: number, ownMonths: number[]): Promise<BwaCalibration | null> {
  const period = async (y: number, months: number[] | null) => {
    const report = await prisma.bwaReport.findFirst({ where: { year: y }, orderBy: { month: "desc" } });
    if (!report) return null;
    const booked = (months ?? (await monthlyProfitRelevant(y))).slice(0, report.month);
    if (booked.some((v) => v === 0)) return null;
    return {
      months: report.month, resultYtd: report.resultYtd, afaYtd: report.afaYtd,
      tradeTaxBooked: Math.max(0, await tradeTaxPaid(y, report.month)), bookings: booked.reduce((s, v) => s + v, 0),
    };
  };
  const own = await period(year, ownMonths);
  const previous = own && own.months >= MIN_OWN_MONTHS ? null : await period(year - 1, null);
  return calibrateToBwa([own, previous].filter((p) => p !== null));
}

/** Schätzung für ein Jahr (ohne zu speichern). null = kein Steuerprofil. */
export async function estimateYear(year: number): Promise<YearEstimate | null> {
  const profile = await prisma.taxProfile.findUnique({ where: { year } });
  if (!profile) return null;
  const notes: string[] = [];

  const bwa = await prisma.bwaReport.findFirst({ where: { year }, orderBy: { month: "desc" } });
  const bwaMonth = bwa?.month ?? 0;
  let afaFallback = 0;
  if (!bwa) {
    const prev = await prisma.bwaReport.findFirst({ where: { year: year - 1 }, orderBy: { month: "desc" } });
    afaFallback = prev ? Math.round(prev.afaYtd / prev.month) : 0;
    notes.push(prev
      ? `Noch keine BWA für ${year}: Gewinn nur aus Ist und Plan, Abschreibungen wie ${year - 1}.`
      : `Noch keine BWA für ${year}: Gewinn nur aus Ist und Plan, ohne Abschreibungen.`);
  }
  const months = await monthlyProfitRelevant(year);
  const monthsAfterBwa = months.slice(bwaMonth);
  const tradeTaxBookedYtd = await tradeTaxPaid(year, bwaMonth);

  const calibration = bwaMonth < 12 ? await loadCalibration(year, months) : null;

  const proj = projectProfit({
    calibration,
    bwaMonth,
    bwaResultYtd: bwa?.resultYtd ?? 0,
    afaYtd: bwa?.afaYtd ?? 0,
    afaPerMonthFallback: afaFallback,
    tradeTaxBookedYtd,
    monthsAfterBwa,
    adjustment: profile.profitAdjustment,
    expectedClosing: profile.expectedClosing,
  });
  const input = toInput(profile);
  const low = computeTaxes(proj.low, input);
  const high = computeTaxes(proj.high, input);
  if (high.tariffYear !== year) notes.push(`Tarif ${year} noch nicht hinterlegt – gerechnet mit dem Tarif ${high.tariffYear}.`);
  if (bwaMonth < 12) {
    notes.push(calibration
      ? `Monate ohne BWA vorläufig aus Ist-Umsätzen und Plan, je Monat ${formatCents(calibration.deviation)} angeglichen (übliche Abweichung zur BWA). Pessimistisch mindestens der BWA-Durchschnitt von ${formatCents(calibration.average)}.`
      : "Monate ohne BWA vorläufig aus Ist-Umsätzen und Plan (Basis, ohne Szenario).");
    notes.push("Sonderabschreibungen nicht berücksichtigt.");
  }

  return {
    year,
    settled: profile.settled,
    bwaMonth,
    bwaSource: bwa?.source ?? null,
    tariffYear: high.tariffYear,
    profit: {
      low: proj.low, high: proj.high, bwaResultYtd: bwa?.resultYtd ?? 0, tradeTaxBookedYtd,
      monthsAfterBwa: monthsAfterBwa.reduce((s, v) => s + v, 0), afaRest: proj.afaRest, adjustment: profile.profitAdjustment,
      expectedClosing: Math.min(0, profile.expectedClosing), calibration,
    },
    low,
    high,
    notes,
  };
}

/** Alle Jahre mit Steuerprofil, aufsteigend. */
export async function estimateAllYears(): Promise<YearEstimate[]> {
  const years = (await prisma.taxProfile.findMany({ select: { year: true }, orderBy: { year: "asc" } })).map((p) => p.year);
  const out: YearEstimate[] = [];
  for (const y of years) {
    const e = await estimateYear(y);
    if (e) out.push(e);
  }
  return out;
}

/**
 * Schätzt alle Jahre mit Profil, speichert je Jahr einen Verlaufseintrag und
 * führt verknüpfte Planposten "Nachzahlung (Schätzung)" nach (nie unter der
 * festgelegten Untergrenze).
 */
export async function recordTaxEstimates(trigger: EstimateTrigger): Promise<YearEstimate[]> {
  const estimates = await estimateAllYears();
  for (const e of estimates) {
    await prisma.taxEstimate.create({
      data: {
        year: e.year, trigger, bwaMonth: e.bwaMonth,
        profitLow: e.profit.low, profitHigh: e.profit.high,
        incomeTaxHigh: e.high.incomeTaxTotal, tradeTaxHigh: e.high.tradeTax,
        settlementLow: e.low.settlementTotal, settlementHigh: e.high.settlementTotal,
        detail: JSON.parse(JSON.stringify({ profit: e.profit, low: e.low, high: e.high, notes: e.notes })),
      },
    });
    await syncSettlementItem(e);
  }
  log.info("steuerschaetzung_gespeichert", { trigger, jahre: estimates.map((e) => e.year).join(",") });
  return estimates;
}

async function syncSettlementItem(e: YearEstimate): Promise<void> {
  const profile = await prisma.taxProfile.findUnique({ where: { year: e.year } });
  if (!profile?.settlementPlannedItemId) return;
  const item = await prisma.plannedItem.findUnique({ where: { id: profile.settlementPlannedItemId } });
  if (!item || !item.active) return;
  const target = -settlementPlanAmount(e.high.settlementTotal, profile.settlementFloor);
  if (target === item.amount) return;
  const stamp = todayUTC().toLocaleDateString("de-DE", { timeZone: "UTC" });
  const base = (item.note ?? "").replace(/\s*\[Steuerschätzung [^\]]*\]$/, "");
  await prisma.plannedItem.update({
    where: { id: item.id },
    data: {
      amount: target,
      note: `${base} [Steuerschätzung ${stamp}: pessimistisch ${formatCents(e.high.settlementTotal)}, Untergrenze ${formatCents(profile.settlementFloor ?? 0)}]`.trim(),
    },
  });
  log.info("steuerschaetzung_planposten", { jahr: e.year, betrag: target });
}

/** Wöchentlicher Lauf (Scheduler): einmal je Kalenderwoche. */
export async function runWeeklyTaxEstimateIfDue(lastRunISO: string | null, now = new Date()): Promise<boolean> {
  const weekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
  if (lastRunISO && new Date(lastRunISO).getTime() >= weekStart.getTime()) return false;
  if ((await prisma.taxProfile.count()) === 0) return false;
  await recordTaxEstimates("wochenbericht");
  return true;
}
