import { cache } from "react";
import { prisma } from "./db";
import { INCLUDED_ACCOUNT } from "./queries";
import { getPlanningSettings } from "./planning";
import { getSevdeskToken } from "./settings";
import { fetchVatEntries } from "./sevdesk";
import { addMonths, todayUTC } from "./dates";
import { vatDueDate } from "./tax-reserve";
import { nextVatPrepayment, resolveVatPeriod, type VatPrepayment, type VatReturn } from "./vat-sources";

export interface VatPeriod {
  label: string; // "Jul 2026"
  periodStart: Date;
  periodEnd: Date; // exklusiv
  dueDate: Date; // Fälligkeit der Voranmeldung (siehe vatDueDate)
  vatOnRevenue: number; // USt auf Erlöse (Cent)
  vatOnCost: number; // Vorsteuer (Cent)
  vatPayable: number; // Zahllast (Cent, positiv = zahlen)
  isEstimate: boolean;
  paid: boolean;
  /** Tag der gefundenen Abbuchung (nur mit Voranmeldung). */
  paidOn: Date | null;
  /** Herkunft der Zahllast: Voranmeldung des Steuerberaters oder Schätzung. */
  basis: "voranmeldung" | "schaetzung";
  /** Schätzung nach dem Schnitt der letzten drei Voranmeldungen. */
  averaged: boolean;
  /** Darin abgezogene Sondervorauszahlung (Cent). */
  prepaymentDeducted: number;
}

/** Voranmeldungen aus den BWA-PDFs (ADR-0012). */
export const getVatReturns = cache(async (): Promise<VatReturn[]> => {
  const rows = await prisma.bwaReport.findMany({ where: { vatPayable: { not: null } }, orderBy: [{ year: "asc" }, { month: "asc" }] });
  return rows.map((r) => ({
    year: r.year, month: r.month, payable: r.vatPayable ?? 0, prepaymentDeducted: r.vatPrepaymentDeducted,
    nextPrepayment: r.vatNextPrepayment, output: r.vatOutput, input: r.vatInput,
  }));
});

/** Abbuchungen, deren Betrag genau zu einer Voranmeldung passt – nur zur Kontrolle „bezahlt“. */
export const getVatBookings = cache(async (): Promise<{ date: Date; amount: number }[]> => {
  const returns = await getVatReturns();
  if (returns.length === 0) return [];
  const amounts = returns.flatMap((r) => [r.payable, r.nextPrepayment ?? 0, r.payable + (r.nextPrepayment ?? 0)]).filter((a) => a > 0);
  const txs = await prisma.transaction.findMany({
    where: { amount: { in: amounts.map((a) => -a) }, account: INCLUDED_ACCOUNT },
    select: { bookingDate: true, amount: true },
    orderBy: { bookingDate: "asc" },
  });
  return txs.map((t) => ({ date: t.bookingDate, amount: t.amount }));
});

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/**
 * USt-Zahllast je Voranmeldungszeitraum. Führend ist die Voranmeldung des
 * Steuerberaters (ADR-0012, nur bei monatlichem Zyklus). Sonst Schätzung:
 * bevorzugt echte sevDesk-Steuerbeträge
 * (nur Belege/Rechnungen in EUR mit MwSt > 0); ohne Token wird aus den gebuchten
 * Umsätzen bei einheitlichem Satz geschätzt. Standard-Zyklus: monatlich.
 * Abgelaufene Zeiträume, deren Zahlung noch ansteht, sind immer enthalten –
 * auch wenn periodsBack kleiner ist.
 */
