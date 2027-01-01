import { prisma } from "./db";
import type { CatNode } from "./category-tree";
import { addDays, addMonths, isoDate, startOfDayUTC, todayUTC } from "./dates";
import { getPlanEvents, getScenarioConfig, getTotalBalanceCents, getTransferCategoryIds, INCLUDED_ACCOUNT } from "./queries";
import { getBudgetAnnualByCategory } from "./budgets";
import { budgetAnnualCents, isBudgetActiveOn } from "./budget";
import { bookedShareByDay, budgetRowStatus, projectMonthEnd } from "./budget-projection";

export type Granularity = "week" | "month" | "year";

export interface Period {
  key: string;
  label: string;
  start: Date;
  end: Date; // exklusiv
}

function mondayOfWeek(d: Date): Date {
  const base = startOfDayUTC(d);
  const dow = base.getUTCDay(); // 0=So..6=Sa
  const diff = (dow + 6) % 7; // Tage seit Montag
  return addDays(base, -diff);
}

function isoWeek(d: Date): number {
  const date = startOfDayUTC(d);
  // ISO-8601 Wochennummer
  const day = (date.getUTCDay() + 6) % 7;
  const thursday = addDays(date, 3 - day);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  const week1Monday = addDays(firstThursday, -firstDay);
  return Math.floor((thursday.getTime() - week1Monday.getTime()) / (7 * 86400000)) + 1;
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

/** Erzeugt die Spalten-Zeiträume je nach Granularität. */
export function buildPeriods(granularity: Granularity, ref: Date = todayUTC()): Period[] {
  const periods: Period[] = [];
  if (granularity === "month") {
    const year = ref.getUTCFullYear();
    for (let m = 0; m < 12; m++) {
      const start = new Date(Date.UTC(year, m, 1));
      periods.push({ key: `${year}-${m + 1}`, label: MONTHS[m], start, end: addMonths(start, 1) });
    }
  } else if (granularity === "week") {
    const thisMonday = mondayOfWeek(ref);
    for (let i = 11; i >= 0; i--) {
      const start = addDays(thisMonday, -7 * i);
      periods.push({ key: `w-${start.toISOString().slice(0, 10)}`, label: `KW${isoWeek(start)}`, start, end: addDays(start, 7) });
    }
  } else {
    const year = ref.getUTCFullYear();
    for (let y = year - 3; y <= year; y++) {
      const start = new Date(Date.UTC(y, 0, 1));
      periods.push({ key: `y-${y}`, label: String(y), start, end: new Date(Date.UTC(y + 1, 0, 1)) });
    }
  }
  return periods;
}

export interface BreakdownRow {
  categoryId: string | null;
  name: string;
  kind: "INCOME" | "EXPENSE" | "MIXED";
  color: string;
  annualBudget: number; // Cent
  values: number[]; // signierte Summe je Periode (Cent)
  yearActual: number; // Betrag (Magnitude) laufendes Kalenderjahr (Cent)
  budgetPct: number | null; // Anteil Jahresbudget verbraucht (0..>1), null wenn kein Budget
}

export interface BreakdownResult {
  granularity: Granularity;
  periods: Period[];
  periodBudgetDivisor: number; // 12 (Monat), 52 (Woche), 1 (Jahr)
  yearElapsedFraction: number; // Anteil des Bezugsjahres, der bereits vergangen ist (0..1)
  incomeRows: BreakdownRow[];
  expenseRows: BreakdownRow[];
  /** Kategorien inkl. Überkategorie-Zuordnung – für die gruppierte Anzeige. */
  categories: CatNode[];
}

/**
 * Tabellarische Kategorien-Auswertung: Summen je Kategorie und Periode,
 * plus Verbrauch gegen das Jahresbudget.
 */
export async function getCategoryBreakdown(
  granularity: Granularity = "month",
  offset = 0, // 0 = aktuell; jede Stufe verschiebt das Fenster um eine volle Periode zurück
): Promise<BreakdownResult> {
  const base = todayUTC();
  const back = Math.max(0, Math.floor(offset));
  let ref = base;
  if (back > 0) {
    if (granularity === "month") ref = addMonths(base, -12 * back);
    else if (granularity === "week") ref = addDays(base, -7 * 12 * back);
    else ref = new Date(Date.UTC(base.getUTCFullYear() - 4 * back, base.getUTCMonth(), base.getUTCDate()));
  }
  const periods = buildPeriods(granularity, ref);
  const rangeStart = periods[0].start;
  const rangeEnd = periods[periods.length - 1].end;
  const yearStart = new Date(Date.UTC(ref.getUTCFullYear(), 0, 1));
  const yearEnd = new Date(Date.UTC(ref.getUTCFullYear() + 1, 0, 1));

  const [categories, txs, yearTxs, budgetByCat, transferIds] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: rangeStart, lt: rangeEnd }, account: INCLUDED_ACCOUNT },
      select: { categoryId: true, amount: true, bookingDate: true },
    }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: yearStart, lt: yearEnd }, account: INCLUDED_ACCOUNT },
      select: { categoryId: true, amount: true },
    }),
    getBudgetAnnualByCategory(ref),
    getTransferCategoryIds(),
  ]);

  const divisor = granularity === "month" ? 12 : granularity === "week" ? 52 : 1;

  // Summen je Kategorie × Periode
  const key = (id: string | null) => id ?? "__none__";
  const periodSums = new Map<string, number[]>();
  const initRow = (k: string) => {
    if (!periodSums.has(k)) periodSums.set(k, new Array(periods.length).fill(0));
    return periodSums.get(k)!;
  };
  for (const t of txs) {
    if (t.categoryId && transferIds.has(t.categoryId)) continue; // Geldtransfer neutral
    const idx = periods.findIndex(
      (p) => t.bookingDate.getTime() >= p.start.getTime() && t.bookingDate.getTime() < p.end.getTime(),
    );
    if (idx < 0) continue;
    initRow(key(t.categoryId))[idx] += t.amount;
  }
  const yearSums = new Map<string, number>();
  for (const t of yearTxs) {
    if (t.categoryId && transferIds.has(t.categoryId)) continue;
    yearSums.set(key(t.categoryId), (yearSums.get(key(t.categoryId)) ?? 0) + t.amount);
  }

  const catInfo = new Map(categories.map((c) => [c.id, c]));
  const buildRow = (k: string): BreakdownRow => {
    const cat = k === "__none__" ? null : catInfo.get(k);
    const yearActual = Math.abs(yearSums.get(k) ?? 0);
    const annualBudget = cat ? (budgetByCat.get(cat.id) ?? 0) : 0;
    return {
      categoryId: cat?.id ?? null,
      name: cat?.name ?? "Ohne Kategorie",
      kind: cat?.kind ?? "MIXED",
      color: cat?.color ?? "#94a3b8",
      annualBudget,
      values: periodSums.get(k) ?? new Array(periods.length).fill(0),
      yearActual,
      budgetPct: annualBudget > 0 ? yearActual / annualBudget : null,
    };
  };

  const allKeys = new Set<string>([
    ...categories.map((c) => c.id),
    ...periodSums.keys(),
    ...yearSums.keys(),
  ]);
  const rows = [...allKeys].map(buildRow).filter((r) => {
    // Zeilen ohne jegliche Bewegung und ohne Budget ausblenden
    const hasData = r.values.some((v) => v !== 0) || r.yearActual !== 0 || r.annualBudget > 0;
    return hasData;
  });

  // Verstrichener Anteil des Bezugsjahres (für die Budget-Hochrechnung). Bei
  // abgeschlossenen (vergangenen) Jahren = 1.
  const yearElapsedFraction = Math.min(
    1,
    Math.max(0, (base.getTime() - yearStart.getTime()) / (yearEnd.getTime() - yearStart.getTime())),
  );

  return {
    granularity,
    periods,
    periodBudgetDivisor: divisor,
    yearElapsedFraction,
    categories: categories.map((c) => ({
      id: c.id, name: c.name, kind: c.kind, color: c.color, parentId: c.parentId, isGroup: c.isGroup,
    })),
    incomeRows: rows.filter((r) => r.kind === "INCOME").sort((a, b) => a.name.localeCompare(b.name)),
    expenseRows: rows
      .filter((r) => r.kind !== "INCOME")
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export interface BudgetUtil {
  actual: number; // Ist laufendes Kalenderjahr (Magnitude, Cent)
  budget: number; // Summe Jahresbudget (Cent)
  pct: number | null; // actual/budget, null ohne Budget
}

/**
 * Kumulierte Jahres-Budgetauslastung getrennt nach Einnahmen und Ausgaben –
 * dieselbe Semantik wie die Summenzeile/das Ist-Soll-Feld der Auswertung
 * (nur Kategorien mit hinterlegtem Budget, Transfers neutral). Für KPIs.
 */
export async function getAnnualBudgetUtilization(): Promise<{ income: BudgetUtil; expense: BudgetUtil }> {
  const ref = todayUTC();
  const yearStart = new Date(Date.UTC(ref.getUTCFullYear(), 0, 1));
  const yearEnd = new Date(Date.UTC(ref.getUTCFullYear() + 1, 0, 1));
  const [categories, yearTxs, budgetByCat, transferIds] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null }, select: { id: true, kind: true } }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: yearStart, lt: yearEnd }, account: INCLUDED_ACCOUNT },
      select: { categoryId: true, amount: true },
    }),
    getBudgetAnnualByCategory(ref),
    getTransferCategoryIds(),
  ]);
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]));
  const yearByCat = new Map<string, number>();
  for (const t of yearTxs) {
    if (!t.categoryId || transferIds.has(t.categoryId)) continue;
    yearByCat.set(t.categoryId, (yearByCat.get(t.categoryId) ?? 0) + t.amount);
  }
  const acc = { income: { actual: 0, budget: 0 }, expense: { actual: 0, budget: 0 } };
  for (const [catId, budget] of budgetByCat) {
    if (!(budget > 0)) continue;
    const kind = kindOf.get(catId);
    if (kind !== "INCOME" && kind !== "EXPENSE") continue;
    const bucket = kind === "INCOME" ? acc.income : acc.expense;
    bucket.budget += budget;
    bucket.actual += Math.abs(yearByCat.get(catId) ?? 0);
  }
  const util = (a: { actual: number; budget: number }): BudgetUtil => ({
    actual: a.actual,
    budget: a.budget,
    pct: a.budget > 0 ? a.actual / a.budget : null,
  });
  return { income: util(acc.income), expense: util(acc.expense) };
}

