import { estimateAllYears } from "@/lib/tax-estimate";
import { prisma } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { todayUTC } from "@/lib/dates";
import { refreshTaxEstimate } from "@/app/actions/tax";
import { BwaUploadForm } from "./bwa-upload-form";

const MONATE = ["", "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const ANLASS: Record<string, string> = { bwa: "BWA", profil: "Profil", wochenbericht: "Woche", manuell: "manuell" };

function Betrag({ cents, bold }: { cents: number; bold?: boolean }) {
  return (
    <span className={`tabular-nums ${bold ? "font-semibold" : ""} ${cents > 0 ? "text-red-600" : cents < 0 ? "text-emerald-600" : "text-slate-500"}`}>
      {formatCents(cents)}
    </span>
  );
}

/**
 * Ertragsteuer-Schätzung (ADR-0010): je Jahr mit Steuerprofil die erwartete
 * Abschlusszahlung (ESt/Soli/KiSt + GewSt − festgesetzte Vorauszahlungen).
 */
export async function IncomeTaxSection() {
  const [estimates, history] = await Promise.all([
    estimateAllYears(),
    prisma.taxEstimate.findMany({ orderBy: { createdAt: "desc" }, take: 60 }),
  ]);
  const thisYear = todayUTC().getUTCFullYear();

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Ertragsteuer-Schätzung</h2>
          <p className="text-sm text-slate-500">
            Erwartete Abschlusszahlung je Jahr: Gewinn laut BWA des Steuerberaters, nur für Monate ohne BWA vorläufig aus Ist-Umsätzen und Plan,
            daraus ESt/Soli/KiSt und GewSt abzüglich der festgesetzten Vorauszahlungen. Plus = Nachzahlung.
          </p>
        </div>
        <form action={async () => { "use server"; await refreshTaxEstimate(); }}>
          <button className="btn-secondary" type="submit">Neu berechnen und speichern</button>
        </form>
      </div>

      <div className="card">
        <BwaUploadForm defaultYear={thisYear} />
      </div>

      {estimates.length === 0 && (
        <div className="card text-sm text-slate-500">
          Noch kein Steuerprofil angelegt. Profile (Angaben aus dem letzten Bescheid) werden über den Finance-Connector
          gepflegt (<code>set_tax_profile</code>).
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {estimates
          .slice()
          .sort((a, b) => b.year - a.year)
          .map((e) => {
            const verlauf = history.filter((h) => h.year === e.year).slice(0, 8);
            return (
              <div key={e.year} className="card space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-slate-900">Steuer {e.year}</h3>
                    <p className="text-xs text-slate-500">
                      {e.bwaMonth > 0 ? `BWA bis ${MONATE[e.bwaMonth]} ${e.year}` : "ohne BWA"}
                      {e.bwaMonth < 12 ? " · Rest aus Ist und Plan" : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-xs uppercase tracking-wide text-slate-500">Abschlusszahlung</div>
                    <div className="text-lg">
                      {e.low.settlementTotal !== e.high.settlementTotal && (
                        <><Betrag cents={e.low.settlementTotal} bold /> <span className="text-slate-400">bis</span>{" "}</>
                      )}
                      <Betrag cents={e.high.settlementTotal} bold />
                    </div>
                  </div>
                </div>

                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-1 text-left font-medium"></th>
                      <th className="py-1 text-right font-medium">günstig</th>
                      <th className="py-1 text-right font-medium">pessimistisch</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    <tr><td className="py-0.5">Gewinn {e.year} (hochgerechnet)</td><td className="text-right">{formatCents(e.profit.low)}</td><td className="text-right">{formatCents(e.profit.high)}</td></tr>
                    <tr><td className="py-0.5">ESt + Soli + KiSt</td><td className="text-right">{formatCents(e.low.incomeTaxTotal)}</td><td className="text-right">{formatCents(e.high.incomeTaxTotal)}</td></tr>
                    <tr><td className="py-0.5">Gewerbesteuer</td><td className="text-right">{formatCents(e.low.tradeTax)}</td><td className="text-right">{formatCents(e.high.tradeTax)}</td></tr>
                    <tr className="border-t border-slate-100"><td className="py-0.5">Abschluss ESt (nach Vorauszahlungen)</td><td className="text-right"><Betrag cents={e.low.settlementIncomeTax} /></td><td className="text-right"><Betrag cents={e.high.settlementIncomeTax} /></td></tr>
                    <tr><td className="py-0.5">Abschluss GewSt (nach Vorauszahlungen)</td><td className="text-right"><Betrag cents={e.low.settlementTradeTax} /></td><td className="text-right"><Betrag cents={e.high.settlementTradeTax} /></td></tr>
                  </tbody>
                </table>

                <details className="text-xs text-slate-500">
                  <summary className="cursor-pointer">Wie der Gewinn zustande kommt</summary>
                  <ul className="mt-1 space-y-0.5">
                    <li>BWA-Ergebnis bis {e.bwaMonth > 0 ? MONATE[e.bwaMonth] : "–"}: {formatCents(e.profit.bwaResultYtd)}</li>
                    <li>+ in der BWA gebuchte Gewerbesteuer (steuerlich nicht abziehbar): {formatCents(e.profit.tradeTaxBookedYtd)}</li>
                    <li>+ Monate ohne BWA (Ist und Plan, ohne nicht gewinnwirksame Kategorien): {formatCents(e.profit.monthsAfterBwa)}</li>
                    {e.profit.calibration && (
                      <li>
                        + Angleichung an die BWA: {formatCents(e.profit.calibration.deviation)} je Monat; pessimistisch mindestens{" "}
                        {formatCents(e.profit.calibration.average)} Gewinn je Monat
                      </li>
                    )}
                    <li>− restliche Abschreibungen: {formatCents(e.profit.afaRest)}</li>
                    {e.profit.adjustment !== 0 && <li>+ Korrektur laut Profil: {formatCents(e.profit.adjustment)}</li>}
                    {e.profit.expectedClosing !== 0 && <li>Nur günstig: erwartete Abschlussbuchungen laut Profil: {formatCents(e.profit.expectedClosing)}</li>}
                  </ul>
                </details>

                {e.notes.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-xs text-amber-700">
                    {e.notes.map((n) => <li key={n}>{n}</li>)}
                  </ul>
                )}

                {verlauf.length > 0 && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-slate-500">Verlauf ({verlauf.length})</summary>
                    <table className="mt-1 w-full tabular-nums">
                      <tbody>
                        {verlauf.map((h) => (
                          <tr key={h.id} className="border-b border-slate-50">
                            <td className="py-0.5 text-slate-500">{h.createdAt.toLocaleDateString("de-DE")}</td>
                            <td className="text-slate-500">{ANLASS[h.trigger] ?? h.trigger}{h.bwaMonth > 0 ? ` · BWA ${h.bwaMonth}` : ""}</td>
                            <td className="text-right"><Betrag cents={h.settlementLow} /></td>
                            <td className="text-right"><Betrag cents={h.settlementHigh} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </div>
            );
          })}
      </div>
      <p className="text-xs text-slate-400">
        Planungswert, keine Steuerberechnung: keine Hinzurechnungen/Kürzungen bei der GewSt, keine Sonderabschreibungen,
        Tarif künftiger Jahre wie der zuletzt hinterlegte. Maßgeblich ist der Bescheid bzw. die Berechnung des Steuerberaters.
      </p>
    </section>
  );
}