export const getVatForecast = cache(async (periodsBack = 2, periodsForward = 2): Promise<{
  ratePercent: number;
  cycle: "monthly" | "quarterly";
  basis: "soll" | "ist";
  /** Dauerfristverlängerung aktiv. */
  extension: boolean;
  source: "sevdesk" | "geschätzt";
  periods: VatPeriod[];
  /** Sondervorauszahlung fürs laufende Jahr (nur mit Dauerfristverlängerung). */
  prepayment: VatPrepayment | null;
}> => {
  const { vatRatePercent, vatCycle, vatBasis, vatExtension } = await getPlanningSettings();
  const today = todayUTC();
  const stepMonths = vatCycle === "monthly" ? 1 : 3;
  const curMonth = today.getUTCMonth();
  const periodStartMonth = vatCycle === "monthly" ? curMonth : Math.floor(curMonth / stepMonths) * stepMonths;
  const base = new Date(Date.UTC(today.getUTCFullYear(), periodStartMonth, 1));

  // 1) Echte Steuerdaten aus sevDesk (falls verfügbar).
  const token = await getSevdeskToken();
  let vat: Awaited<ReturnType<typeof fetchVatEntries>> | null = null;
  if (token) {
    try {
      vat = await fetchVatEntries(token, vatBasis);
    } catch {
      vat = null;
    }
  }

  // 2) Fallback: Schätzung aus Umsätzen bei einheitlichem Satz.
  const rate = vatRatePercent / 100;
  const categories = vat ? [] : await prisma.category.findMany({ where: { deletedAt: null }, select: { id: true, kind: true } });
  const incomeIds = new Set(categories.filter((c) => c.kind === "INCOME").map((c) => c.id));

  const [returns, bookings] = vatCycle === "monthly" ? await Promise.all([getVatReturns(), getVatBookings()]) : [[], []];
  const periods: VatPeriod[] = [];
  const back = Math.max(periodsBack, vatCycle === "monthly" && vatExtension ? 2 : 1);
  for (let i = -back; i <= periodsForward; i++) {
    const periodStart = addMonths(base, i * stepMonths);
    const periodEnd = addMonths(periodStart, stepMonths);
    const dueDate = vatDueDate(periodEnd, vatExtension);

    let vatOnRevenue = 0;
    let vatOnCost = 0;
    if (vat) {
      // Über alle Monate des Zeitraums summieren (bei monatlich = ein Monat).
      for (let m = new Date(periodStart); m < periodEnd; m = addMonths(m, 1)) {
        const k = monthKey(m);
        vatOnRevenue += vat.outputByMonth[k] ?? 0;
        vatOnCost += vat.inputByMonth[k] ?? 0;
      }
    } else {
      const txs = await prisma.transaction.findMany({
        where: { bookingDate: { gte: periodStart, lt: periodEnd }, account: INCLUDED_ACCOUNT },
        select: { amount: true, categoryId: true },
      });
      let revenueNet = 0;
      let costNet = 0;
      for (const t of txs) {
        const isIncome = t.categoryId ? incomeIds.has(t.categoryId) : t.amount > 0;
        const net = Math.abs(t.amount) / (1 + rate);
        if (isIncome) revenueNet += net;
        else costNet += net;
      }
      vatOnRevenue = Math.round(revenueNet * rate);
      vatOnCost = Math.round(costNet * rate);
    }

    const label = vatCycle === "quarterly"
      ? `Q${Math.floor(periodStart.getUTCMonth() / 3) + 1} ${periodStart.getUTCFullYear()}`
      : `${MONTHS[periodStart.getUTCMonth()]} ${periodStart.getUTCFullYear()}`;

    const r = resolveVatPeriod({
      period: { periodStart, periodEnd, dueDate }, today, returns, transactions: bookings,
      fallback: { output: vatOnRevenue, input: vatOnCost },
    });
    periods.push({
      label,
      periodStart,
      periodEnd,
      dueDate,
      vatOnRevenue: r.output,
      vatOnCost: r.input,
      vatPayable: r.payable,
      isEstimate: periodEnd > today,
      paid: r.paid,
      paidOn: r.paidOn,
      basis: r.source,
      averaged: r.averaged,
      prepaymentDeducted: r.prepaymentDeducted,
    });
  }

  // Sondervorauszahlung: entsteht mit Ablauf des Dezembers, fällig am 10. Februar.
  const december = periods.find((p) => p.periodStart.getUTCMonth() === 11 && p.periodEnd <= today);
  const prepayment = vatExtension && vatCycle === "monthly" && december
    ? nextVatPrepayment({
        year: december.periodStart.getUTCFullYear(), decemberBeforeDeduction: december.vatPayable + december.prepaymentDeducted,
        returns, transactions: bookings, today, dueDate: december.dueDate,
      })
    : null;
  return { ratePercent: vatRatePercent, cycle: vatCycle, basis: vatBasis, extension: vatExtension, source: vat ? "sevdesk" : "geschätzt", periods, prepayment };
});