export interface CashflowMonth {
  key: string;
  label: string;
  startISO: string;
  endISO: string; // letzter Tag des Monats (inklusiv)
  isFuture: boolean;
  isCurrent: boolean;
  inflow: number;
  outflow: number; // positiv dargestellt
  // Aufteilung realisiert (gebuchte Umsätze) vs. geplant (offene Posten +
  // Planposten). Bei Teilzahlungen: bezahlter Teil realisiert (am Zahldatum),
  // Rest geplant (zum Fälligkeitsdatum).
  inflowRealized: number;
  inflowPlanned: number;
  outflowRealized: number; // positiv
  outflowPlanned: number; // positiv
  net: number;
  startLiquidity: number;
  endLiquidity: number;
}

export interface CashflowCatRow {
  categoryId: string | null;
  name: string;
  kind: "INCOME" | "EXPENSE" | "MIXED";
  color: string;
  values: number[]; // signierte Summe je Monat (Cent)
  annualBudget: number; // Jahresbudget (Cent)
  yearActual: number; // Ist im laufenden Kalenderjahr (Magnitude, Cent)
  budgetPct: number | null; // yearActual / annualBudget, null ohne Budget
}

export interface CashflowMatrix {
  months: CashflowMonth[];
  incomeRows: CashflowCatRow[];
  expenseRows: CashflowCatRow[];
  /** Kategorien inkl. Überkategorie-Zuordnung – für die gruppierte Anzeige. */
  categories: CatNode[];
}

