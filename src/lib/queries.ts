import { cache } from "react";
import { prisma } from "./db";
import type { CatNode } from "./category-tree";
import {
  buildForecast,
  type ForecastOneOff,
  type ForecastResult,
  type ScenarioConfig,
} from "./forecast";
import { addDays, addMonths, startOfDayUTC, todayUTC } from "./dates";
import { occurrencesBetween } from "./recurrence";
import { applyScenarioBudgets, applyScenarioItems, averageDelayDays, budgetRestEvents, scheduleOpenItems } from "./plan-events";
import type { BudgetPeriod as BudgetPeriodT } from "./budget";
import { budgetAnnualCents, type BudgetPeriod } from "./budget";

/**
 * Aktueller Gesamtsaldo (Cent) = Summe der Anfangssalden aller aktiven Konten
 * plus Summe aller gebuchten Umsätze.
 * Konvention: Anfangssaldo = Kontostand zum openingDate; danach werden alle
 * importierten Umsätze aufaddiert.
 */
export const getTotalBalanceCents = cache(async (): Promise<number> => {
  const accounts = await getAccountsWithBalance();
  return accounts.filter((a) => !a.excludedFromCalc).reduce((s, a) => s + a.currentBalance, 0);
});

// Where-Fragment für Transaktionen, die in Berechnungen einfließen sollen
// (nur nicht-archivierte, nicht-ausgeschlossene Konten).
export const INCLUDED_ACCOUNT = { archived: false, excludedFromCalc: false } as const;

// IDs der neutralen Transfer-Kategorien (Geldtransfer). Umsätze dieser Kategorien
// zählen NICHT als Ein-/Ausgabe (Konto-zu-Konto, netto null), bleiben aber im
// Kontostand. Wird von Kennzahlen/Cashflow/Auswertung genutzt.
export const getTransferCategoryIds = cache(async (): Promise<Set<string>> => {
  const cats = await prisma.category.findMany({ where: { isTransfer: true }, select: { id: true } });
  return new Set(cats.map((c) => c.id));
});

export interface AccountWithBalance {
  id: string;
  name: string;
  type: string;
  iban: string | null;
  openingBalance: number;
  openingDate: Date;
  currentBalance: number;
  txCount: number;
  excludedFromCalc: boolean;
}

export const getAccountsWithBalance = cache(async (): Promise<AccountWithBalance[]> => {
  const accounts = await prisma.account.findMany({
    where: { archived: false },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { transactions: true } } },
  });
  // Bewegung je Konto per DB-Aggregat (nur Umsätze ab dem Stichtag) – statt
  // alle Transaktionen in den Speicher zu laden. Nutzt den Index [accountId,
  // bookingDate].
  const sums = await Promise.all(
    accounts.map((a) =>
      prisma.transaction.aggregate({
        _sum: { amount: true },
        where: { accountId: a.id, bookingDate: { gte: a.openingDate } },
      }),
    ),
  );
  return accounts.map((a, i) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    iban: a.iban,
    openingBalance: a.openingBalance,
    openingDate: a.openingDate,
    currentBalance: a.openingBalance + (sums[i]._sum.amount ?? 0),
    txCount: a._count.transactions,
    excludedFromCalc: a.excludedFromCalc,
  }));
});

/** Ø Zahlungsverzug bezahlter Forderungen der letzten 12 Monate (Tage). */
export const getReceivableDelayDays = cache(async (): Promise<number> => {
  const since = addMonths(todayUTC(), -12);
  const paid = await prisma.openItem.findMany({
    where: { kind: "RECEIVABLE", paid: true, paidDate: { gte: since } },
    select: { dueDate: true, paidDate: true },
  });
  return averageDelayDays(paid.filter((p) => p.paidDate).map((p) => ({ dueDate: p.dueDate, paidDate: p.paidDate! })));
});

export interface PlanEvents {
  /** Aktive Planposten (wiederkehrend), ohne Geldtransfers. */
  planned: {
    id: string; name: string; amount: number; recurrence: import("./recurrence").Recurrence;
    interval: number; startDate: Date; endDate: Date | null; categoryId: string | null;
  }[];
  /** Offene Posten, realistisch terminiert (siehe plan-events.ts). */
  openItems: ForecastOneOff[];
  /** Restbudgets je Tag (Budget − Ist − Planposten − offene Posten). */
  budgetRest: ForecastOneOff[];
  /** Termine aus Szenario-Planposten und von ihnen ersetzten Basis-Posten (ab heute). */
  scenarioOneOffs: ForecastOneOff[];
  /** Verwendeter Ø Zahlungsverzug für überfällige Forderungen (Tage). */
  delayDays: number;
}

/**
 * Alle künftigen Planbewegungen bis horizonEnd (inklusive) – die EINE Quelle
 * für Prognose, 13-Wochen-Vorschau, Monatsmatrix und Zellen-Details (ADR-0006).
 */
