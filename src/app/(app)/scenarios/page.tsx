import { prisma } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { CategoryOptions } from "@/components/category-select";
import {
  deactivateScenarioBudget,
  deactivateScenarioPlannedItem,
  deleteScenario,
  deleteScenarioAdjustment,
  setScenarioAdjustment,
  toggleActiveScenario,
} from "@/app/actions/scenarios";
import { ScenarioForm } from "./scenario-form";
import { ScenarioItemForm } from "./scenario-item-form";
import { ScenarioBudgetForm } from "./scenario-budget-form";
import { NewItemPanel } from "@/components/new-item-panel";
import { formatCents } from "@/lib/money";

const RHYTHMUS: Record<string, string> = { ONCE: "einmalig", WEEKLY: "wöchentlich", MONTHLY: "monatlich", QUARTERLY: "quartalsweise", YEARLY: "jährlich" };
const PERIODE: Record<string, string> = { WEEKLY: "Woche", MONTHLY: "Monat", QUARTERLY: "Quartal", YEARLY: "Jahr" };
const datum = (d: Date | null) => (d ? d.toLocaleDateString("de-DE", { timeZone: "UTC" }) : "offen");

export const dynamic = "force-dynamic";

function pct(factor: number): string {
  const diff = Math.round((factor - 1) * 100);
  if (diff === 0) return "±0 %";
  return `${diff > 0 ? "+" : ""}${diff} %`;
}