const MONTHS_LONG = [
  "Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez",
];

/**
 * Monats-Cashflow-Matrix im finban-Stil: Vergangenheit aus gebuchten Umsätzen,
 * Zukunft aus Planposten + offenen Posten. Enthält je Monat die
 * Liquiditäts-Start/-Ende-Werte (auf den heutigen Kontostand verankert).
 */
export async function getCashflowMatrix(
  monthsBack = 6,
  monthsForward = 6,
  monthOffset = 0, // 0 = aktuell; > 0 verschiebt das Fenster um n Monate zurück, < 0 in die Zukunft
  scenarioId?: string, // optional: Szenario-Faktoren auf die Zukunft anwenden
): Promise<CashflowMatrix> {
  const { occurrencesBetween } = await import("./recurrence");
  const today = todayUTC();
  const scenario = await getScenarioConfig(scenarioId);
  const back = Math.floor(monthOffset);
  const curMonthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  // Fenstermitte um `back` Monate in die Vergangenheit verschieben.
  const windowCenter = addMonths(curMonthStart, -back);
  const rangeStart = addMonths(windowCenter, -monthsBack);
  const rangeEnd = addMonths(windowCenter, monthsForward + 1); // exklusiv

  const months: { key: string; start: Date; end: Date; label: string; isFuture: boolean; isCurrent: boolean }[] = [];
  for (let i = -monthsBack; i <= monthsForward; i++) {
    const start = addMonths(windowCenter, i);
    const end = addMonths(start, 1);
    // isCurrent/isFuture beziehen sich immer auf HEUTE, nicht auf die Fenstermitte.
    months.push({
      key: `${start.getUTCFullYear()}-${start.getUTCMonth() + 1}`,
      start,
      end,
      label: `${MONTHS_LONG[start.getUTCMonth()]} ${String(start.getUTCFullYear()).slice(2)}`,
      isFuture: start.getTime() > today.getTime(),
      isCurrent: today.getTime() >= start.getTime() && today.getTime() < end.getTime(),
    });
  }

  // Ist-Summen des laufenden Kalenderjahres je Kategorie (für die Jahresbudget-
  // Erreichung), unabhängig vom angezeigten Fenster.
  const yearStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  const lastDay = addDays(rangeEnd, -1);
  const [categories, txs, planEvents, balance, yearAgg, budgetByCat, transferIds] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null } }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: rangeStart, lt: rangeEnd }, account: INCLUDED_ACCOUNT },
      select: { categoryId: true, amount: true, bookingDate: true },
    }),
    getPlanEvents(isoDate(lastDay.getTime() > today.getTime() ? lastDay : today), scenarioId),
    getTotalBalanceCents(),
    prisma.transaction.groupBy({
      by: ["categoryId"],
      where: { bookingDate: { gte: yearStart, lte: today }, account: INCLUDED_ACCOUNT, categoryId: { not: null } },
      _sum: { amount: true },
    }),
    getBudgetAnnualByCategory(today),
    getTransferCategoryIds(),
  ]);
  const yearByCat = new Map(yearAgg.map((a) => [a.categoryId!, a._sum.amount ?? 0]));

  const monthIndex = (d: Date): number =>
    months.findIndex((m) => d.getTime() >= m.start.getTime() && d.getTime() < m.end.getTime());

  // Zukünftige Events (Planposten ab morgen + offene Posten ab heute).
  const tomorrow = addDays(today, 1);
  interface Ev {
    date: Date;
    amount: number;
    categoryId: string | null;
  }
  const futureEvents: Ev[] = [];
  // Gemeinsame Planbewegungen (ADR-0006): Planposten ab morgen (heutige stecken
  // ggf. schon im Ist), offene Posten realistisch terminiert, Restbudgets.
  if (rangeEnd.getTime() > tomorrow.getTime()) {
    for (const p of planEvents.planned) {
      for (const date of occurrencesBetween(p, tomorrow, lastDay)) {
        futureEvents.push({ date, amount: p.amount, categoryId: p.categoryId });
      }
    }
    for (const e of [...planEvents.openItems, ...planEvents.budgetRest, ...planEvents.scenarioOneOffs]) {
      if (e.date.getTime() >= rangeEnd.getTime()) continue;
      // Szenario-Termine wie Planposten erst ab morgen (heutige stecken ggf. im Ist).
      if (planEvents.scenarioOneOffs.includes(e) && e.date.getTime() < tomorrow.getTime()) continue;
      futureEvents.push({ date: e.date, amount: e.amount, categoryId: e.categoryId ?? null });
    }
  }

  // Szenario-Faktoren nur auf die ZUKUNFT (geplante Bewegungen) anwenden –
  // gebuchte Umsätze der Vergangenheit bleiben unverändert. Zuflüsse werden
  // zusätzlich um inflowShiftDays nach hinten verschoben.
  if (scenario) {
    for (const ev of futureEvents) {
      const adj = ev.categoryId ? scenario.categoryFactors?.[ev.categoryId] : undefined;
      if (ev.amount >= 0) {
        ev.amount = Math.round(ev.amount * (adj ?? scenario.inflowFactor));
        if (scenario.inflowShiftDays) ev.date = addDays(ev.date, scenario.inflowShiftDays);
      } else {
        ev.amount = Math.round(ev.amount * (adj ?? scenario.outflowFactor));
      }
    }
  }

  // Aggregation je Kategorie × Monat + Zu-/Abflüsse je Monat.
  const catKey = (id: string | null) => id ?? "__none__";
  const perCat = new Map<string, number[]>();
  const inflow = new Array(months.length).fill(0);
  const outflow = new Array(months.length).fill(0);
  const inflowRealized = new Array(months.length).fill(0);
  const inflowPlanned = new Array(months.length).fill(0);
  const outflowRealized = new Array(months.length).fill(0);
  const outflowPlanned = new Array(months.length).fill(0);
  const addValue = (mi: number, cid: string | null, amount: number, realized: boolean) => {
    if (mi < 0) return;
    const k = catKey(cid);
    if (!perCat.has(k)) perCat.set(k, new Array(months.length).fill(0));
    perCat.get(k)![mi] += amount;
    if (amount >= 0) {
      inflow[mi] += amount;
      if (realized) inflowRealized[mi] += amount;
      else inflowPlanned[mi] += amount;
    } else {
      outflow[mi] += -amount;
      if (realized) outflowRealized[mi] += -amount;
      else outflowPlanned[mi] += -amount;
    }
  };
  for (const t of txs) {
    if (t.categoryId && transferIds.has(t.categoryId)) continue; // Geldtransfer neutral
    addValue(monthIndex(t.bookingDate), t.categoryId, t.amount, true);
  }
  for (const e of futureEvents) addValue(monthIndex(e.date), e.categoryId, e.amount, false);

  // Liquiditäts-Walk, verankert am aktuellen Kontostand – gültig für jedes
  // Fenster (Vergangenheit/Gegenwart/Zukunft). Idee: Liquidität an der rechten
  // Fenstergrenze (rangeEnd) aus dem heutigen Saldo herleiten, dann rückwärts
  // mit den Monats-Nettos gehen (Start + Netto = Ende, lückenlos verkettet).
  const net = months.map((_, i) => inflow[i] - outflow[i]);
  let endOfWindow: number;
  if (rangeEnd.getTime() <= today.getTime()) {
    // Fenster liegt komplett in der Vergangenheit: heutigen Saldo um die seither
    // gebuchten Umsätze zurückrechnen.
    const gap = await prisma.transaction.aggregate({
      _sum: { amount: true },
      where: { bookingDate: { gte: rangeEnd, lte: today }, account: INCLUDED_ACCOUNT },
    });
    endOfWindow = balance - (gap._sum.amount ?? 0);
  } else {
    // Fenster reicht in die Zukunft: geplante Bewegungen ab heute bis rangeEnd
    // aufaddieren. Wichtig: `>= today`, denn überfällige offene Posten werden auf
    // HEUTE datiert (siehe oben) und fließen bereits als „geplant" in `net` ein –
    // der Anker muss dieselben Ereignisse enthalten, sonst liegt die gesamte
    // Liquiditätskette um deren Nettobetrag zu niedrig (Start/Ende inkonsistent
    // zum echten Kontostand).
    endOfWindow = balance + futureEvents
      .filter((e) => e.date.getTime() >= today.getTime() && e.date.getTime() < rangeEnd.getTime())
      .reduce((s, e) => s + e.amount, 0);
  }
  const startLiq = new Array(months.length).fill(0);
  const endLiq = new Array(months.length).fill(0);
  const last = months.length - 1;
  endLiq[last] = endOfWindow;
  startLiq[last] = endLiq[last] - net[last];
  for (let i = last - 1; i >= 0; i--) {
    endLiq[i] = startLiq[i + 1];
    startLiq[i] = endLiq[i] - net[i];
  }

  const catInfo = new Map(categories.map((c) => [c.id, c]));
  const buildRows = (kind: "INCOME" | "EXPENSE"): CashflowCatRow[] => {
    const rows: CashflowCatRow[] = [];
    for (const [k, values] of perCat) {
      const cat = k === "__none__" ? null : catInfo.get(k);
      const rowKind = cat?.kind ?? "MIXED";
      const isIncome = rowKind === "INCOME";
      if (kind === "INCOME" ? !isIncome : isIncome) continue;
      if (values.every((v) => v === 0)) continue;
      const annualBudget = cat ? (budgetByCat.get(cat.id) ?? 0) : 0;
      const yearActual = cat ? Math.abs(yearByCat.get(cat.id) ?? 0) : 0;
      rows.push({
        categoryId: cat?.id ?? null,
        name: cat?.name ?? "Unkategorisiert",
        kind: rowKind,
        color: cat?.color ?? "#94a3b8",
        values,
        annualBudget,
        yearActual,
        budgetPct: annualBudget > 0 ? yearActual / annualBudget : null,
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  };

  return {
    months: months.map((m, i) => ({
      key: m.key,
      label: m.label,
      startISO: isoDate(m.start),
      endISO: isoDate(addDays(m.end, -1)),
      isFuture: m.isFuture,
      isCurrent: m.isCurrent,
      inflow: inflow[i],
      outflow: outflow[i],
      inflowRealized: inflowRealized[i],
      inflowPlanned: inflowPlanned[i],
      outflowRealized: outflowRealized[i],
      outflowPlanned: outflowPlanned[i],
      net: net[i],
      startLiquidity: startLiq[i],
      endLiquidity: endLiq[i],
    })),
    incomeRows: buildRows("INCOME"),
    expenseRows: buildRows("EXPENSE"),
    categories: categories.map((c) => ({
      id: c.id, name: c.name, kind: c.kind, color: c.color, parentId: c.parentId, isGroup: c.isGroup,
    })),
  };
}

export interface Kpis {
  currentBalance: number;
  avgMonthlyIncome: number;
  avgMonthlyExpense: number;
  netMonthly: number; // + = Überschuss, - = Verbrennung
  runwayMonths: number | null; // Monate bis 0 bei aktuellem Netto-Burn, null wenn kein Burn
  openReceivables: number;
  openPayables: number;
  workingCapital: number; // Saldo + Forderungen - Verbindlichkeiten
}

/** Kennzahlen auf Basis der letzten 3 Monate + offene Posten. */
export async function getKpis(): Promise<Kpis> {
  const today = todayUTC();
  const from = addMonths(today, -3);

  const [balance, txs, openItems, transferIds] = await Promise.all([
    getTotalBalanceCents(),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: from, lt: today }, account: INCLUDED_ACCOUNT },
      select: { amount: true, categoryId: true },
    }),
    prisma.openItem.findMany({
      where: { paid: false },
      select: { kind: true, amount: true, paidAmount: true },
    }),
    getTransferCategoryIds(),
  ]);

  let income = 0;
  let expense = 0;
  for (const t of txs) {
    // Geldtransfers (Konto-zu-Konto) sind neutral – nicht als Ein-/Ausgabe zählen.
    if (t.categoryId && transferIds.has(t.categoryId)) continue;
    if (t.amount >= 0) income += t.amount;
    else expense += -t.amount;
  }
  const avgMonthlyIncome = Math.round(income / 3);
  const avgMonthlyExpense = Math.round(expense / 3);
  const netMonthly = avgMonthlyIncome - avgMonthlyExpense;

  const openOf = (i: { amount: number; paidAmount: number }) => Math.max(0, i.amount - i.paidAmount);
  const openReceivables = openItems
    .filter((i) => i.kind === "RECEIVABLE")
    .reduce((s, i) => s + openOf(i), 0);
  const openPayables = openItems
    .filter((i) => i.kind === "PAYABLE")
    .reduce((s, i) => s + openOf(i), 0);

  const runwayMonths =
    netMonthly < 0 && balance > 0 ? Math.floor(balance / -netMonthly) : null;

  return {
    currentBalance: balance,
    avgMonthlyIncome,
    avgMonthlyExpense,
    netMonthly,
    runwayMonths,
    openReceivables,
    openPayables,
    workingCapital: balance + openReceivables - openPayables,
  };
}

