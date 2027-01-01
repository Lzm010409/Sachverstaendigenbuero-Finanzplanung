import type { BwaReport } from "@prisma/client";
import { buildBwaOverview, type BwaOverviewRow } from "@/lib/bwa-overview";
import type { BwaRow } from "@/lib/bwa-parse";
import { prisma } from "@/lib/db";
import { todayUTC } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import { getVatBookings } from "@/lib/tax";
import { getPlanningSettings } from "@/lib/planning";
import { vatDueDate } from "@/lib/tax-reserve";
import { findVatPayment } from "@/lib/vat-sources";
import { BwaMonthRow } from "./bwa-month-row";

const MONATE = ["", "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const betrag = (cents: number | null) => (cents === null ? <span className="text-slate-400">–</span> : formatCents(cents));

const datum = (d: Date) => d.toLocaleDateString("de-DE", { timeZone: "UTC" });

/** Alle Zeilen eines Berichts samt Voranmeldung, aufgebaut wie im PDF. */
function BwaDetail({ report: r, rows }: { report: BwaReport; rows: BwaRow[] }) {
  const vat: [string, number | null][] = [
    ["Umsatzsteuer", r.vatOutput],
    ["Vorsteuer", r.vatInput],
    ["Abzug Sondervorauszahlung (Kennziffer 39)", r.vatPrepaymentDeducted || null],
    ["Zahlbetrag (Kennziffer 83)", r.vatPayable],
    [`Sondervorauszahlung ${r.year + 1} (Kennziffer 38)`, r.vatNextPrepayment],
  ];
  return (
    <div className="text-xs text-slate-600">
      <div className="flex flex-wrap gap-x-12 gap-y-4">
        <table>
          <thead>
            <tr className="text-slate-500"><th className="text-left font-medium">BWA</th><th className="px-4 text-right font-medium">Monat</th><th className="text-right font-medium">aufgelaufen</th></tr>
          </thead>
          <tbody>
            {rows.map((z) => (
              <tr key={z.label}>
                <td className="py-0.5">{z.label}</td>
                <td className="whitespace-nowrap px-4 text-right">{formatCents(z.month)}</td>
                <td className="whitespace-nowrap text-right">{formatCents(z.ytd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.vatPayable !== null && (
          <table className="self-start">
            <thead><tr className="text-slate-500"><th className="text-left font-medium">Umsatzsteuer-Voranmeldung</th><th></th></tr></thead>
            <tbody>
              {vat.filter(([, v]) => v !== null).map(([label, v]) => (
                <tr key={label}><td className="py-0.5 pr-4">{label}</td><td className="whitespace-nowrap text-right">{formatCents(v ?? 0)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="mt-2 text-slate-500">Datei: {r.source}</div>
    </div>
  );
}

function Status({ row }: { row: BwaOverviewRow }) {
  if (row.status === "fehlt") return <span className="badge bg-red-100 text-red-700">BWA fehlt</span>;
  if (row.status === "geaendert") {
    return (
      <span className="badge bg-amber-100 text-amber-700" title="Das aufgelaufene Ergebnis passt nicht zum Vormonat: Ein früherer Monat wurde nachträglich geändert.">
        Vormonate geändert: {formatCents(row.correction)}
      </span>
    );
  }
  if (!row.report?.rows) return <span className="badge bg-slate-100 text-slate-600">ohne Einzelwerte</span>;
  return <span className="badge bg-emerald-100 text-emerald-700">Summen geprüft</span>;
}

/** Alle ausgelesenen BWA-Werte zum Vergleich mit den PDFs (ADR-0012). */
export async function BwaOverviewSection() {
  const [reports, bookings, { vatExtension }] = await Promise.all([
    prisma.bwaReport.findMany({ orderBy: [{ year: "desc" }, { month: "asc" }] }),
    getVatBookings(),
    getPlanningSettings(),
  ]);
  const years = [...new Set(reports.map((r) => r.year))];
  const typed = reports.map((r) => ({ ...r, rows: r.rows as unknown as BwaRow[] | null }));

  const today = todayUTC();
  const paymentText = (vat: number | null, paid: Date | null, due: Date) => {
    if (vat === null) return "";
    if (vat <= 0) return "Erstattung";
    if (paid) return datum(paid);
    return due >= today ? `fällig ${datum(due)}` : "keine gefunden";
  };
  const dueDate = (year: number, month: number) => vatDueDate(new Date(Date.UTC(year, month, 1)), vatExtension);
  const paidOn = (year: number, month: number, amounts: number[]) => {
    return findVatPayment(amounts, { periodEnd: new Date(Date.UTC(year, month, 1)), dueDate: dueDate(year, month) }, bookings);
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Ausgelesene BWA-Werte</h2>
        <p className="text-sm text-slate-500">
          So stehen die Zahlen in der App. „Summen geprüft“ heißt: Die Einzelzeilen ergeben genau die Summen der BWA.
          Ein Klick auf den Monat zeigt jede Zeile zum Vergleich mit dem PDF.
        </p>
      </div>
      {years.length === 0 && <div className="card text-sm text-slate-500">Noch keine BWA hochgeladen.</div>}
      {years.map((year) => (
        <div key={year} className="card overflow-x-auto p-0">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2 text-left">{year}</th>
                <th className="px-3 py-2 text-right">Einnahmen</th>
                <th className="px-3 py-2 text-right">Ausgaben</th>
                <th className="px-3 py-2 text-right">Ergebnis</th>
                <th className="px-3 py-2 text-right">Ergebnis aufgelaufen</th>
                <th className="px-3 py-2 text-right">USt-Voranmeldung</th>
                <th className="px-3 py-2 text-left">Abbuchung</th>
                <th className="px-3 py-2 text-left">Prüfung</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {buildBwaOverview(year, typed).map((row) => {
                const stored = reports.find((r) => r.year === year && r.month === row.month);
                const vat = stored?.vatPayable ?? null;
                const paid = vat !== null && vat > 0 ? paidOn(year, row.month, [vat, vat + (stored?.vatNextPrepayment ?? 0)]) : null;
                const cell = "whitespace-nowrap px-3 py-1.5 text-right";
                return (
                  <BwaMonthRow
                    key={row.month}
                    label={MONATE[row.month]}
                    colSpan={8}
                    cells={
                      <>
                        <td className={cell}>{betrag(row.income)}</td>
                        <td className={cell}>{betrag(row.expenses)}</td>
                        <td className={cell}>{betrag(row.result)}</td>
                        <td className={`${cell} font-medium`}>{betrag(row.resultYtd)}</td>
                        <td className={cell}>{betrag(vat)}</td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-slate-500">{paymentText(vat, paid, dueDate(year, row.month))}</td>
                        <td className="whitespace-nowrap px-3 py-1.5"><Status row={row} /></td>
                      </>
                    }
                  >
                    {stored && row.report?.rows ? <BwaDetail report={stored} rows={row.report.rows} /> : undefined}
                  </BwaMonthRow>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </section>
  );
}
