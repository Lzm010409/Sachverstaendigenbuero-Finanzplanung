import Link from "next/link";
import { Fragment } from "react";
import { getAnnualPlan, type AnnualPlanRow } from "@/lib/annual-plan";
import { groupRowsByCategoryGroup, sumBy } from "@/lib/category-tree";
import { todayUTC } from "@/lib/dates";
import { PlanCell } from "./plan-cell";

export const dynamic = "force-dynamic";

const eur = (cents: number) => (cents === 0 ? "–" : (cents / 100).toLocaleString("de-DE", { maximumFractionDigits: 0 }) + " €");

export default async function AnnualPlanPage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const sp = await searchParams;
  const today = todayUTC();
  const thisYear = today.getUTCFullYear();
  const year = Math.min(thisYear + 2, Math.max(thisYear - 1, Number(sp.y) || thisYear));
  const plan = await getAnnualPlan(year, today);

  const section = (kind: "INCOME" | "EXPENSE") => plan.rows.filter((r) => r.kind === kind);
  const colSums = (rows: AnnualPlanRow[]) => plan.months.map((_, i) => sumBy(rows, (r) => r.values[i]));
  const income = section("INCOME");
  const expense = section("EXPENSE");
  const incSums = colSums(income);
  const expSums = colSums(expense);

  const renderSection = (title: string, rows: AnnualPlanRow[], tone: "in" | "out") => {
    const groups = groupRowsByCategoryGroup(rows, (r) => r.categoryId, plan.categories);
    return (
      <tbody>
        <tr className={tone === "in" ? "bg-emerald-50" : "bg-red-50"}>
          <td colSpan={plan.months.length + 3} className={`sticky left-0 px-3 py-1.5 text-xs font-semibold uppercase ${tone === "in" ? "text-emerald-700" : "text-red-700"}`}>
            {title}
          </td>
        </tr>
        {groups.map((g) => (
          <Fragment key={g.group?.id ?? "ohne"}>
            {g.group && (
              <tr className="bg-slate-50">
                <td className="sticky left-0 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-700">{g.group.name}</td>
                <td className="px-2 py-1.5 text-right text-xs text-slate-400">{eur(sumBy(g.rows, (r) => r.avg3))}</td>
                {plan.months.map((m, i) => (
                  <td key={m.key} className="px-2 py-1.5 text-right text-sm font-semibold tabular-nums text-slate-700">
                    {eur(sumBy(g.rows, (r) => r.values[i]))}
                  </td>
                ))}
                <td className="px-2 py-1.5 text-right text-sm font-semibold tabular-nums text-slate-800">{eur(sumBy(g.rows, (r) => r.total))}</td>
              </tr>
            )}
            {g.rows.map((r) => (
              <tr key={r.categoryId} className="border-b border-slate-50">
                <td className={`sticky left-0 whitespace-nowrap bg-white py-1.5 pr-3 text-sm text-slate-700 ${g.group ? "pl-7" : "pl-3"}`}>
                  <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ backgroundColor: r.color }} />
                  {r.name}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-right text-xs tabular-nums text-slate-400" title="Ø gebucht in den letzten 3 vollen Monaten">
                  {eur(r.avg3)}
                </td>
                {plan.months.map((m, i) => (
                  <PlanCell
                    key={m.key}
                    categoryId={r.categoryId}
                    month={m.key}
                    value={r.values[i]}
                    planned={r.plannedHints[i]}
                    editable={!m.isPast}
                  />
                ))}
                <td className="whitespace-nowrap px-2 py-1.5 text-right text-sm font-medium tabular-nums text-slate-800">{eur(r.total)}</td>
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Jahresplan {year}</h1>
          <p className="text-sm text-slate-500">
            Plane Einnahmen und Ausgaben je Kategorie und Monat. Klick auf einen Betrag ändert ihn <strong>ab diesem
            Monat</strong> für alle Folgemonate. Vergangene Monate sind grau und fest. ● = zusätzlich Planposten mit Datum.
          </p>
        </div>
        <div className="flex items-center gap-1">
          {year > thisYear - 1 ? <Link href={`/plan?y=${year - 1}`} className="btn-secondary px-2 py-1 text-sm">◄</Link> : <span className="btn-secondary cursor-not-allowed px-2 py-1 text-sm opacity-40">◄</span>}
          <span className="min-w-[4rem] text-center text-sm font-medium text-slate-700">{year}</span>
          {year < thisYear + 2 ? <Link href={`/plan?y=${year + 1}`} className="btn-secondary px-2 py-1 text-sm">►</Link> : <span className="btn-secondary cursor-not-allowed px-2 py-1 text-sm opacity-40">►</span>}
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-slate-200">
              <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Kategorie</th>
              <th className="whitespace-nowrap px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-400">Ø Ist 3 M.</th>
              {plan.months.map((m) => (
                <th key={m.key} className={`px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide ${m.isPast ? "text-slate-300" : "text-slate-500"}`}>
                  {m.label}
                </th>
              ))}
              <th className="px-2 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500">Summe</th>
            </tr>
          </thead>
          {renderSection("Einnahmen", income, "in")}
          {renderSection("Ausgaben", expense, "out")}
          <tbody>
            {[
              { label: "Summe Einnahmen", values: incSums },
              { label: "Summe Ausgaben", values: expSums },
              { label: "Ergebnis", values: incSums.map((v, i) => v - expSums[i]) },
            ].map((row, idx) => (
              <tr key={row.label} className={idx === 2 ? "border-t-2 border-slate-200 bg-slate-100 font-semibold" : "bg-slate-50"}>
                <td className="sticky left-0 whitespace-nowrap bg-inherit px-3 py-1.5 text-sm text-slate-800">{row.label}</td>
                <td />
                {row.values.map((v, i) => (
                  <td key={plan.months[i].key} className={`whitespace-nowrap px-2 py-1.5 text-right text-sm tabular-nums ${idx === 2 && v < 0 ? "text-red-600" : "text-slate-800"}`}>
                    {eur(v)}
                  </td>
                ))}
                <td className={`whitespace-nowrap px-2 py-1.5 text-right text-sm tabular-nums ${idx === 2 && row.values.reduce((s, v) => s + v, 0) < 0 ? "text-red-600" : "text-slate-800"}`}>
                  {eur(row.values.reduce((s, v) => s + v, 0))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