export interface BudgetStatusRow {
  categoryId: string;
  name: string;
  color: string;
  /** Überkategorie der Kategorie (null = keine) – für die gruppierte Anzeige. */
  parentId?: string | null;
  kind: "INCOME" | "EXPENSE";
  monthlyBudget: number; // Cent
  actual: number; // bislang in diesem Monat (Magnitude, Cent)
  projected: number; // Hochrechnung Monatsende (Magnitude, Cent)
  pct: number; // actual / monthlyBudget
  projectedPct: number; // projected / monthlyBudget
  status: "ok" | "warn" | "over"; // Ausgaben: over=Limit gerissen; Einnahmen: over=Ziel erreicht (positiv)
}

export interface BudgetStatus {
  monthLabel: string;
  daysElapsed: number;
  daysInMonth: number;
  rows: BudgetStatusRow[];
  totalExpenseBudget: number;
  totalExpenseActual: number;
  overCount: number; // Ausgaben-Budgets, deren Hochrechnung das Limit reißt
  atRiskCount: number; // Ausgaben-Budgets nahe am Limit
  /** Überkategorien (nur die belegten) – für die gruppierte Anzeige. */
  groups: CatNode[];
}

/**
 * Budget-Einhaltung im laufenden Monat: Ist-Wert je budgetierter Kategorie plus
 * Hochrechnung aufs Monatsende nach dem üblichen Buchungsmuster der Vormonate
 * (siehe budget-projection.ts). Für Ausgaben
 * ist Überschreitung ein Risiko, für Einnahmen ist Zielerreichung positiv.
 */