export default async function ScenariosPage() {
  const today = new Date();
  const [scenarios, categories, activeId, basePlanned, baseBudgets] = await Promise.all([
    prisma.scenario.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        categoryAdjustments: { include: { category: true } },
        plannedItems: {
          where: { active: true },
          include: { replaces: { select: { name: true, amount: true } } },
          orderBy: { startDate: "asc" },
        },
        budgets: {
          where: { active: true },
          include: { replaces: { select: { title: true, amount: true, period: true } } },
          orderBy: { startDate: "asc" },
        },
      },
    }),
    prisma.category.findMany({ where: { deletedAt: null }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    getSetting("scenario.activeId"),
    prisma.plannedItem.findMany({
      where: { active: true, OR: [{ endDate: null }, { endDate: { gte: today } }] },
      select: { id: true, name: true, amount: true },
      orderBy: { name: "asc" },
    }),
    prisma.budget.findMany({
      where: { deletedAt: null, active: true, OR: [{ endDate: null }, { endDate: { gte: today } }] },
      select: { id: true, title: true, amount: true, period: true },
      orderBy: { title: "asc" },
    }),
  ]);
  const plannedOptions = basePlanned.map((p) => ({ id: p.id, label: `${p.name} (${formatCents(p.amount)})` }));
  const budgetOptions = baseBudgets.map((b) => ({ id: b.id, label: `${b.title} (${formatCents(b.amount)}/${PERIODE[b.period] ?? b.period})` }));
  const categoryOptions = categories.filter((c) => !c.isGroup).map((c) => ({ id: c.id, label: c.name }));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">Szenarien</h1>
      <p className="-mt-4 text-sm text-slate-500">
        Globale Faktoren auf Ein-/Auszahlungen und Zahlungsverzug – zusätzlich pro Kategorie fein
        justierbar. Dazu Szenario-Planposten: zusätzliche Zahlungen (z. B. neue Finanzierung) oder
        geänderte Beträge bestehender Planposten ab einem Datum, sowie Szenario-Budgets: ein Budget
        ab einem Monat mit anderem Betrag (z. B. weniger Benzin nach einem Fahrzeugverkauf). „Auf Übersicht anwenden" merkt sich das Szenario dauerhaft und zeigt es im
        Liquiditätsgraphen der Übersicht als Vergleichslinie neben der Basis-Kurve – jederzeit
        wieder abschaltbar.
      </p>

      <NewItemPanel title="Neues Szenario">
        <ScenarioForm />
      </NewItemPanel>

      {scenarios.length === 0 ? (
        <div className="card text-sm text-slate-400">Noch keine Szenarien.</div>
      ) : (
        scenarios.map((s) => {
          const isActive = activeId === s.id;
          return (
          <div key={s.id} className={`card space-y-4 ${isActive ? "ring-2 ring-brand/40" : ""}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800">
                  {s.name}
                  {isActive && <span className="badge bg-brand/10 text-brand">aktiv auf Übersicht</span>}
                </h3>
                <p className="text-xs text-slate-500">
                  Zuflüsse {pct(s.inflowFactor)} · Abflüsse {pct(s.outflowFactor)} · Verzug{" "}
                  {s.inflowShiftDays} Tage{s.plannedItems.length > 0 ? ` · ${s.plannedItems.length} Szenario-Planposten` : ""}
                  {s.budgets.length > 0 ? ` · ${s.budgets.length} Szenario-Budgets` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <form action={toggleActiveScenario} data-toast={isActive ? "Szenario entfernt" : "Szenario angewendet"}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className={`text-xs font-medium ${isActive ? "text-slate-500 hover:text-red-600" : "text-brand hover:underline"}`}>
                    {isActive ? "von Übersicht entfernen" : "auf Übersicht anwenden →"}
                  </button>
                </form>
                <form action={deleteScenario}>
                  <input type="hidden" name="id" value={s.id} />
                  <button className="text-xs text-slate-400 hover:text-red-600">Szenario löschen</button>
                </form>
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Szenario-Planposten</div>
              {s.plannedItems.length > 0 && (
                <ul className="divide-y divide-slate-100 text-sm">
                  {s.plannedItems.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="text-slate-700">
                        {i.replaces ? (
                          <>
                            <span className="badge mr-2 bg-amber-100 text-amber-700">ersetzt</span>
                            {i.replaces.name}: {formatCents(i.replaces.amount)} → <strong>{formatCents(i.amount)}</strong>
                          </>
                        ) : (
                          <>
                            <span className="badge mr-2 bg-brand/10 text-brand-fg">zusätzlich</span>
                            {i.name}: <strong>{formatCents(i.amount)}</strong> {RHYTHMUS[i.recurrence] ?? i.recurrence}
                          </>
                        )}
                      </span>
                      <span className="flex items-center gap-3 text-xs text-slate-500">
                        ab {datum(i.startDate)} · bis {i.endDate ? datum(i.endDate) : i.replaces ? "Ende Basis-Posten" : "offen"}
                        <form action={deactivateScenarioPlannedItem}>
                          <input type="hidden" name="id" value={i.id} />
                          <button className="text-slate-400 hover:text-red-600" title="entfernen">×</button>
                        </form>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2">
                <ScenarioItemForm scenarioId={s.id} plannedItems={plannedOptions} categories={categoryOptions} />
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Szenario-Budgets</div>
              {s.budgets.length > 0 && (
                <ul className="divide-y divide-slate-100 text-sm">
                  {s.budgets.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="text-slate-700">
                        {b.replaces ? (
                          <>
                            <span className="badge mr-2 bg-amber-100 text-amber-700">ändert</span>
                            {b.replaces.title}: {formatCents(b.replaces.amount)} → <strong>{formatCents(b.amount)}</strong>
                            {" "}je {PERIODE[b.period] ?? b.period}
                          </>
                        ) : (
                          <>
                            <span className="badge mr-2 bg-brand/10 text-brand-fg">zusätzlich</span>
                            {b.name}: <strong>{formatCents(b.amount)}</strong> je {PERIODE[b.period] ?? b.period}
                          </>
                        )}
                      </span>
                      <span className="flex items-center gap-3 text-xs text-slate-500">
                        ab {datum(b.startDate)} · bis {b.endDate ? datum(b.endDate) : b.replaces ? "Ende Basis-Budget" : "offen"}
                        <form action={deactivateScenarioBudget}>
                          <input type="hidden" name="id" value={b.id} />
                          <button className="text-slate-400 hover:text-red-600" title="entfernen">×</button>
                        </form>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2">
                <ScenarioBudgetForm scenarioId={s.id} budgets={budgetOptions} />
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Kategoriespezifische Faktoren
              </div>
              {s.categoryAdjustments.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-2">
                  {s.categoryAdjustments.map((a) => (
                    <span
                      key={a.id}
                      className="flex items-center gap-2 rounded-full border border-slate-200 py-1 pl-3 pr-1 text-sm"
                    >
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: a.category.color }}
                      />
                      {a.category.name}: <strong>{pct(a.factor)}</strong>
                      <form action={deleteScenarioAdjustment}>
                        <input type="hidden" name="id" value={a.id} />
                        <button className="rounded-full px-1 text-slate-400 hover:text-red-600" title="entfernen">
                          ×
                        </button>
                      </form>
                    </span>
                  ))}
                </div>
              )}
              {categories.length === 0 ? (
                <p className="text-xs text-slate-400">Zuerst Kategorien anlegen.</p>
              ) : (
                <form action={setScenarioAdjustment} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="scenarioId" value={s.id} />
                  <div className="min-w-[180px]">
                    <label className="label">Kategorie</label>
                    <select name="categoryId" className="input" required defaultValue="">
                      <option value="" disabled>
                        wählen…
                      </option>
                      <CategoryOptions categories={categories} />
                    </select>
                  </div>
                  <div className="w-28">
                    <label className="label">Faktor</label>
                    <input name="factor" className="input" placeholder="0,8" inputMode="decimal" defaultValue="1,0" />
                  </div>
                  <button className="btn-secondary" type="submit">
                    Setzen
                  </button>
                  <span className="text-xs text-slate-400">1,0 = unverändert · 0,8 = −20 % · 1,2 = +20 %</span>
                </form>
              )}
            </div>
          </div>
          );
        })
      )}
    </div>
  );
}
