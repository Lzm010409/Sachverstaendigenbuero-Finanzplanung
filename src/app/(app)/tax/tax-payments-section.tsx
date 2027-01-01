import { formatCents } from "@/lib/money";
import { getUpcomingTaxPayments } from "@/lib/tax-payments";

const cell = (cents: number) => (cents === 0 ? <span className="text-slate-300">–</span> : formatCents(cents));

/** Geplante Steuerzahlungen der nächsten zwölf Monate aus den Planposten (ADR-0012). */
export async function TaxPaymentsSection() {
  const rows = await getUpcomingTaxPayments();
  const sum = (k: "est" | "gewst" | "ust" | "total") => rows.reduce((s, r) => s + r[k], 0);

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Geplante Steuerzahlungen, nächste zwölf Monate</h2>
        <p className="text-sm text-slate-500">
          Deine Sollwerte aus den Planposten. Diese Beträge stecken schon in der Liquiditätsvorschau.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-1 text-left font-medium">Monat</th>
              <th className="px-2 py-1 text-right font-medium">Einkommensteuer</th>
              <th className="px-2 py-1 text-right font-medium">Gewerbesteuer</th>
              <th className="px-2 py-1 text-right font-medium">Umsatzsteuer</th>
              <th className="px-2 py-1 text-right font-medium">USt laut Steuerberater / Schätzung</th>
              <th className="py-1 text-right font-medium">Geplant gesamt</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.length === 0 && (
              <tr><td colSpan={6} className="py-1 text-slate-500">Keine Planposten in den Steuer-Kategorien.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={r.month} className="border-b border-slate-50 align-top">
                <td className="py-1">
                  {new Date(`${r.month}-01T00:00:00.000Z`).toLocaleDateString("de-DE", { month: "long", year: "numeric", timeZone: "UTC" })}
                  <div className="text-xs text-slate-500">{r.items.join(" · ")}</div>
                </td>
                <td className="whitespace-nowrap px-2 py-1 text-right">{cell(r.est)}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right">{cell(r.gewst)}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right">{cell(r.ust)}</td>
                <td className="whitespace-nowrap px-2 py-1 text-right text-slate-500">{r.vatExpected === null ? "" : formatCents(r.vatExpected)}</td>
                <td className="whitespace-nowrap py-1 text-right font-medium">{cell(r.total)}</td>
              </tr>
            ))}
            {rows.length > 0 && (
              <tr className="font-semibold">
                <td className="py-1">Summe</td>
                <td className="px-2 py-1 text-right">{cell(sum("est"))}</td>
                <td className="px-2 py-1 text-right">{cell(sum("gewst"))}</td>
                <td className="px-2 py-1 text-right">{cell(sum("ust"))}</td>
                <td></td>
                <td className="py-1 text-right">{cell(sum("total"))}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
