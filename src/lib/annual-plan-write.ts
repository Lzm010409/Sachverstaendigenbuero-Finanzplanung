// Schreibender Teil des Jahresplans – gemeinsam für Server-Action und MCP.

import { prisma } from "./db";
import { planFromMonthOps } from "./annual-plan";
import type { BudgetPeriod } from "./budget";

export async function applyPlanFromMonth(input: {
  categoryId: string;
  month: string; // JJJJ-MM
  amountCents: number; // Monatsbetrag, positiv; 0 = ab Monat kein Plan
}): Promise<{ error?: string; changes?: number }> {
  if (!/^\d{4}-\d{2}$/.test(input.month)) return { error: "Monat im Format JJJJ-MM." };
  if (!Number.isFinite(input.amountCents) || input.amountCents < 0) return { error: "Betrag ungültig." };
  const cat = await prisma.category.findUnique({
    where: { id: input.categoryId },
    select: { id: true, name: true, kind: true, isGroup: true, isTransfer: true, deletedAt: true },
  });
  if (!cat || cat.deletedAt) return { error: "Kategorie nicht gefunden." };
  if (cat.isGroup) return { error: "Überkategorien sind nicht planbar – bitte eine Unterkategorie wählen." };
  if (cat.isTransfer) return { error: "Geldtransfers werden nicht geplant." };

  const [y, m] = input.month.split("-").map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1));
  const budgets = await prisma.budget.findMany({
    where: { categoryId: cat.id, deletedAt: null, active: true },
    select: { id: true, kind: true, amount: true, period: true, startDate: true, endDate: true, categoryId: true },
  });
  const ops = planFromMonthOps(
    budgets.map((b) => ({ ...b, categoryId: b.categoryId!, period: b.period as BudgetPeriod })),
    cat,
    from,
    Math.round(input.amountCents),
  );
  await prisma.$transaction(
    ops.map((o) =>
      o.op === "end"
        ? prisma.budget.update({ where: { id: o.id }, data: { endDate: o.endDate } })
        : o.op === "trash"
          ? prisma.budget.update({ where: { id: o.id }, data: { deletedAt: new Date() } })
          : prisma.budget.create({
              data: {
                title: o.title, kind: o.kind, amount: o.amount, period: "MONTHLY",
                startDate: o.startDate, endDate: null, categoryId: o.categoryId, note: "aus Jahresplan",
              },
            }),
    ),
  );
  return { changes: ops.length };
}
