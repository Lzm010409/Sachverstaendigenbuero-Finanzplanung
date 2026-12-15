"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

type Option = { value: string; label: string; href: string };

/**
 * Auswahlfeld „Basis / Szenario" für die Übersicht. Die Ziel-URLs baut der
 * Server; der Client navigiert nur dorthin (Szenario steht in der URL, ?s=).
 */
export function ScenarioSelect({ options, value }: { options: Option[]; value: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      <span>Szenario</span>
      <select
        className="input w-auto py-1 text-sm"
        value={value}
        disabled={pending}
        aria-label="Szenario für Graph und Monatstabelle"
        onChange={(e) => {
          const target = options.find((o) => o.value === e.target.value);
          if (target) startTransition(() => router.push(target.href));
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
