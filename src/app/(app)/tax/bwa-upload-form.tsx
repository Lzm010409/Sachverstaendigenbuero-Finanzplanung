"use client";

import { useActionState, useRef, useEffect } from "react";
import { saveBwaManual, uploadBwaPdf } from "@/app/actions/tax";
import { useActionToast } from "@/components/action-toaster";
import type { FormState } from "@/app/actions/types";

/** BWA-Kurzbericht hochladen oder Werte von Hand eintragen (ADR-0010). */
export function BwaUploadForm({ defaultYear }: { defaultYear: number }) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (_p: FormState, fd: FormData) => uploadBwaPdf(fd), {});
  const [mState, mAction, mPending] = useActionState(async (_p: FormState, fd: FormData) => saveBwaManual(fd), {});
  useActionToast(state, state?.message ?? "BWA übernommen");
  useActionToast(mState, mState?.message ?? "BWA gespeichert");
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);

  return (
    <div className="space-y-3">
      <form ref={ref} action={action} data-no-toast className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <label className="label">BWA-Kurzberichte (PDF vom Steuerberater, mehrere auf einmal möglich)</label>
          <input name="file" type="file" accept="application/pdf" multiple className="input py-1.5" required />
        </div>
        <button className="btn-primary" type="submit" disabled={pending}>
          {pending ? "Liest…" : "Hochladen und neu schätzen"}
        </button>
      </form>
      {state?.error && <p className="whitespace-pre-line text-sm text-red-600">{state.error}</p>}

      <details className="text-sm">
        <summary className="cursor-pointer text-slate-500">Werte von Hand eintragen (z. B. bei gescannten Berichten)</summary>
        <form action={mAction} data-no-toast className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
          <div>
            <label className="label">Jahr</label>
            <input name="year" type="number" className="input" defaultValue={defaultYear} min={2020} max={2100} required />
          </div>
          <div>
            <label className="label">bis Monat</label>
            <input name="month" type="number" className="input" min={1} max={12} required />
          </div>
          <div>
            <label className="label">Betriebseinnahmen kum.</label>
            <input name="income" className="input" inputMode="decimal" placeholder="404.009,76" required />
          </div>
          <div>
            <label className="label">Betriebsausgaben kum.</label>
            <input name="expenses" className="input" inputMode="decimal" placeholder="188.545,08" required />
          </div>
          <div>
            <label className="label">Abschreibungen kum.</label>
            <input name="afa" className="input" inputMode="decimal" placeholder="24.660,50" />
          </div>
          <div>
            <label className="label">USt laut Voranmeldung</label>
            <input name="vat" className="input" inputMode="decimal" placeholder="optional" />
          </div>
          <div className="flex items-end">
            <button className="btn-secondary" type="submit" disabled={mPending}>
              {mPending ? "Speichert…" : "Speichern"}
            </button>
          </div>
        </form>
        {mState?.error && <p className="mt-1 text-sm text-red-600">{mState.error}</p>}
      </details>
    </div>
  );
}
