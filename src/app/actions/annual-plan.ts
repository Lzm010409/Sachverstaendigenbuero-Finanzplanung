"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseAmountToCents } from "@/lib/money";
import { applyPlanFromMonth } from "@/lib/annual-plan-write";
import type { FormState } from "./types";

const schema = z.object({
  categoryId: z.string().min(1),
  month: z.string().regex(/^\d{4}-\d{2}$/),
  amount: z.string().max(30),
});

/** Planwert einer Kategorie ab einem Monat setzen (Jahresplan-Zelle). */
export async function setPlanFromMonth(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Ungültige Eingabe." };
  const raw = parsed.data.amount.trim();
  const cents = raw === "" ? 0 : parseAmountToCents(raw);
  if (cents == null) return { error: "Betrag ungültig." };
  const res = await applyPlanFromMonth({ categoryId: parsed.data.categoryId, month: parsed.data.month, amountCents: Math.abs(cents) });
  if (res.error) return { error: res.error };
  revalidatePath("/plan");
  revalidatePath("/budgets");
  revalidatePath("/");
  return { ok: true, message: "Plan gespeichert." };
}
