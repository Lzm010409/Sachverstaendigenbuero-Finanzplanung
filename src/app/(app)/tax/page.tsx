import Link from "next/link";
import { getVatForecast, type VatPeriod } from "@/lib/tax";
import { todayUTC } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { PageAlerts } from "@/components/page-alerts";
import { IncomeTaxSection } from "./income-tax-section";
import { TaxReserveSection } from "./tax-reserve-section";
import { TaxPaymentsSection } from "./tax-payments-section";
import { BwaOverviewSection } from "./bwa-overview-section";

export const dynamic = "force-dynamic";

function VatStatus({ period: p, today }: { period: VatPeriod; today: Date }) {
  if (p.paidOn) return <span className="badge bg-emerald-100 text-emerald-700">bezahlt am {p.paidOn.toLocaleDateString("de-DE", { timeZone: "UTC" })}</span>;
  if (p.isEstimate) return <span className="badge bg-sky-100 text-sky-700">Schätzung</span>;
  if (p.vatPayable <= 0) return <span className="badge bg-slate-100 text-slate-500">Erstattung</span>;
  if (p.paid) return <span className="badge bg-slate-100 text-slate-500">fällig gewesen</span>;
  if (p.dueDate < today) return <span className="badge bg-red-100 text-red-700">keine Abbuchung gefunden</span>;
  return <span className="badge bg-amber-100 text-amber-700">offen</span>;
}

export default async function TaxPage() {
  const { ratePercent, basis, extension, source, periods, prepayment } = await getVatForecast(3, 3);
  const basisLabel = basis === "ist" ? "Istversteuerung (nach Zahldatum)" : "Sollversteuerung (nach Rechnungsdatum)";
  const today = todayUTC();
  const upcoming = periods.filter((p) => !p.paid && p.periodEnd <= today && p.vatPayable > 0);
  const nextDue = upcoming[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Steuern: USt-Vorschau und Ertragsteuer-Schätzung</h1>
        <p className="text-sm text-slate-500">
          Führend sind BWA und Umsatzsteuer-Voranmeldung des Steuerberaters. Monate ohne Voranmeldung sind vorläufig geschätzt,{" "}
          {source === "sevdesk" ? (
            <span className="text-slate-600">aus sevDesk</span>
          ) : (
            <span className="text-amber-600">aus Umsätzen ({String(ratePercent).replace(".", ",")} %)</span>
          )}{" "}
          · <span className="font-medium text-slate-600">{basisLabel}</span>
          {extension && <> · mit Dauerfristverlängerung</>}
          {" "}· Zyklus/Besteuerungsart unter <Link href="/settings" className="text-brand underline">Einstellungen</Link>.
        </p>
      </div>

      <PageAlerts page="/tax" />

      <TaxReserveSection />

      <TaxPaymentsSection />

      {nextDue && (
        <div className="card flex items-start gap-3 border-amber-200 bg-amber-50 text-sm text-amber-800">
          <span className="text-xl">🧾</span>
          <div>
            <strong>Nächste USt-Zahlung:</strong> {formatCents(nextDue.vatPayable)}, fällig am{" "}
            {nextDue.dueDate.toLocaleDateString("de-DE")} ({nextDue.label},{" "}
            {nextDue.basis === "voranmeldung" ? "laut Voranmeldung" : "vorläufig, Voranmeldung fehlt noch"}).
          </div>
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-3 py-2 text-left">Zeitraum</th>
              <th className="px-3 py-2 text-left">Fällig</th>
              <th className="px-3 py-2 text-right">USt auf Erlöse</th>
              <th className="px-3 py-2 text-right">Vorsteuer</th>
              <th className="px-3 py-2 text-right">Zahllast</th>
              <th className="px-3 py-2 text-left">Quelle</th>
              <th className="px-3 py-2 text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.label} className={`border-b border-slate-50 ${p.isEstimate ? "bg-slate-50/50" : ""}`}>
                <td className="px-3 py-1.5 font-medium text-slate-700">{p.label}</td>
                <td className="px-3 py-1.5 whitespace-nowrap text-slate-500">{p.dueDate.toLocaleDateString("de-DE")}</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700">{formatCents(p.vatOnRevenue)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">{formatCents(p.vatOnCost)}</td>
                <td className={`px-3 py-1.5 text-right font-semibold tabular-nums ${p.vatPayable < 0 ? "text-emerald-600" : "text-red-600"}`}>
                  {formatCents(p.vatPayable)}
                  {p.averaged && <div className="text-xs font-normal text-slate-500">vorsichtig: Schnitt der letzten drei Voranmeldungen</div>}
                  {p.prepaymentDeducted > 0 && (
                    <div className="text-xs font-normal text-slate-500">nach Abzug Sondervorauszahlung {formatCents(p.prepaymentDeducted)}</div>
                  )}
                </td>
                <td className="px-3 py-1.5 text-slate-600">{p.basis === "voranmeldung" ? "Voranmeldung" : "vorläufig geschätzt"}</td>
                <td className="px-3 py-1.5"><VatStatus period={p} today={today} /></td>
              </tr>
            ))}
            {prepayment && (
              <tr className="border-b border-slate-50">
                <td className="px-3 py-1.5 font-medium text-slate-700">Sondervorauszahlung {prepayment.year}</td>
                <td className="px-3 py-1.5 whitespace-nowrap text-slate-500">{prepayment.dueDate.toLocaleDateString("de-DE")}</td>
                <td colSpan={2} className="px-3 py-1.5 text-right text-xs text-slate-500">ein Elftel der USt {prepayment.year - 1}, wird im Dezember verrechnet</td>
                <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-red-600">{formatCents(prepayment.amount)}</td>
                <td className="px-3 py-1.5 text-slate-600">{prepayment.source === "voranmeldung" ? "Voranmeldung" : "vorläufig geschätzt"}</td>
                <td className="px-3 py-1.5">
                  {prepayment.paid ? <span className="badge bg-slate-100 text-slate-500">bezahlt</span> : <span className="badge bg-amber-100 text-amber-700">offen</span>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400">
        „Bezahlt am“ heißt: Auf dem Konto steht eine Abbuchung mit genau diesem Betrag. Das ist nur eine Kontrolle und ändert keine Zahl.{" "}
        {source === "sevdesk"
          ? `Vorläufige Monate: tatsächliche Steuerbeträge (sumTax) der Rechnungen (USt) und Belege (Vorsteuer) aus sevDesk, ausschließlich in EUR und mit MwSt > 0. ${basis === "ist" ? "Istversteuerung: Zuordnung nach Zahldatum (payDate); unbezahlte Dokumente zählen noch nicht." : "Sollversteuerung: Zuordnung nach Beleg-/Rechnungsdatum."} §13b und Sonderfälle unberücksichtigt — als Orientierung, nicht als Steuererklärung.`
          : "Kein sevDesk-Token: vereinfachte Schätzung aus den gebuchten Umsätzen (Brutto → Netto bei einheitlichem Satz). Diese Schätzung ist bereits zahlungsbasiert (Ist-nah)."}
      </p>

      <IncomeTaxSection />

      <BwaOverviewSection />
    </div>
  );
}
