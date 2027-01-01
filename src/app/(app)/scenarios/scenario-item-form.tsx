"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { createScenarioPlannedItem } from "@/app/actions/scenarios";
import { useActionToast } from "@/components/action-toaster";

type Option = { id: string; label: string };

/**
 * Szenario-Planposten anlegen: entweder eine zusätzliche Zahlung (z. B. neue
 * Finanzierung) oder ein geänderter Betrag für einen bestehenden Planposten ab
 * einem Datum (ADR-0008).
 */
export function ScenarioItemForm({
  scenarioId,
  plannedItems,
  categories,
}: {
  scenarioId: string;
  plannedItems: Option[];
  categories: Option[];
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [replaces, setReplaces] = useState("");
  const [state, action, pending] = useActionState(
    async (_p: { error?: string; ok?: boolean }, fd: FormData) => createScenarioPlannedItem(fd),
    {},
  );
  useEffect(() => {
    if (state?.ok) {
      ref.current?.reset();
      setReplaces("");
    }
  }, [state]);
  useActionToast(state, "Szenario-Planposten gespeichert");
  const isReplace = replaces !== "";

  return (
    <form ref={ref} action={action} data-no-toast className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
      <input type="hidden" name="scenarioId" value={scenarioId} />
      <div className="lg:col-span-2">
        <label className="label">Art</label>
        <select
          name="replacesPlannedItemId"
          className="input"
          value={replaces}
          onChange={(e) => setReplaces(e.target.value)}
        >
          <option value="">Zusätzliche Zahlung</option>
          {plannedItems.map((p) => (
            <option key={p.id} value={p.id}>
              Betrag ändern: {p.label}
            </option>
          ))}
        </select>
      </div>
      {!isReplace && (
        <div className="lg:col-span-2">
          <label className="label">Bezeichnung</label>
          <input name="name" className="input" placeholder="z. B. Finanzierung neues Fahrzeug" required />
        </div>
      )}
      <div>
        <label className="label">{isReplace ? "Neuer Betrag" : "Betrag"}</label>
        <input name="amount" className="input" placeholder="-620,00" inputMode="decimal" required />
        <p className="mt-1 text-xs text-slate-400">− = Auszahlung</p>
      </div>
      {!isReplace && (
        <div>
          <label className="label">Rhythmus</label>
          <select name="recurrence" className="input" defaultValue="MONTHLY">
            <option value="ONCE">einmalig</option>
            <option value="MONTHLY">monatlich</option>
            <option value="QUARTERLY">quartalsweise</option>
            <option value="YEARLY">jährlich</option>
            <option value="WEEKLY">wöchentlich</option>
          </select>
        </div>
      )}
      <div>
        <label className="label">ab</label>
        <input name="startDate" type="date" className="input" required />
      </div>
      <div>
        <label className="label">bis (optional)</label>
        <input name="endDate" type="date" className="input" />
      </div>
      {!isReplace && (
        <div className="lg:col-span-2">
          <label className="label">Kategorie (optional)</label>
          <select name="categoryId" className="input" defaultValue="">
            <option value="">ohne</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex items-end">
        <button className="btn-secondary" type="submit" disabled={pending}>
          {pending ? "Speichert…" : "Hinzufügen"}
        </button>
      </div>
      {state?.error && <p className="text-sm text-red-600 sm:col-span-2 lg:col-span-6">{state.error}</p>}
    </form>
  );
}
