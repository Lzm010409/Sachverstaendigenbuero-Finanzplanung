import Link from "next/link";
import { prisma } from "@/lib/db";
import { getBudgetStatus, getCashflowMatrix, type CashflowMonth } from "@/lib/analytics";
import { getForecast } from "@/lib/queries";
import { getDashboardKpis, DEFAULT_KPI_IDS } from "@/lib/dashboard-kpis";
import { getPlanningSettings } from "@/lib/planning";
import { getSetting } from "@/lib/settings";
import { clearActiveScenario } from "@/app/actions/scenarios";
import { formatCents } from "@/lib/money";
import { AMPEL } from "@/lib/budget-color";
import { CashflowChart } from "@/components/cashflow-chart";
import { BudgetStatusCard } from "@/components/budget-status-card";
import { KpiGrid } from "@/components/kpi-grid";
import { CustomKpiCard } from "@/components/custom-kpi-card";
import { getCustomKpiDefs, computeCustomKpis } from "@/lib/custom-kpi";
import { PivotSections } from "./pivot-sections";
import { AttentionList } from "@/components/page-alerts";
import { ScenarioSelect } from "@/components/scenario-select";
import { todayUTC } from "@/lib/dates";
import { BASIS, overviewHref, rangeTotals, resolveOverviewRange, resolveOverviewScenario } from "@/lib/overview-range";

export const dynamic = "force-dynamic";

function eur(cents: number): string {
  if (cents === 0) return "–";
  return (cents / 100).toLocaleString("de-DE", { maximumFractionDigits: 0 }) + " €";
}

