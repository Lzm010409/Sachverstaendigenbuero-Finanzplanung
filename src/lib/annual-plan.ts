// Jahresplan (Paket D): Kategorien × 12 Monate, Planwert je Zelle aus Budgets.
// Reine Funktionen (monthlyPlanCents, planFromMonthOps) sind getestet; der
// Loader getAnnualPlan liest aus der DB.

import { prisma } from "./db";
import { budgetAnnualCents, type BudgetPeriod } from "./budget";
import { addMonths, startOfDayUTC } from "./dates";
import { occurrencesBetween } from "./recurrence";
import { getTransferCategoryIds } from "./queries";
import { getPlanReview } from "./plan-review";
import { CATEGORY_TREE_SELECT, type CatNode } from "./category-tree";

const MONTH_LABELS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const DAY = 86_400_000;

export interface PlanBudget {
  id: string;
  kind: "INCOME" | "EXPENSE";
  amount: number; // Cent, positiv, je Periode
  period: BudgetPeriod;
  startDate: Date | null;
  endDate: Date | null;
  categoryId: string;
}

/** Überschneidet das Budget den Monat (gleiche Regel wie plan-events.ts)? */
export function budgetOverlapsMonth(b: { startDate: Date | null; endDate: Date | null }, monthStart: Date): boolean {
  const monthEnd = addMonths(monthStart, 1);
  if (b.startDate && startOfDayUTC(b.startDate).getTime() >= monthEnd.getTime()) return false;
  if (b.endDate && startOfDayUTC(b.endDate).getTime() < monthStart.getTime()) return false;
  return true;
}

/** Planwert eines Monats = Summe der Monatsbudgets (Jahreswert / 12), Cent. */
export function monthlyPlanCents(budgets: PlanBudget[], monthStart: Date): number {
  return budgets
    .filter((b) => budgetOverlapsMonth(b, monthStart))
    .reduce((s, b) => s + Math.round(budgetAnnualCents(Math.abs(b.amount), b.period) / 12), 0);
}

export type PlanOp =
  | { op: "end"; id: string; endDate: Date }
  | { op: "trash"; id: string }
  | { op: "create"; title: string; kind: "INCOME" | "EXPENSE"; amount: number; startDate: Date; categoryId: string };

/**
 * Änderungen, um den Planwert einer Kategorie AB einem Monat neu zu setzen:
 * - Budgets, die erst ab dem Monat beginnen → Papierkorb,
 * - laufende Budgets → enden am Vortag des Monats,
 * - neues Monatsbudget ab dem Monat (entfällt bei 0 €).
 */
export function planFromMonthOps(
  budgets: PlanBudget[],
  cat: { id: string; name: string; kind: "INCOME" | "EXPENSE" },
  fromMonth: Date,
  newMonthlyCents: number,
): PlanOp[] {
  const from = startOfDayUTC(fromMonth);
  const dayBefore = new Date(from.getTime() - DAY);
  const ops: PlanOp[] = [];
  for (const b of budgets) {
    if (b.categoryId !== cat.id) continue;
    if (b.startDate && startOfDayUTC(b.startDate).getTime() >= from.getTime()) {
      ops.push({ op: "trash", id: b.id });
      continue;
    }
    if (!b.endDate || startOfDayUTC(b.endDate).getTime() >= from.getTime()) {
      ops.push({ op: "end", id: b.id, endDate: dayBefore });
    }
  }
  if (newMonthlyCents > 0) {
    const mm = String(from.getUTCMonth() + 1).padStart(2, "0");
    ops.push({
      op: "create",
      title: `${cat.name} ab ${mm}/${from.getUTCFullYear()}`,
      kind: cat.kind,
      amount: Math.round(newMonthlyCents),
      startDate: from,
      categoryId: cat.id,
    });
  }
  return ops;
}

export interface AnnualPlanMonth {
  key: string; // JJJJ-MM
  label: string;
  start: Date;
  isPast: boolean; // Monat komplett vorbei → nicht editierbar
}

export interface AnnualPlanRow {
  categoryId: string;
  name: string;
  kind: "INCOME" | "EXPENSE";
  color: string;
  values: number[]; // Planwert je Monat (Cent, positiv)
  plannedHints: number[]; // Summe Planposten je Monat (Cent, positiv) – nur Hinweis
  avg3: number; // Ø Ist der letzten 3 Monate (Cent, positiv)
  total: number;
}

export interface AnnualPlan {
  year: number;
  months: AnnualPlanMonth[];
  rows: AnnualPlanRow[];
  categories: CatNode[];
}

export async function getAnnualPlan(year: number, today: Date): Promise<AnnualPlan> {
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const months: AnnualPlanMonth[] = MONTH_LABELS.map((label, i) => {
    const start = addMonths(yearStart, i);
    return {
      key: `${year}-${String(i + 1).padStart(2, "0")}`,
      label,
      start,
      isPast: addMonths(start, 1).getTime() <= startOfDayUTC(today).getTime(),
    };
  });
  const [cats, budgets, planned, transferIds, review] = await Promise.all([
    prisma.category.findMany({ where: { deletedAt: null }, select: CATEGORY_TREE_SELECT, orderBy: { name: "asc" } }),
    prisma.budget.findMany({
      where: { deletedAt: null, active: true, categoryId: { not: null } },
      select: { id: true, kind: true, amount: true, period: true, startDate: true, endDate: true, categoryId: true },
    }),
    prisma.plannedItem.findMany({ where: { active: true, categoryId: { not: null } } }),
    getTransferCategoryIds(),
    getPlanReview(),
  ]);
  const avgByCat = new Map(review.rows.map((r) => [r.categoryId, r.avg]));
  const rows: AnnualPlanRow[] = cats
    .filter((c) => !c.isGroup && !transferIds.has(c.id))
    .map((c) => {
      const own: PlanBudget[] = budgets
        .filter((b) => b.categoryId === c.id)
        .map((b) => ({ ...b, categoryId: b.categoryId!, period: b.period as BudgetPeriod }));
      const values = months.map((m) => monthlyPlanCents(own, m.start));
      const plannedHints = months.map((m) => {
        const last = new Date(addMonths(m.start, 1).getTime() - DAY);
        return planned
          .filter((p) => p.categoryId === c.id)
          .reduce((s, p) => s + occurrencesBetween(p, m.start, last).length * Math.abs(p.amount), 0);
      });
      return {
        categoryId: c.id, name: c.name, kind: c.kind, color: c.color,
        values, plannedHints, avg3: avgByCat.get(c.id) ?? 0, total: values.reduce((s, v) => s + v, 0),
      };
    });
  rows.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "de") : a.kind === "INCOME" ? -1 : 1));
  return { year, months, rows, categories: cats };
}