export const getPlanEvents = cache(async (horizonEndISO: string, scenarioId?: string): Promise<PlanEvents> => {
  const today = todayUTC();
  const horizonEnd = startOfDayUTC(new Date(`${horizonEndISO}T00:00:00.000Z`));
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const [plannedRaw, openRaw, budgets, actualAgg, uncatIn, categories, transferIds, delayDays, scenarioItems, scenarioBudgets] = await Promise.all([
    prisma.plannedItem.findMany({ where: { active: true } }),
    prisma.openItem.findMany({ where: { paid: false } }),
    prisma.budget.findMany({
      where: { deletedAt: null, active: true, OR: [{ categoryId: null }, { category: { deletedAt: null } }] },
      select: { id: true, kind: true, amount: true, period: true, startDate: true, endDate: true, categoryId: true },
    }),
    prisma.transaction.groupBy({
      by: ["categoryId"],
      where: { bookingDate: { gte: monthStart, lt: addDays(today, 1) }, account: INCLUDED_ACCOUNT, categoryId: { not: null } },
      _sum: { amount: true },
    }),
    prisma.transaction.aggregate({
      where: { bookingDate: { gte: monthStart, lt: addDays(today, 1) }, account: INCLUDED_ACCOUNT, categoryId: null, amount: { gt: 0 } },
      _sum: { amount: true },
    }),
    prisma.category.findMany({ select: { id: true, parentId: true } }),
    getTransferCategoryIds(),
    getReceivableDelayDays(),
    scenarioId
      ? prisma.scenarioPlannedItem.findMany({ where: { scenarioId, active: true } })
      : Promise.resolve([]),
    scenarioId
      ? prisma.scenarioBudget.findMany({
          where: { scenarioId, active: true },
          select: { kind: true, amount: true, period: true, startDate: true, endDate: true, categoryId: true, replacesId: true },
        })
      : Promise.resolve([]),
  ]);
  const notTransfer = (c: string | null | undefined) => !(c && transferIds.has(c));
  const plannedBase = plannedRaw.filter((p) => notTransfer(p.categoryId)).map((p) => ({
    id: p.id, name: p.name, amount: p.amount, recurrence: p.recurrence, interval: p.interval,
    startDate: p.startDate, endDate: p.endDate, categoryId: p.categoryId,
  }));
  // Szenario-Planposten (ADR-0008): ersetzte Basis-Posten und Zusatzposten werden
  // als datumsgenaue Einmal-Zahlungen ab heute geliefert.
  const { planned, oneOffs: scenarioOneOffs } = applyScenarioItems(
    plannedBase,
    scenarioItems.filter((i) => notTransfer(i.categoryId)),
    today,
    horizonEnd,
  );
  const openItems = scheduleOpenItems(
    openRaw.filter((o) => notTransfer(o.categoryId)),
    today,
    delayDays,
  );
  // Deckung für das Restbudget: Planposten-Termine (ab heute) + offene Posten.
  const plannedOccurrences: ForecastOneOff[] = [];
  for (const p of planned) {
    for (const date of occurrencesBetween(p, today, horizonEnd)) {
      plannedOccurrences.push({ date, amount: p.amount, categoryId: p.categoryId });
    }
  }
  const budgetRest = budgetRestEvents({
    // Szenario-Budgets (ADR-0009) ersetzen Basis-Budgets monatsgenau ab einem Datum.
    budgets: applyScenarioBudgets(
      budgets.map((b) => ({ ...b, period: b.period as BudgetPeriodT })),
      scenarioBudgets.map((b) => ({ ...b, period: b.period as BudgetPeriodT })),
    ),
    today,
    horizonEnd,
    actualThisMonth: new Map(
      actualAgg.filter((a) => a.categoryId && notTransfer(a.categoryId)).map((a) => [a.categoryId!, a._sum.amount ?? 0]),
    ),
    uncategorizedInflowThisMonth: uncatIn._sum.amount ?? 0,
    plannedEvents: [...plannedOccurrences, ...scenarioOneOffs, ...openItems],
    parentOf: new Map(categories.map((c) => [c.id, c.parentId])),
    transferIds,
  });
  return { planned, openItems, budgetRest, scenarioOneOffs, delayDays };
});

/** Lädt die Szenario-Konfiguration (inkl. kategoriespezifischer Faktoren) oder undefined. */
export async function getScenarioConfig(scenarioId?: string): Promise<ScenarioConfig | undefined> {
  if (!scenarioId) return undefined;
  const s = await prisma.scenario.findUnique({
    where: { id: scenarioId },
    include: { categoryAdjustments: true },
  });
  if (!s) return undefined;
  return {
    inflowFactor: s.inflowFactor,
    outflowFactor: s.outflowFactor,
    inflowShiftDays: s.inflowShiftDays,
    categoryFactors: Object.fromEntries(
      s.categoryAdjustments.map((a) => [a.categoryId, a.factor]),
    ),
  };
}

/** Baut die Liquiditätsvorschau über einen Horizont (Tage) aus den DB-Daten. */
export const getForecast = cache(async (horizonDays = 90, scenarioId?: string): Promise<ForecastResult> => {
  const today = todayUTC();
  const [startBalance, events, scenario] = await Promise.all([
    getTotalBalanceCents(),
    getPlanEvents(addDays(today, Math.max(1, Math.floor(horizonDays))).toISOString().slice(0, 10), scenarioId),
    getScenarioConfig(scenarioId),
  ]);
  return buildForecast({
    startBalanceCents: startBalance,
    today,
    horizonDays,
    scenario,
    plannedItems: events.planned,
    oneOffs: [...events.openItems, ...events.budgetRest, ...events.scenarioOneOffs],
  });
});