function SummaryRow({
  label,
  values,
  months,
  strong,
  tone,
  muted,
}: {
  label: string;
  values: number[];
  months: CashflowMonth[];
  strong?: boolean;
  tone?: "in" | "out";
  muted?: boolean;
}) {
  return (
    <tr className={strong ? "bg-slate-50" : ""}>
      <td className={`sticky left-0 z-10 px-3 py-1.5 text-sm ${strong ? "bg-slate-50 font-semibold text-slate-800" : muted ? "bg-white pl-6 italic text-slate-400" : "bg-white text-slate-600"}`}>
        {label}
      </td>
      {values.map((v, i) => (
        <td
          key={months[i].key}
          className={`whitespace-nowrap px-3 py-1.5 text-right text-sm tabular-nums ${strong ? "font-semibold" : ""} ${muted ? "italic opacity-70" : ""} ${v < 0 ? "text-red-600" : tone === "in" ? "text-emerald-700" : "text-slate-800"} ${months[i].isCurrent ? "bg-brand/10" : strong ? "bg-slate-50" : ""}`}
        >
          {v === 0 ? <span className="text-slate-300">–</span> : eur(v)}
        </td>
      ))}
      <td className={`px-3 py-1.5 ${strong ? "bg-slate-50" : "bg-white"}`} />
    </tr>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string; bm?: string; s?: string; y?: string }>;
}) {
  const sp = await searchParams;
  const today = todayUTC();
  // Zeitraum: rollierend (6 zurück / 6 voraus, ?offset=) oder Kalenderjahr (?y=).
  const range = resolveOverviewRange(sp, today);
  const offset = range.mode === "rolling" ? range.offset : 0;
  const year = range.mode === "year" ? range.year : null;
  const bm = Math.min(0, Math.max(-24, Number(sp.bm) || 0)); // Budget-Monat (0 = aktuell, negativ = zurück)
  // Szenario: ?s= hat Vorrang (?s=basis = Basis), sonst das gespeicherte aktive.
  // Mit Szenario zeigen Graph und Monatstabelle die Szenario-Werte; die Basis
  // läuft als gestrichelte Vergleichslinie mit. Kennzahlen bleiben Basis/Ist.
  const activeSetting = (await getSetting("scenario.activeId")) || undefined;
  const scenarioId = resolveOverviewScenario(sp.s, activeSetting);
  const [kpiList, baseMatrix, forecast, planning, budgetStatus, scenarios] = await Promise.all([
    getDashboardKpis(),
    getCashflowMatrix(range.monthsBack, range.monthsForward, range.monthOffset),
    getForecast(180),
    getPlanningSettings(),
    getBudgetStatus(bm),
    prisma.scenario.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const activeScenario = scenarioId ? (scenarios.find((x) => x.id === scenarioId) ?? null) : null;
  // Nur rechnen, wenn das Szenario (noch) existiert.
  const scenarioMatrix = activeScenario
    ? await getCashflowMatrix(range.monthsBack, range.monthsForward, range.monthOffset, activeScenario.id)
    : null;
  const matrix = scenarioMatrix ?? baseMatrix;
  const { months } = matrix;
  const totals = rangeTotals(months);
  const baseTotals = scenarioMatrix ? rangeTotals(baseMatrix.months) : null;

  // Eigene Kennzahlen, die für die Übersicht markiert sind.
  const customDefs = await getCustomKpiDefs({ showOnDashboard: true });
  const customResults = customDefs.length ? await computeCustomKpis(customDefs) : [];

  // Budget-Monats-Navigation (behält den Cashflow-Offset bei).
  const bmQs = (o: number) => {
    const p = new URLSearchParams();
    if (year) p.set("y", String(year));
    else if (offset > 0) p.set("offset", String(offset));
    if (sp.s) p.set("s", sp.s);
    if (o !== 0) p.set("bm", String(o));
    const s = p.toString();
    return s ? `/?${s}` : "/";
  };
  const rangeLabel = year ? `Jahr ${year}` : `${months[0]?.label} – ${months[months.length - 1]?.label}`;
  const thisYear = today.getUTCFullYear();
  // Szenario bleibt beim Blättern erhalten (nur wenn per URL gewählt).
  const sKeep = sp.s ?? null;
  const qs = (o: number) => overviewHref({ offset: o, s: sKeep });
  const yq = (y: number) => overviewHref({ y, s: sKeep });
  const scenarioOptions = [
    { value: BASIS, label: "Basis (ohne Szenario)", href: overviewHref({ y: year, offset, s: BASIS }) },
    ...scenarios.map((x) => ({ value: x.id, label: x.name, href: overviewHref({ y: year, offset, s: x.id }) })),
  ];


  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Übersicht</h1>
          <p className="text-sm text-slate-500">Liquidität, Ein- und Auszahlungen je Monat</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ScenarioSelect options={scenarioOptions} value={activeScenario?.id ?? BASIS} />
          <div className="flex items-center rounded-md border border-slate-200 text-sm" role="group" aria-label="Zeitraum">
            <Link
              href={qs(0)}
              className={`px-2 py-1 ${year ? "text-slate-600 hover:bg-slate-50" : "bg-brand/10 font-medium text-brand-fg"}`}
            >
              ±6 Monate
            </Link>
            <Link
              href={yq(year ?? thisYear)}
              className={`border-l border-slate-200 px-2 py-1 ${year ? "bg-brand/10 font-medium text-brand-fg" : "text-slate-600 hover:bg-slate-50"}`}
            >
              Kalenderjahr
            </Link>
          </div>
          {year ? (
            <div className="flex items-center gap-1">
              {year > thisYear - 3 ? (
                <Link href={yq(year - 1)} className="btn-secondary px-2 py-1 text-sm" title="Jahr zurück">◄</Link>
              ) : (
                <span className="btn-secondary cursor-not-allowed px-2 py-1 text-sm opacity-40">◄</span>
              )}
              <span className="min-w-[90px] text-center text-sm text-slate-600">{rangeLabel}</span>
              {year < thisYear + 2 ? (
                <Link href={yq(year + 1)} className="btn-secondary px-2 py-1 text-sm" title="Jahr vor">►</Link>
              ) : (
                <span className="btn-secondary cursor-not-allowed px-2 py-1 text-sm opacity-40">►</span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <Link href={qs(offset + 6)} className="btn-secondary px-2 py-1 text-sm" title="6 Monate früher">◄</Link>
              <span className="min-w-[150px] text-center text-sm text-slate-600">{rangeLabel}</span>
              {offset > 0 ? (
                <Link href={qs(Math.max(0, offset - 6))} className="btn-secondary px-2 py-1 text-sm" title="6 Monate später">►</Link>
              ) : (
                <span className="btn-secondary cursor-not-allowed px-2 py-1 text-sm opacity-40">►</span>
              )}
              {offset > 0 && <Link href={qs(0)} className="ml-1 text-xs text-brand hover:underline">heute</Link>}
            </div>
          )}
          <Link href="/scenarios" className="text-sm font-medium text-brand hover:underline">
            Szenarien →
          </Link>
        </div>
      </div>

      {activeScenario && (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-brand/30 bg-brand/5">
          <div className="text-sm text-slate-700">
            <span className="mr-2">🎚️</span>
            Graph und Monatstabelle zeigen das Szenario <strong>„{activeScenario.name}"</strong> (ab morgen; vergangene
            Monate bleiben Ist). Die <span className="font-medium text-violet-600">gestrichelte Linie</span> ist die Basis.
            Kennzahlen und Budget-Status bleiben Basiswerte.
          </div>
          {!sp.s && activeSetting === activeScenario.id ? (
            <form action={clearActiveScenario}>
              <button className="btn-secondary px-3 py-1 text-sm">Szenario entfernen</button>
            </form>
          ) : (
            <Link href={overviewHref({ y: year, offset, s: BASIS })} className="btn-secondary px-3 py-1 text-sm">
              Zur Basis
            </Link>
          )}
        </div>
      )}

      <KpiGrid kpis={kpiList} defaultIds={DEFAULT_KPI_IDS} />

      {customResults.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-700">Eigene Kennzahlen</h2>
            <Link href="/custom-kpis" className="text-xs text-brand hover:underline">verwalten →</Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {customResults.map((r) => (
              <CustomKpiCard key={r.id} result={r} detailHref={`/custom-kpis/${r.id}`} />
            ))}
          </div>
        </div>
      )}

      {/* Eine Liste statt einzelner Warnkästen: Liquidität, Forderungen, Budgets … */}
      <AttentionList />

      {totals && (
        <div className="card grid grid-cols-2 gap-4 sm:grid-cols-5">
          {[
            { label: year ? `Liquidität 1.1.${year}` : "Liquidität Anfang", value: totals.startLiquidity, base: baseTotals?.startLiquidity },
            { label: "Einzahlungen", value: totals.inflow, base: baseTotals?.inflow },
            { label: "Auszahlungen", value: -totals.outflow, base: baseTotals ? -baseTotals.outflow : undefined },
            { label: "Ergebnis", value: totals.net, base: baseTotals?.net },
            { label: year ? `Liquidität 31.12.${year}` : "Liquidität Ende", value: totals.endLiquidity, base: baseTotals?.endLiquidity },
          ].map((t) => (
            <div key={t.label}>
              <div className="text-xs text-slate-500">{t.label}</div>
              <div className={`text-lg font-semibold tabular-nums ${t.value < 0 ? "text-red-600" : "text-slate-900"}`}>
                {formatCents(t.value)}
              </div>
              {t.base !== undefined && (
                <div className="text-xs text-slate-400 tabular-nums">Basis {formatCents(t.base)}</div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <CashflowChart
          points={months.map((m) => ({
            label: m.label,
            inflow: m.inflow,
            outflow: m.outflow,
            inflowRealized: m.inflowRealized,
            inflowPlanned: m.inflowPlanned,
            outflowRealized: m.outflowRealized,
            outflowPlanned: m.outflowPlanned,
            endLiquidity: m.endLiquidity,
            isFuture: m.isFuture,
            isCurrent: m.isCurrent,
          }))}
          thresholdCents={planning.minLiquidityCents}
          scenarioLiquidity={scenarioMatrix ? baseMatrix.months.map((m) => m.endLiquidity) : undefined}
          scenarioName={scenarioMatrix ? "Basis" : undefined}
        />
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-500">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Einzahlung realisiert</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-300" /> Einzahlung geplant</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-500" /> Auszahlung realisiert</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-red-300" /> Auszahlung geplant</span>
          <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 bg-[#007FFF]" /> Liquidität</span>
          {activeScenario && (
            <span className="flex items-center gap-1"><span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-violet-500" /> Liquidität (Basis)</span>
          )}
        </div>
      </div>

      <BudgetStatusCard
        status={budgetStatus}
        prevHref={bmQs(bm - 1)}
        nextHref={bmQs(Math.min(0, bm + 1))}
        canNext={bm < 0}
      />

      <div className="card overflow-x-auto p-0">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-slate-200">
              <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                Kategorie
              </th>
              {months.map((m) => (
                <th
                  key={m.key}
                  className={`whitespace-nowrap px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide ${m.isCurrent ? "bg-brand/10 text-brand-fg" : "text-slate-500"}`}
                >
                  <Link href={`/drilldown?metric=range&from=${m.startISO}&to=${m.endISO}`} className="hover:text-brand hover:underline" title="Bewegungen anzeigen">
                    {m.label}
                  </Link>
                  {m.isFuture && !m.isCurrent && (
                    <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-normal normal-case text-slate-400">Plan</span>
                  )}
                </th>
              ))}
              <th
                className="whitespace-nowrap px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-slate-500"
                title="Anteil des Jahresbudgets, im laufenden Kalenderjahr erreicht/verbraucht"
              >
                % Jahr
              </th>
            </tr>
          </thead>
          <tbody>
            <SummaryRow label="Liquidität Start" values={months.map((m) => m.startLiquidity)} months={months} />
            <SummaryRow label="Einzahlungen" values={months.map((m) => m.inflow)} months={months} tone="in" />
            <SummaryRow label="Auszahlungen" values={months.map((m) => -m.outflow)} months={months} />
            <SummaryRow label="Nettoveränderung" values={months.map((m) => m.net)} months={months} />
            <SummaryRow label="Liquidität Ende" values={months.map((m) => m.endLiquidity)} months={months} strong />
          </tbody>
          <PivotSections months={months} incomeRows={matrix.incomeRows} expenseRows={matrix.expenseRows} categories={matrix.categories} />
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="font-medium text-slate-600">Farben (Ist gegen Budget):</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-4 rounded-sm border border-slate-200" style={{ backgroundColor: AMPEL.gut }} /> im Rahmen</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-4 rounded-sm border border-slate-200" style={{ backgroundColor: AMPEL.knapp }} /> bis 10 % drüber (Einnahmen: knapp unter Ziel)</span>
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-4 rounded-sm border border-slate-200" style={{ backgroundColor: AMPEL.schlecht }} /> deutlich drüber (Einnahmen: deutlich unter Ziel)</span>
        <span>· weiß = kein Budget oder Planmonat</span>
      </div>
      <p className="text-xs text-slate-400">
        Vergangene Monate zeigen gebuchte Umsätze, der laufende Monat Ist plus geplanten Rest, künftige Monate
        Planposten, offene Posten und Restbudgets. Maus über eine Zelle zeigt Ist und Soll im Detail.
      </p>
    </div>
  );
}
