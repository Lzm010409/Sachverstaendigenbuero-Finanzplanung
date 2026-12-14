"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { setPlanFromMonth } from "@/app/actions/annual-plan";
import type { FormState } from "@/app/actions/types";

const eur = (cents: number) => (cents === 0 ? "–" : (cents / 100).toLocaleString("de-DE", { maximumFractionDigits: 0 }) + " €");

/**
 * Eine Zelle des Jahresplans. Klick öffnet ein Eingabefeld; Enter speichert den
 * Wert AB diesem Monat (alle Folgemonate übernehmen ihn), Esc bricht ab.
 */
export function PlanCell({
  categoryId,
  month,
  value,
  planned,
  editable,
}: {
  categoryId: string;
  month: string; // JJJJ-MM
  value: number; // Cent
  planned: number; // Cent, Planposten-Hinweis
  editable: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(setPlanFromMonth, {});
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.ok) setEditing(false);
  }, [state]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const hint = planned > 0 ? <span className="ml-1 text-[10px] text-brand" title={`Planposten: ${eur(planned)}`}>●</span> : null;

  if (!editable) {
    return (
      <td className="whitespace-nowrap px-2 py-1.5 text-right text-sm tabular-nums text-slate-400">
        {eur(value)}
        {hint}
      </td>
    );
  }
  if (!editing) {
    return (
      <td className="whitespace-nowrap px-2 py-1.5 text-right text-sm tabular-nums text-slate-700">
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="w-full rounded px-1 text-right hover:bg-brand/10"
          title="Klicken zum Ändern – gilt ab diesem Monat"
        >
          {eur(value)}
          {hint}
        </button>
      </td>
    );
  }
  return (
    <td className="px-1 py-1">
      <form action={action} className="flex flex-col items-end gap-0.5">
        <input type="hidden" name="categoryId" value={categoryId} />
        <input type="hidden" name="month" value={month} />
        <input
          ref={inputRef}
          name="amount"
          defaultValue={value ? String(value / 100).replace(".", ",") : ""}
          inputMode="decimal"
          className="input w-24 py-0.5 text-right text-sm"
          disabled={pending}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
          }}
          aria-label="Monatsbetrag ab diesem Monat"
        />
        <span className="text-[10px] text-slate-400">Enter = ab hier</span>
        {state.error && <span className="text-[10px] text-red-600">{state.error}</span>}
      </form>
    </td>
  );
}
