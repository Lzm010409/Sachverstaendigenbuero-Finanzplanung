"use client";

import { useActionState, useEffect, useRef } from "react";
import { createScenarioBudget } from "@/app/actions/scenarios";
import { useActionToast } from "@/components/action-toaster";

type Option = { id: string; label: string };

/**
 * Szenario-Budget anlegen: ein Basis-Budget ab einem Monat mit anderem Betrag
 * (z. B. Benzinbudget nach Fahrzeugverkauf senken, ADR-0009).
 */
export function ScenarioBudgetForm({ scenarioId, budgets }: { scenarioId: string; budgets: Option[] }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(
    async (_p: { error?: string; ok?: boolean }, fd: FormData) => createScenarioBudget(fd),
    {},
  );
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  useActionToast(state, "Szenario-Budget gespeichert");

  return (
    <form ref={ref} action={action} data-no-toast className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
      <input type="hidden" name="scenarioId" value={scenarioId} />
      <div className="lg:col-span-2">
        <label className="label">Budget</label>
        <select name="replacesBudgetId" className="input" required defaultValue="">
          <option value="" disabled>
            wählen…
          </option>
          {budgets.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label">Neuer Betrag</label>
        <input name="amount" className="input" placeholder="586,72" inputMode="decimal" required />
        <p className="mt-1 text-xs text-slate-400">je Periode · 0 = entfällt</p>
      </div>
      <div>
        <label className="label">ab Monat</label>
        <input name="startDate" type="date" className="input" required />
      </div>
      <div>
        <label className="label">bis (optional)</label>
        <input name="endDate" type="date" className="input" />
      </div>
      <div className="flex items-end">
        <button className="btn-secondary" type="submit" disabled={pending}>
          {pending ? "Speichert…" : "Hinzufügen"}
        </button>
      </div>
      {state?.error && <p className="text-sm text-red-600 sm:col-span-2 lg:col-span-6">{state.error}</p>}
    </form>
  );
}