export async function getBudgetStatus(monthOffset = 0): Promise<BudgetStatus> {
  const today = todayUTC();
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + monthOffset, 1));
  const monthEnd = addMonths(monthStart, 1);
  const daysInMonth = Math.round((monthEnd.getTime() - monthStart.getTime()) / 86_400_000);
  const isCurrent = monthOffset === 0;
  const isPast = monthEnd.getTime() <= today.getTime();
  // Vergangene Monate sind voll abgelaufen (Hochrechnung = Ist); der laufende
  // Monat wird linear hochgerechnet; künftige Monate haben (noch) kein Ist.
  const daysElapsed = isCurrent ? Math.min(daysInMonth, today.getUTCDate()) : isPast ? daysInMonth : 0;
  const progress = daysElapsed / daysInMonth;
  // Stichtag für die Budget-Gültigkeit: im laufenden Monat „heute", sonst Monatsanfang.
  const ref = isCurrent ? today : monthStart;

  const [budgets, txs] = await Promise.all([
    prisma.budget.findMany({
      where: { deletedAt: null, active: true, categoryId: { not: null }, category: { deletedAt: null } },
      select: {
        amount: true, period: true, startDate: true, endDate: true,
        category: { select: { id: true, name: true, color: true, kind: true, parentId: true } },
      },
    }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: monthStart, lt: monthEnd }, account: INCLUDED_ACCOUNT, categoryId: { not: null } },
      select: { categoryId: true, amount: true },
    }),
  ]);
  const actualByCat = new Map<string, number>();
  for (const t of txs) {
    actualByCat.set(t.categoryId!, (actualByCat.get(t.categoryId!) ?? 0) + t.amount);
  }

  // Buchungsmuster der drei vollen Vormonate je Kategorie: welcher Anteil der
  // Monatssumme war bis zum heutigen Kalendertag üblicherweise schon gebucht?
  // (z. B. Gehälter ≈ 100 % → keine Hochrechnung über das Ist hinaus, ADR-0006)
  const histStart = addMonths(monthStart, -3);
  const hist = await prisma.transaction.findMany({
    where: { bookingDate: { gte: histStart, lt: monthStart }, account: INCLUDED_ACCOUNT, categoryId: { not: null } },
    select: { categoryId: true, bookingDate: true, amount: true },
  });
  const histByCat = new Map<string, { date: Date; amount: number }[]>();
  for (const t of hist) {
    const arr = histByCat.get(t.categoryId!) ?? [];
    arr.push({ date: t.bookingDate, amount: t.amount });
    histByCat.set(t.categoryId!, arr);
  }
  const dayOfMonth = Math.max(1, daysElapsed);

  // Mehrere Budgets je Kategorie zu einem Monatsbudget zusammenfassen (nur am
  // Stichtag gültige). Kategorie-Metadaten aus dem ersten Budget je Kategorie.
  const perCat = new Map<string, { monthlyBudget: number; name: string; color: string; kind: "INCOME" | "EXPENSE"; parentId: string | null }>();
  for (const b of budgets) {
    if (!b.category) continue;
    if (!isBudgetActiveOn(b, ref)) continue;
    const monthly = Math.round(budgetAnnualCents(b.amount, b.period) / 12);
    const prev = perCat.get(b.category.id);
    if (prev) prev.monthlyBudget += monthly;
    else perCat.set(b.category.id, { monthlyBudget: monthly, name: b.category.name, color: b.category.color, kind: b.category.kind, parentId: b.category.parentId });
  }

  const rows: BudgetStatusRow[] = [...perCat.entries()].map(([categoryId, c]) => {
    const monthlyBudget = c.monthlyBudget;
    const actual = Math.abs(actualByCat.get(categoryId) ?? 0);
    const bookedShare = bookedShareByDay(histByCat.get(categoryId) ?? [], dayOfMonth);
    // Künftige Monate haben kein Ist → Hochrechnung = Budget (neutral).
    const projected = daysElapsed === 0 ? monthlyBudget : projectMonthEnd({ actual, monthlyBudget, progress, bookedShare });
    const pct = monthlyBudget > 0 ? actual / monthlyBudget : 0;
    const projectedPct = monthlyBudget > 0 ? projected / monthlyBudget : 0;
    const status = budgetRowStatus(c.kind, projectedPct);
    return { categoryId, name: c.name, color: c.color, kind: c.kind, parentId: c.parentId, monthlyBudget, actual, projected, pct, projectedPct, status };
  });

  const expenseRows = rows.filter((r) => r.kind === "EXPENSE");
  // Nur die Überkategorien laden, die von diesen Zeilen tatsächlich belegt sind.
  const parentIds = [...new Set(rows.map((r) => r.parentId).filter((x): x is string => !!x))];
  const groupCats = parentIds.length
    ? await prisma.category.findMany({
        where: { id: { in: parentIds } },
        select: { id: true, name: true, kind: true, color: true, parentId: true, isGroup: true },
      })
    : [];
  return {
    groups: groupCats,
    monthLabel: `${MONTHS_LONG[monthStart.getUTCMonth()]} ${monthStart.getUTCFullYear()}`,
    daysElapsed,
    daysInMonth,
    // Ausgaben zuerst, sortiert nach erwarteter Überschreitung in € (größte
    // Abweichung oben); danach Einnahmen.
    rows: rows.sort((a, b) =>
      a.kind !== b.kind
        ? a.kind === "EXPENSE" ? -1 : 1
        : (b.projected - b.monthlyBudget) - (a.projected - a.monthlyBudget),
    ),
    totalExpenseBudget: expenseRows.reduce((s, r) => s + r.monthlyBudget, 0),
    totalExpenseActual: expenseRows.reduce((s, r) => s + r.actual, 0),
    overCount: expenseRows.filter((r) => r.status === "over").length,
    atRiskCount: expenseRows.filter((r) => r.status === "warn").length,
  };
}