export interface PlanActualRow {
  categoryId: string | null;
  categoryName: string;
  kind: "INCOME" | "EXPENSE" | "MIXED";
  planned: number; // Cent, vorzeichenbehaftet
  actual: number; // Cent, vorzeichenbehaftet
}

/**
 * Plan/Ist-Vergleich für einen Kalendermonat: geplante gegen tatsächlich
 * gebuchte Beträge je Kategorie. monthOffset 0 = aktueller Monat, -1 = Vormonat.
 */
export async function getPlanVsActual(monthOffset = 0): Promise<{
  monthStart: Date;
  rows: PlanActualRow[];
  /** Kategorien inkl. Überkategorie-Zuordnung – für die gruppierte Anzeige. */
  categories: CatNode[];
}> {
  const today = todayUTC();
  const monthStart = startOfDayUTC(
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + monthOffset, 1)),
  );
  const monthEnd = addMonths(monthStart, 1);

  const [categories, planned, budgets, txs] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null } }),
    prisma.plannedItem.findMany({ where: { active: true } }),
    prisma.budget.findMany({
      where: { deletedAt: null, active: true, categoryId: { not: null } },
      select: { categoryId: true, kind: true, amount: true, period: true, startDate: true, endDate: true },
    }),
    prisma.transaction.findMany({
      where: { bookingDate: { gte: monthStart, lt: monthEnd }, account: INCLUDED_ACCOUNT },
    }),
  ]);

  const { occurrencesBetween } = await import("./recurrence");
  const lastOfMonth = addMonths(monthStart, 1);
  lastOfMonth.setUTCDate(0); // letzter Tag des Monats

  // Plan je Kategorie = Budget hat VORRANG (das „Soll"); nur wo KEIN Budget
  // existiert, greift der Planposten. So gibt es je Kategorie genau eine
  // Plan-Quelle – keine Doppelzählung, trotzdem vollständig.

  // Planposten mit Kategorie (im Monat fällig).
  const plannedItemByCat = new Map<string, number>();
  for (const p of planned) {
    const occ = occurrencesBetween(p, monthStart, lastOfMonth);
    if (occ.length === 0) continue;
    const key = p.categoryId ?? "__none__";
    plannedItemByCat.set(key, (plannedItemByCat.get(key) ?? 0) + p.amount * occ.length);
  }
  // Budgets (Monatsbetrag = Jahreswert/12, wie auf der Übersicht), sofern der
  // Gültigkeitszeitraum diesen Monat überschneidet. Vorzeichen aus der Art.
  const budgetByCat = new Map<string, number>();
  for (const b of budgets) {
    const startsBeforeEnd = !b.startDate || new Date(b.startDate).getTime() < monthEnd.getTime();
    const endsAfterStart = !b.endDate || new Date(b.endDate).getTime() >= monthStart.getTime();
    if (!startsBeforeEnd || !endsAfterStart) continue;
    const monthly = Math.round(budgetAnnualCents(b.amount, b.period as BudgetPeriod) / 12);
    const signed = b.kind === "EXPENSE" ? -Math.abs(monthly) : Math.abs(monthly);
    budgetByCat.set(b.categoryId!, (budgetByCat.get(b.categoryId!) ?? 0) + signed);
  }
  // Zusammenführen: Budget gewinnt, sonst Planposten.
  const plannedByCat = new Map<string, number>();
  for (const key of new Set([...budgetByCat.keys(), ...plannedItemByCat.keys()])) {
    plannedByCat.set(key, budgetByCat.has(key) ? budgetByCat.get(key)! : plannedItemByCat.get(key)!);
  }

  const actualByCat = new Map<string, number>();
  for (const t of txs) {
    const key = t.categoryId ?? "__none__";
    actualByCat.set(key, (actualByCat.get(key) ?? 0) + t.amount);
  }

  const catInfo = new Map(categories.map((c) => [c.id, c]));
  const keys = new Set<string>([...plannedByCat.keys(), ...actualByCat.keys()]);
  const rows: PlanActualRow[] = [];
  for (const key of keys) {
    const cat = key === "__none__" ? null : catInfo.get(key);
    rows.push({
      categoryId: cat?.id ?? null,
      categoryName: cat?.name ?? "Ohne Kategorie",
      kind: cat?.kind ?? "MIXED",
      planned: plannedByCat.get(key) ?? 0,
      actual: actualByCat.get(key) ?? 0,
    });
  }
  rows.sort((a, b) => a.categoryName.localeCompare(b.categoryName));
  return {
    monthStart,
    rows,
    categories: categories.map((c) => ({
      id: c.id, name: c.name, kind: c.kind, color: c.color, parentId: c.parentId, isGroup: c.isGroup,
    })),
  };
}
