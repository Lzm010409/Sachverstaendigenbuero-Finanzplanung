import { formatCents } from "@/lib/money";
import { getTaxReserve, TAX_RESERVE_NOTES } from "@/lib/tax-reserve-data";

/** Steuerrücklage (ADR-0011): was vom Kontostand schon für Steuern gebunden ist. */
export async function TaxReserveSection() {
  const r = await getTaxReserve();
  const belowMin = r.minLiquidity > 0 && r.freeHigh < r.minLiquidity;

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Steuerrücklage</h2>
        <p className="text-sm text-slate-500">
          Steuern für abgelaufene Zeiträume, die noch nicht bezahlt sind, gemessen am heutigen Kontostand.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-1 text-left font-medium">Posten</th>
              <th className="py-1 text-left font-medium">Fällig</th>
              <th className="py-1 text-right font-medium">günstig</th>
              <th className="py-1 text-right font-medium">pessimistisch</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {r.items.length === 0 && (
              <tr><td colSpan={4} className="py-1 text-slate-500">Keine offenen Steuern aus abgelaufenen Zeiträumen.</td></tr>
            )}
            {r.items.map((i) => (
              <tr key={i.label}>
                <td className="py-0.5">{i.label}</td>
                <td className="whitespace-nowrap text-slate-500">{i.due ? i.due.toLocaleDateString("de-DE", { timeZone: "UTC" }) : "mit Bescheid"}</td>
                <td className="text-right">{formatCents(i.low)}</td>
                <td className="text-right">{formatCents(i.high)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-semibold">
              <td className="py-1" colSpan={2}>Rücklage gesamt</td>
              <td className="text-right">{formatCents(r.totalLow)}</td>
              <td className="text-right">{formatCents(r.totalHigh)}</td>
            </tr>
            <tr>
              <td className="py-0.5" colSpan={2}>Kontostand nach Rücklage</td>
              <td className={`text-right ${r.freeLow < 0 ? "text-red-600" : ""}`}>{formatCents(r.freeLow)}</td>
              <td className={`text-right ${r.freeHigh < 0 ? "text-red-600" : ""}`}>{formatCents(r.freeHigh)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {belowMin && (
        <p className="text-sm text-amber-700">
          Im pessimistischen Fall liegt der Kontostand nach Rücklage unter der Mindestliquidität von {formatCents(r.minLiquidity)}.
        </p>
      )}
      <p className="text-xs text-slate-400">{TAX_RESERVE_NOTES.join(" ")}</p>
    </section>
  );
}
