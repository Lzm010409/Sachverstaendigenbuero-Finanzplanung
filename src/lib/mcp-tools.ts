// Werkzeuge des MCP-Servers (/api/mcp) – Lese- UND Schreibzugriff (ADR-0007).
//
// Grundsätze:
// - Beträge in den Ein-/Ausgaben der Werkzeuge in EUR (Dezimalzahl); intern Cent.
// - Ausgaben positiv angeben; das Vorzeichen ergibt sich aus der Art
//   (Einnahme/Ausgabe). Ausnahme: Umsätze/Planposten werden vorzeichenbehaftet
//   gelesen (+ Zufluss, − Abfluss).
// - Löschen ist immer weich: Budgets/Kategorien → Papierkorb (30 Tage),
//   Planposten/Regeln → deaktivieren. Endgültiges Löschen gibt es per MCP nicht.
// - IBANs werden maskiert; Integrations-Zugangsdaten (Setting-Tabelle) sind
//   weder lesbar noch schreibbar – nur die Planungs-Einstellungen.
// - Jede Schreibaktion wird strukturiert geloggt (Werkzeug + ID, keine Inhalte).

import { z } from "zod";
import { prisma } from "./db";
import { log } from "./logger";
import { setSetting } from "./settings";
import { getPlanningSettings } from "./planning";
import { getBudgetStatus, getCashflowMatrix, getCategoryBreakdown } from "./analytics";
import { getPlanVsActual } from "./queries";
import { isValidTree } from "./rule-expr";
import { startOfDayUTC } from "./dates";
import { summarizeScenarioRange } from "./scenario-range";
import {
  agentBudgets, agentForecast, agentKpis, agentOpenItemsAging, agentSummary, agentTax,
} from "./agent";

// ---------------------------------------------------------------------------
// Hilfen

export const eurToCents = (eur: number) => Math.round(eur * 100);
const e = (c: number) => Math.round(c) / 100;
const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : null);

/** IBAN maskieren: nur Länderkennung und letzte 4 Stellen bleiben sichtbar. */
export function maskIban(iban: string | null | undefined): string | null {
  if (!iban) return null;
  const clean = iban.replace(/\s+/g, "");
  if (clean.length <= 6) return "****";
  return `${clean.slice(0, 2)}** **** ${clean.slice(-4)}`;
}

/** Alle IBANs in einem Freitext maskieren (z. B. Verwendungszweck von Daueraufträgen). */
export function maskIbansInText(text: string): string {
  return text.replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, (m) => maskIban(m) ?? m);
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
const toDate = (s: string) => startOfDayUTC(new Date(`${s}T00:00:00.000Z`));
const id = z.string().min(1);
const kind = z.enum(["INCOME", "EXPENSE"]);
const period = z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]);
const recurrence = z.enum(["ONCE", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]);
const eur = z.number().finite();
const posEur = z.number().finite().min(0);

/** Hinweis an den Aufrufer, wenn ein Objekt nicht existiert. */
class ToolError extends Error {}

async function assertBookableCategory(categoryId: string | null | undefined): Promise<void> {
  if (!categoryId) return;
  const c = await prisma.category.findUnique({ where: { id: categoryId }, select: { isGroup: true, deletedAt: true } });
  if (!c) throw new ToolError(`Kategorie ${categoryId} nicht gefunden.`);
  if (c.deletedAt) throw new ToolError("Kategorie liegt im Papierkorb.");
  if (c.isGroup) throw new ToolError("Überkategorien sind nicht bebuchbar – bitte eine Unterkategorie wählen.");
}

async function assertParentGroup(parentId: string | null | undefined, k: "INCOME" | "EXPENSE"): Promise<void> {
  if (!parentId) return;
  const p = await prisma.category.findUnique({ where: { id: parentId }, select: { isGroup: true, kind: true, deletedAt: true } });
  if (!p) throw new ToolError("Überkategorie nicht gefunden.");
  if (p.deletedAt) throw new ToolError("Überkategorie liegt im Papierkorb.");
  if (!p.isGroup) throw new ToolError("Zielobjekt ist keine Überkategorie.");
  if (p.kind !== k) throw new ToolError("Überkategorie und Kategorie müssen beide Einnahme oder beide Ausgabe sein.");
}

// ---------------------------------------------------------------------------
// Registry

export interface McpTool {
  name: string;
  description: string;
  /** JSON-Schema der Eingabe (für tools/list). */
  inputSchema: Record<string, unknown>;
  /** Zod-Schema zur Validierung der Eingabe. */
  args: z.ZodTypeAny;
  write: boolean;
  run: (args: never) => Promise<unknown>;
}

type JsonProp = { type: string; description?: string; enum?: string[]; items?: JsonProp; minimum?: number; maximum?: number };
const schema = (properties: Record<string, JsonProp>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const S = {
  id: (description: string): JsonProp => ({ type: "string", description }),
  date: (description: string): JsonProp => ({ type: "string", description: `${description} (JJJJ-MM-TT)` }),
  eur: (description: string): JsonProp => ({ type: "number", description: `${description} in EUR` }),
  str: (description: string): JsonProp => ({ type: "string", description }),
  bool: (description: string): JsonProp => ({ type: "boolean", description }),
  int: (description: string, minimum?: number, maximum?: number): JsonProp => ({ type: "integer", description, minimum, maximum }),
  num: (description: string): JsonProp => ({ type: "number", description }),
  enum: (description: string, values: string[]): JsonProp => ({ type: "string", description, enum: values }),
};
const EMPTY = schema({});
const none = z.object({}).strict();

function tool<A extends z.ZodTypeAny>(def: {
  name: string; description: string; inputSchema?: Record<string, unknown>; args?: A; write?: boolean;
  run: (args: z.infer<A>) => Promise<unknown>;
}): McpTool {
  return {
    name: def.name,
    description: def.description,
    inputSchema: def.inputSchema ?? EMPTY,
    args: def.args ?? none,
    write: def.write ?? false,
    run: def.run as McpTool["run"],
  };
}

// ---------------------------------------------------------------------------
// Lesen: Kennzahlen (bestehend, aggregiert)

const READ_AGGREGATES: McpTool[] = [
  tool({ name: "get_liquidity_kpis", description: "Liquiditäts-Kennzahlen: verfügbare Liquidität, Ø Einnahmen/Ausgaben pro Monat (3 Monate), Netto, Reichweite, offene Forderungen/Verbindlichkeiten, Nettoumlaufvermögen. EUR.", run: agentKpis }),
  tool({ name: "get_forecast", description: "13-Wochen-Liquiditätsvorschau je Kalenderwoche, Tiefpunkt, Unterschreitung der Mindestliquidität, Prognose Tag 180. Enthält Planposten, offene Posten (überfällige Forderungen bis 90 Tage je nach Alter verteilt) und Restbudgets. EUR.", run: agentForecast }),
  tool({ name: "get_open_items_aging", description: "Altersstruktur offener Forderungen, Ø Zahlungsdauer (DSO), Klumpenrisiko. EUR.", run: agentOpenItemsAging }),
  tool({ name: "get_tax_preview", description: "Umsatzsteuer-Vorschau je Voranmeldungszeitraum (USt, Vorsteuer, Zahllast, Fälligkeit). EUR.", run: agentTax }),
  tool({ name: "get_budgets", description: "Budget-Status eines Monats je Kategorie: Ist, Budget, Hochrechnung (Fixkosten = Ist, variabel = Ist + Planrate), Status. EUR.", run: agentBudgets }),
  tool({ name: "get_summary", description: "Alle Kennzahlen (KPIs, Vorschau, Forderungen, Steuer, Budgets) in einem Aufruf. EUR.", run: agentSummary }),
];

// ---------------------------------------------------------------------------
// Lesen: Daten

const listTransactionsArgs = z.object({
  from: isoDate.optional(), to: isoDate.optional(), categoryId: id.optional(), accountId: id.optional(),
  search: z.string().max(100).optional(), uncategorizedOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(),
}).strict();

const READ_DATA: McpTool[] = [
  tool({
    name: "list_accounts",
    description: "Konten mit aktuellem Saldo (EUR), Typ, maskierter IBAN und ob sie in Berechnungen zählen.",
    run: async () => {
      const { getAccountsWithBalance } = await import("./queries");
      const accounts = await getAccountsWithBalance();
      return accounts.map((a) => ({
        id: a.id, name: a.name, typ: a.type, iban: maskIban(a.iban), saldo: e(a.currentBalance),
        anfangssaldo: e(a.openingBalance), stichtag: d(a.openingDate), inBerechnung: !a.excludedFromCalc, buchungen: a.txCount,
      }));
    },
  }),
  tool({
    name: "list_categories",
    description: "Alle Kategorien inkl. Überkategorien (isGroup), Art, Geldtransfer-Kennzeichen, Anzahl Regeln. Papierkorb nur mit includeDeleted.",
    inputSchema: schema({ includeDeleted: S.bool("auch Kategorien im Papierkorb") }),
    args: z.object({ includeDeleted: z.boolean().optional() }).strict(),
    run: async ({ includeDeleted }) => {
      const cats = await prisma.category.findMany({
        where: includeDeleted ? {} : { deletedAt: null },
        include: { _count: { select: { rules: true, transactions: true } } },
        orderBy: [{ kind: "asc" }, { name: "asc" }],
      });
      return cats.map((c) => ({
        id: c.id, name: c.name, art: c.kind, ueberkategorie: c.isGroup, parentId: c.parentId, farbe: c.color,
        geldtransfer: c.isTransfer, nichtGewinnwirksam: c.notInProfit, regeln: c._count.rules, umsaetze: c._count.transactions, imPapierkorb: !!c.deletedAt,
      }));
    },
  }),
  tool({
    name: "list_transactions",
    description: "Einzelbuchungen (Umsätze) mit Datum, Betrag (EUR, + Zufluss / − Abfluss), Gegenpartei, Verwendungszweck, Kategorie, Konto. Filter: Zeitraum, Kategorie, Konto, Suchtext, nur unkategorisiert. Standard 100, max. 500 je Aufruf (offset für weitere).",
    inputSchema: schema({
      from: S.date("ab Buchungsdatum"), to: S.date("bis Buchungsdatum (inklusive)"), categoryId: S.id("Kategorie-ID"),
      accountId: S.id("Konto-ID"), search: S.str("Suchtext in Gegenpartei/Verwendungszweck"),
      uncategorizedOnly: S.bool("nur Umsätze ohne Kategorie"), limit: S.int("Anzahl (1–500)", 1, 500), offset: S.int("Versatz", 0),
    }),
    args: listTransactionsArgs,
    run: async (a) => {
      const where = {
        ...(a.from || a.to ? { bookingDate: { ...(a.from ? { gte: toDate(a.from) } : {}), ...(a.to ? { lt: new Date(toDate(a.to).getTime() + 86_400_000) } : {}) } } : {}),
        ...(a.categoryId ? { categoryId: a.categoryId } : {}),
        ...(a.uncategorizedOnly ? { categoryId: null } : {}),
        ...(a.accountId ? { accountId: a.accountId } : {}),
        ...(a.search ? { OR: [{ counterparty: { contains: a.search, mode: "insensitive" as const } }, { purpose: { contains: a.search, mode: "insensitive" as const } }] } : {}),
      };
      const [total, rows] = await Promise.all([
        prisma.transaction.count({ where }),
        prisma.transaction.findMany({
          where, orderBy: { bookingDate: "desc" }, take: a.limit ?? 100, skip: a.offset ?? 0,
          include: { category: { select: { name: true } }, account: { select: { name: true } } },
        }),
      ]);
      return {
        gesamt: total,
        umsaetze: rows.map((t) => ({
          id: t.id, datum: d(t.bookingDate), betrag: e(t.amount),
          gegenpartei: maskIbansInText(t.counterparty), verwendungszweck: maskIbansInText(t.purpose),
          kategorieId: t.categoryId, kategorie: t.category?.name ?? null, konto: t.account.name,
        })),
      };
    },
  }),
  tool({
    name: "list_budgets",
    description: "Budgets (Soll je Kategorie) mit Betrag je Rhythmus (EUR, positiv), Rhythmus, Gültigkeit, Kategorie, aktiv. Budgets fließen automatisch als Restbudget in die Prognose.",
    inputSchema: schema({ includeDeleted: S.bool("auch Budgets im Papierkorb") }),
    args: z.object({ includeDeleted: z.boolean().optional() }).strict(),
    run: async ({ includeDeleted }) => {
      const rows = await prisma.budget.findMany({
        where: includeDeleted ? {} : { deletedAt: null },
        include: { category: { select: { name: true } } },
        orderBy: [{ kind: "asc" }, { title: "asc" }],
      });
      return rows.map((b) => ({
        id: b.id, titel: b.title, art: b.kind, betrag: e(b.amount), rhythmus: b.period, gueltigAb: d(b.startDate), gueltigBis: d(b.endDate),
        kategorieId: b.categoryId, kategorie: b.category?.name ?? null, aktiv: b.active, notiz: b.note, imPapierkorb: !!b.deletedAt,
      }));
    },
  }),
  tool({
    name: "list_planned_items",
    description: "Planposten (konkrete einmalige oder wiederkehrende Zahlungen) mit Betrag (EUR, + Zufluss / − Abfluss), Rhythmus, Intervall, Zeitraum, Kategorie, aktiv.",
    inputSchema: schema({ includeInactive: S.bool("auch deaktivierte") }),
    args: z.object({ includeInactive: z.boolean().optional() }).strict(),
    run: async ({ includeInactive }) => {
      const rows = await prisma.plannedItem.findMany({
        where: includeInactive ? {} : { active: true },
        include: { category: { select: { name: true } } },
        orderBy: { startDate: "asc" },
      });
      return rows.map((p) => ({
        id: p.id, name: p.name, betrag: e(p.amount), rhythmus: p.recurrence, intervall: p.interval, ab: d(p.startDate), bis: d(p.endDate),
        kategorieId: p.categoryId, kategorie: p.category?.name ?? null, aktiv: p.active, notiz: p.note,
      }));
    },
  }),
  tool({
    name: "list_open_items",
    description: "Offene Posten (Forderungen/Verbindlichkeiten) mit Gegenpartei, Referenz, Betrag, bezahltem Anteil, Fälligkeit, Tage überfällig, Mahnstufe. Standard: nur offene.",
    inputSchema: schema({
      kind: S.enum("Art", ["RECEIVABLE", "PAYABLE"]), status: S.enum("Status", ["open", "paid", "all"]),
      overdueOnly: S.bool("nur überfällige"), limit: S.int("Anzahl (1–500)", 1, 500),
    }),
    args: z.object({
      kind: z.enum(["RECEIVABLE", "PAYABLE"]).optional(), status: z.enum(["open", "paid", "all"]).optional(),
      overdueOnly: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional(),
    }).strict(),
    run: async (a) => {
      const today = startOfDayUTC(new Date());
      const status = a.status ?? "open";
      const rows = await prisma.openItem.findMany({
        where: {
          ...(a.kind ? { kind: a.kind } : {}),
          ...(status === "open" ? { paid: false } : status === "paid" ? { paid: true } : {}),
          ...(a.overdueOnly ? { paid: false, dueDate: { lt: today } } : {}),
        },
        orderBy: { dueDate: "asc" }, take: a.limit ?? 200,
      });
      return rows.map((o) => ({
        id: o.id, art: o.kind, gegenpartei: maskIbansInText(o.counterparty), referenz: o.reference, betrag: e(o.amount), bezahlt: e(o.paidAmount),
        offen: e(Math.max(0, o.amount - o.paidAmount)), faellig: d(o.dueDate), rechnungsdatum: d(o.issueDate), erledigt: o.paid,
        tageUeberfaellig: !o.paid && o.dueDate < today ? Math.round((today.getTime() - o.dueDate.getTime()) / 86_400_000) : 0,
        mahnstufe: o.reminderLevel, quelle: o.source, kategorieId: o.categoryId, notiz: o.note ? maskIbansInText(o.note) : null,
      }));
    },
  }),
  tool({
    name: "list_rules",
    description: "Auto-Kategorisierungs-Regeln mit Zielkategorie, Priorität (kleiner = zuerst), aktiv und Bedingungsbaum (JSON).",
    run: async () => {
      const rows = await prisma.rule.findMany({ include: { category: { select: { name: true } } }, orderBy: { priority: "asc" } });
      return rows.map((r) => ({ id: r.id, kategorieId: r.categoryId, kategorie: r.category.name, prioritaet: r.priority, aktiv: r.active, bedingungen: r.conditions }));
    },
  }),
  tool({
    name: "list_scenarios",
    description: "Szenarien mit globalen Faktoren (Zu-/Abflüsse), Zahlungsverzug in Tagen, kategoriespezifischen Faktoren, Szenario-Planposten und Szenario-Budgets (jeweils zusätzlich oder ersetzend).",
    run: async () => {
      const rows = await prisma.scenario.findMany({
        include: {
          categoryAdjustments: { include: { category: { select: { name: true } } } },
          plannedItems: { include: { replaces: { select: { name: true } } }, orderBy: { startDate: "asc" } },
          budgets: { include: { replaces: { select: { title: true, amount: true } } }, orderBy: { startDate: "asc" } },
        },
        orderBy: { name: "asc" },
      });
      return rows.map((s) => ({
        id: s.id, name: s.name, zuflussFaktor: s.inflowFactor, abflussFaktor: s.outflowFactor, zahlungsverzugTage: s.inflowShiftDays,
        kategorieFaktoren: s.categoryAdjustments.map((a) => ({ kategorieId: a.categoryId, kategorie: a.category.name, faktor: a.factor })),
        planposten: s.plannedItems.map((i) => ({
          id: i.id, name: i.name, betrag: e(i.amount), rhythmus: i.recurrence, intervall: i.interval, ab: d(i.startDate), bis: d(i.endDate),
          kategorieId: i.categoryId, ersetztPlanpostenId: i.replacesId, ersetzt: i.replaces?.name ?? null, aktiv: i.active,
        })),
        budgets: s.budgets.map((b) => ({
          id: b.id, name: b.name, art: b.kind, betrag: e(b.amount), rhythmus: b.period, ab: d(b.startDate), bis: d(b.endDate),
          kategorieId: b.categoryId, ersetztBudgetId: b.replacesId, ersetzt: b.replaces?.title ?? null,
          basisBetrag: b.replaces ? e(b.replaces.amount) : null, aktiv: b.active,
        })),
      }));
    },
  }),
  tool({
    name: "get_cashflow_matrix",
    description: "Monatsmatrix wie auf der Übersicht: je Monat Liquidität Start/Ende, Ein-/Auszahlungen (realisiert/geplant) und Werte je Kategorie. Vergangene Monate = Ist, laufender = Ist + Plan-Rest, künftige = Plan. EUR.",
    inputSchema: schema({ monthsBack: S.int("Monate zurück (0–24)", 0, 24), monthsForward: S.int("Monate voraus (0–24)", 0, 24), scenarioId: S.id("optional: Szenario anwenden") }),
    args: z.object({ monthsBack: z.number().int().min(0).max(24).optional(), monthsForward: z.number().int().min(0).max(24).optional(), scenarioId: id.optional() }).strict(),
    run: async (a) => {
      const m = await getCashflowMatrix(a.monthsBack ?? 6, a.monthsForward ?? 6, 0, a.scenarioId);
      const row = (r: (typeof m.incomeRows)[number]) => ({ kategorieId: r.categoryId, kategorie: r.name, werte: r.values.map(e), jahresbudget: e(r.annualBudget), istJahr: e(r.yearActual) });
      return {
        monate: m.months.map((x) => ({
          monat: x.label, von: x.startISO, bis: x.endISO, laufend: x.isCurrent, zukunft: x.isFuture,
          liquiditaetStart: e(x.startLiquidity), einzahlungen: e(x.inflow), einzahlungenGeplant: e(x.inflowPlanned),
          auszahlungen: e(x.outflow), auszahlungenGeplant: e(x.outflowPlanned), netto: e(x.net), liquiditaetEnde: e(x.endLiquidity),
        })),
        einnahmen: m.incomeRows.map(row),
        ausgaben: m.expenseRows.map(row),
      };
    },
  }),
  tool({
    name: "get_plan_vs_actual",
    description: "Plan/Ist je Kategorie für einen Monat (0 = laufend, −1 = Vormonat …). Plan = Budget mit Vorrang, sonst Planposten. EUR, vorzeichenbehaftet.",
    inputSchema: schema({ monthOffset: S.int("0 = laufender Monat, negativ = zurück", -24, 0) }),
    args: z.object({ monthOffset: z.number().int().min(-24).max(0).optional() }).strict(),
    run: async (a) => {
      const r = await getPlanVsActual(a.monthOffset ?? 0);
      return {
        monatsbeginn: d(r.monthStart),
        zeilen: r.rows.map((x) => ({ kategorieId: x.categoryId, kategorie: x.categoryName, art: x.kind, plan: e(x.planned), ist: e(x.actual), abweichung: e(x.actual - x.planned) })),
      };
    },
  }),
  tool({
    name: "get_category_breakdown",
    description: "Auswertung je Kategorie und Zeitraum (Woche/Monat/Jahr) im laufenden Jahr inkl. Jahresbudget und Ist Jahr. EUR.",
    inputSchema: schema({ granularity: S.enum("Zeitraster", ["week", "month", "year"]) }),
    args: z.object({ granularity: z.enum(["week", "month", "year"]).optional() }).strict(),
    run: async (a) => {
      const b = await getCategoryBreakdown(a.granularity ?? "month");
      const row = (r: (typeof b.incomeRows)[number]) => ({ kategorieId: r.categoryId, kategorie: r.name, werte: r.values.map(e), jahresbudget: e(r.annualBudget), istJahr: e(r.yearActual) });
      return { zeitraeume: b.periods.map((p) => p.label), einnahmen: b.incomeRows.map(row), ausgaben: b.expenseRows.map(row) };
    },
  }),
  tool({
    name: "get_budget_status",
    description: "Budget-Status eines Monats (0 = laufend, −1 = Vormonat …) je Kategorie: Ist, Budget, Hochrechnung, Status. EUR.",
    inputSchema: schema({ monthOffset: S.int("0 = laufender Monat, negativ = zurück", -24, 0) }),
    args: z.object({ monthOffset: z.number().int().min(-24).max(0).optional() }).strict(),
    run: async (a) => {
      const s = await getBudgetStatus(a.monthOffset ?? 0);
      return {
        monat: s.monthLabel, tag: s.daysElapsed, tageImMonat: s.daysInMonth,
        zeilen: s.rows.map((r) => ({ kategorieId: r.categoryId, kategorie: r.name, art: r.kind, budget: e(r.monthlyBudget), ist: e(r.actual), hochrechnung: e(r.projected), status: r.status })),
      };
    },
  }),
  tool({
    name: "get_scenario_comparison",
    description: "Vergleicht Basis und Szenarien für einen Zeitraum, der heute oder später endet (vergangene Tage = Ist, künftige = Plan): Ein-/Auszahlungen und Ergebnis im Zeitraum, Liquidität zu Beginn/Ende, Tiefpunkt (Datum, Stand) und Tage unter der Mindestliquidität. Ohne scenarioIds alle Szenarien. EUR.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["from", "to"],
      properties: {
        from: S.date("Beginn (höchstens 2 Jahre zurück)"), to: S.date("Ende (inklusive, frühestens morgen, max. 3 Jahre voraus)"),
        scenarioIds: { type: "array", items: { type: "string" }, description: "optional: nur diese Szenarien" },
      },
    },
    args: z.object({ from: isoDate, to: isoDate, scenarioIds: z.array(id).max(20).optional() }).strict(),
    run: async (a) => {
      const { getForecast, getTotalBalanceCents, getTransferCategoryIds, INCLUDED_ACCOUNT } = await import("./queries");
      const today = startOfDayUTC(new Date());
      const from = toDate(a.from);
      const to = toDate(a.to);
      if (to.getTime() < from.getTime()) throw new ToolError("to liegt vor from.");
      if (to.getTime() <= today.getTime()) throw new ToolError("to muss in der Zukunft liegen.");
      if (today.getTime() - from.getTime() > 731 * 86_400_000) throw new ToolError("from darf höchstens 2 Jahre zurückliegen.");
      const horizon = Math.round((to.getTime() - today.getTime()) / 86_400_000);
      if (horizon > 1100) throw new ToolError("Höchstens rund 3 Jahre voraus.");
      const scenarios = await prisma.scenario.findMany({
        where: a.scenarioIds ? { id: { in: a.scenarioIds } } : {},
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      const settings = await getPlanningSettings();
      const [currentBalance, transferIds, bookings] = await Promise.all([
        getTotalBalanceCents(),
        getTransferCategoryIds(),
        from.getTime() > today.getTime()
          ? []
          : prisma.transaction.findMany({
              where: { bookingDate: { gte: from, lte: today }, account: INCLUDED_ACCOUNT },
              select: { bookingDate: true, amount: true, categoryId: true },
            }),
      ]);
      const actuals = bookings.map((b) => ({
        date: b.bookingDate.toISOString().slice(0, 10),
        amount: b.amount,
        isTransfer: b.categoryId != null && transferIds.has(b.categoryId),
      }));
      const evaluate = async (scenarioId: string | undefined, name: string) => {
        const fc = await getForecast(horizon, scenarioId);
        const r = summarizeScenarioRange({
          from: a.from, to: a.to, points: fc.points, currentBalance, actuals, minLiquidity: settings.minLiquidityCents,
        });
        return {
          szenarioId: scenarioId ?? null, name,
          einzahlungen: e(r.inflow), auszahlungen: e(r.outflow), ergebnis: e(r.inflow - r.outflow),
          liquiditaetBeginn: e(r.startBalance), liquiditaetEnde: e(r.endBalance),
          tiefpunkt: { datum: r.lowest.date, liquiditaet: e(r.lowest.balance) },
          tageUnterMindestliquiditaet: r.daysBelowMin,
        };
      };
      const results = [await evaluate(undefined, "Basis")];
      for (const sc of scenarios) results.push(await evaluate(sc.id, sc.name));
      return { zeitraum: { von: a.from, bis: a.to }, mindestliquiditaet: e(settings.minLiquidityCents), ergebnisse: results };
    },
  }),
  tool({
    name: "get_planning_settings",
    description: "Planungs-Einstellungen: Mindestliquidität (EUR), USt-Satz, USt-Rhythmus, Soll-/Ist-Versteuerung, Dauerfristverlängerung. Keine Zugangsdaten.",
    run: async () => {
      const s = await getPlanningSettings();
      return { mindestliquiditaet: e(s.minLiquidityCents), ustSatz: s.vatRatePercent, ustRhythmus: s.vatCycle, versteuerung: s.vatBasis, dauerfristverlaengerung: s.vatExtension };
    },
  }),
];

// ---------------------------------------------------------------------------
// Schreiben

const budgetFields = {
  title: z.string().min(1).max(200), kind, amountEur: posEur, period,
  startDate: isoDate.nullable().optional(), endDate: isoDate.nullable().optional(),
  categoryId: id.nullable().optional(), note: z.string().max(1000).nullable().optional(), active: z.boolean().optional(),
};
const budgetProps = {
  title: S.str("Titel"), kind: S.enum("Art", ["INCOME", "EXPENSE"]), amountEur: S.eur("Betrag je Rhythmus (positiv)"),
  period: S.enum("Rhythmus", ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]), startDate: S.date("gültig ab"), endDate: S.date("gültig bis"),
  categoryId: S.id("Kategorie-ID (bebuchbare Unterkategorie)"), note: S.str("Notiz"), active: S.bool("aktiv"),
};

const plannedFields = {
  name: z.string().min(1).max(200), amountEur: eur, recurrence, interval: z.number().int().min(1).max(52).optional(),
  startDate: isoDate, endDate: isoDate.nullable().optional(), categoryId: id.nullable().optional(),
  note: z.string().max(1000).nullable().optional(), active: z.boolean().optional(),
};
const plannedProps = {
  name: S.str("Bezeichnung"), amountEur: S.eur("Betrag, + Zufluss / − Abfluss"),
  recurrence: S.enum("Rhythmus", ["ONCE", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]), interval: S.int("alle n Perioden", 1, 52),
  startDate: S.date("erste Fälligkeit"), endDate: S.date("letzte Fälligkeit (optional)"), categoryId: S.id("Kategorie-ID"),
  note: S.str("Notiz"), active: S.bool("aktiv"),
};

const openItemFields = {
  kind: z.enum(["RECEIVABLE", "PAYABLE"]), counterparty: z.string().max(200), reference: z.string().max(200).nullable().optional(),
  amountEur: posEur, paidEur: posEur.optional(), dueDate: isoDate, issueDate: isoDate.nullable().optional(),
  paid: z.boolean().optional(), reminderLevel: z.number().int().min(0).max(3).optional(),
  categoryId: id.nullable().optional(), note: z.string().max(1000).nullable().optional(),
};
const openItemProps = {
  kind: S.enum("Art", ["RECEIVABLE", "PAYABLE"]), counterparty: S.str("Gegenpartei"), reference: S.str("Rechnungsnummer/Referenz"),
  amountEur: S.eur("Bruttobetrag (positiv)"), paidEur: S.eur("bereits bezahlt"), dueDate: S.date("fällig am"), issueDate: S.date("Rechnungsdatum"),
  paid: S.bool("vollständig bezahlt"), reminderLevel: S.int("Mahnstufe 0–3", 0, 3), categoryId: S.id("Kategorie-ID"), note: S.str("Notiz"),
};

const optDate = (s: string | null | undefined) => (s === undefined ? undefined : s === null ? null : toDate(s));

const WRITE: McpTool[] = [
  // --- Budgets
  tool({
    name: "create_budget", write: true,
    description: "Budget anlegen (Soll je Kategorie). Fließt automatisch als Restbudget in die Prognose (Budget − Ist − Planposten − offene Posten).",
    inputSchema: schema(budgetProps, ["title", "kind", "amountEur", "period"]),
    args: z.object(budgetFields).strict(),
    run: async (a) => {
      await assertBookableCategory(a.categoryId);
      const b = await prisma.budget.create({
        data: {
          title: a.title, kind: a.kind, amount: eurToCents(a.amountEur), period: a.period,
          startDate: optDate(a.startDate) ?? null, endDate: optDate(a.endDate) ?? null,
          categoryId: a.categoryId ?? null, note: a.note ?? null, active: a.active ?? true,
        },
      });
      return { id: b.id };
    },
  }),
  tool({
    name: "update_budget", write: true,
    description: "Budget ändern (nur angegebene Felder).",
    inputSchema: schema({ id: S.id("Budget-ID"), ...budgetProps }, ["id"]),
    args: z.object(budgetFields).partial().extend({ id }).strict(),
    run: async (a) => {
      if (a.categoryId) await assertBookableCategory(a.categoryId as string);
      const b = await prisma.budget.update({
        where: { id: a.id as string },
        data: {
          title: a.title as string | undefined, kind: a.kind as "INCOME" | "EXPENSE" | undefined,
          amount: a.amountEur === undefined ? undefined : eurToCents(a.amountEur as number),
          period: a.period as z.infer<typeof period> | undefined,
          startDate: optDate(a.startDate as string | null | undefined), endDate: optDate(a.endDate as string | null | undefined),
          categoryId: a.categoryId as string | null | undefined, note: a.note as string | null | undefined, active: a.active as boolean | undefined,
        },
      });
      return { id: b.id };
    },
  }),
  tool({
    name: "delete_budget", write: true,
    description: "Budget in den Papierkorb legen (30 Tage wiederherstellbar mit restore_budget).",
    inputSchema: schema({ id: S.id("Budget-ID") }, ["id"]), args: z.object({ id }).strict(),
    run: async ({ id: bid }) => { await prisma.budget.update({ where: { id: bid }, data: { deletedAt: new Date() } }); return { id: bid, imPapierkorb: true }; },
  }),
  tool({
    name: "restore_budget", write: true,
    description: "Budget aus dem Papierkorb wiederherstellen.",
    inputSchema: schema({ id: S.id("Budget-ID") }, ["id"]), args: z.object({ id }).strict(),
    run: async ({ id: bid }) => { await prisma.budget.update({ where: { id: bid }, data: { deletedAt: null } }); return { id: bid, imPapierkorb: false }; },
  }),

  // --- Jahresplan
  tool({
    name: "set_plan_from_month", write: true,
    description: "Planwert (Monatsbudget) einer Kategorie AB einem Monat setzen – wie eine Zelle im Jahresplan: laufende Budgets enden am Vortag, später beginnende wandern in den Papierkorb, neues Monatsbudget ab dem Monat. amountEur=0 beendet die Planung ab dem Monat.",
    inputSchema: schema({ categoryId: S.id("Kategorie-ID (bebuchbar)"), month: S.str("Monat JJJJ-MM"), amountEur: S.eur("Monatsbetrag (positiv)") }, ["categoryId", "month", "amountEur"]),
    args: z.object({ categoryId: id, month: z.string().regex(/^\d{4}-\d{2}$/, "Monat im Format JJJJ-MM"), amountEur: posEur }).strict(),
    run: async (a) => {
      const { applyPlanFromMonth } = await import("./annual-plan-write");
      const res = await applyPlanFromMonth({ categoryId: a.categoryId, month: a.month, amountCents: eurToCents(a.amountEur) });
      if (res.error) throw new ToolError(res.error);
      return { aenderungen: res.changes };
    },
  }),

  // --- Planposten
  tool({
    name: "create_planned_item", write: true,
    description: "Planposten anlegen (konkrete einmalige oder wiederkehrende Zahlung). Betrag vorzeichenbehaftet: + Zufluss, − Abfluss.",
    inputSchema: schema(plannedProps, ["name", "amountEur", "recurrence", "startDate"]),
    args: z.object(plannedFields).strict(),
    run: async (a) => {
      await assertBookableCategory(a.categoryId);
      const p = await prisma.plannedItem.create({
        data: {
          name: a.name, amount: eurToCents(a.amountEur), recurrence: a.recurrence, interval: a.interval ?? 1,
          startDate: toDate(a.startDate), endDate: optDate(a.endDate) ?? null, categoryId: a.categoryId ?? null,
          note: a.note ?? null, active: a.active ?? true,
        },
      });
      return { id: p.id };
    },
  }),
  tool({
    name: "update_planned_item", write: true,
    description: "Planposten ändern (nur angegebene Felder). Zum „Löschen\" active=false setzen.",
    inputSchema: schema({ id: S.id("Planposten-ID"), ...plannedProps }, ["id"]),
    args: z.object(plannedFields).partial().extend({ id }).strict(),
    run: async (a) => {
      if (a.categoryId) await assertBookableCategory(a.categoryId as string);
      const p = await prisma.plannedItem.update({
        where: { id: a.id as string },
        data: {
          name: a.name as string | undefined, amount: a.amountEur === undefined ? undefined : eurToCents(a.amountEur as number),
          recurrence: a.recurrence as z.infer<typeof recurrence> | undefined, interval: a.interval as number | undefined,
          startDate: a.startDate === undefined ? undefined : toDate(a.startDate as string),
          endDate: optDate(a.endDate as string | null | undefined), categoryId: a.categoryId as string | null | undefined,
          note: a.note as string | null | undefined, active: a.active as boolean | undefined,
        },
      });
      return { id: p.id };
    },
  }),

  // --- Kategorien & Regeln
  tool({
    name: "create_category", write: true,
    description: "Kategorie oder Überkategorie (isGroup=true, nicht bebuchbar) anlegen. parentId muss eine Überkategorie derselben Art sein.",
    inputSchema: schema({
      name: S.str("Name"), kind: S.enum("Art", ["INCOME", "EXPENSE"]), isGroup: S.bool("Überkategorie"),
      parentId: S.id("Überkategorie-ID"), color: S.str("Farbe (#rrggbb)"), isTransfer: S.bool("neutraler Geldtransfer"),
    }, ["name", "kind"]),
    args: z.object({
      name: z.string().min(1).max(100), kind, isGroup: z.boolean().optional(), parentId: id.nullable().optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), isTransfer: z.boolean().optional(),
    }).strict(),
    run: async (a) => {
      if (a.isGroup && a.parentId) throw new ToolError("Überkategorien haben keine Überkategorie (eine Ebene).");
      await assertParentGroup(a.parentId, a.kind);
      const c = await prisma.category.create({
        data: { name: a.name, kind: a.kind, isGroup: a.isGroup ?? false, parentId: a.parentId ?? null, color: a.color ?? "#64748b", isTransfer: a.isTransfer ?? false },
      });
      return { id: c.id };
    },
  }),
  tool({
    name: "update_category", write: true,
    description: "Kategorie ändern: Name, Farbe, Überkategorie, Geldtransfer-Kennzeichen, nicht gewinnwirksam (für die Steuerschätzung: Privatentnahmen, ESt/GewSt, Tilgung).",
    inputSchema: schema({ id: S.id("Kategorie-ID"), name: S.str("Name"), color: S.str("Farbe (#rrggbb)"), parentId: S.id("Überkategorie-ID (leer = keine)"), isTransfer: S.bool("neutraler Geldtransfer"), notInProfit: S.bool("nicht gewinnwirksam (Steuerschätzung)") }, ["id"]),
    args: z.object({ id, name: z.string().min(1).max(100).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), parentId: id.nullable().optional(), isTransfer: z.boolean().optional(), notInProfit: z.boolean().optional() }).strict(),
    run: async (a) => {
      const cur = await prisma.category.findUnique({ where: { id: a.id }, select: { kind: true, isGroup: true } });
      if (!cur) throw new ToolError("Kategorie nicht gefunden.");
      if (a.parentId) {
        if (cur.isGroup) throw new ToolError("Überkategorien haben keine Überkategorie (eine Ebene).");
        await assertParentGroup(a.parentId, cur.kind);
      }
      await prisma.category.update({ where: { id: a.id }, data: { name: a.name, color: a.color, parentId: a.parentId, isTransfer: a.isTransfer, notInProfit: a.notInProfit } });
      return { id: a.id };
    },
  }),
  tool({
    name: "delete_category", write: true,
    description: "Kategorie in den Papierkorb legen (30 Tage wiederherstellbar mit restore_category).",
    inputSchema: schema({ id: S.id("Kategorie-ID") }, ["id"]), args: z.object({ id }).strict(),
    run: async ({ id: cid }) => { await prisma.category.update({ where: { id: cid }, data: { deletedAt: new Date() } }); return { id: cid, imPapierkorb: true }; },
  }),
  tool({
    name: "restore_category", write: true,
    description: "Kategorie aus dem Papierkorb wiederherstellen.",
    inputSchema: schema({ id: S.id("Kategorie-ID") }, ["id"]), args: z.object({ id }).strict(),
    run: async ({ id: cid }) => { await prisma.category.update({ where: { id: cid }, data: { deletedAt: null } }); return { id: cid, imPapierkorb: false }; },
  }),
  tool({
    name: "create_rule", write: true,
    description: "Auto-Kategorisierungs-Regel anlegen. Einfach: textContains (Teilstring in Gegenpartei oder Verwendungszweck). Fortgeschritten: conditions als Bedingungsbaum wie in list_rules.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["categoryId"],
      properties: {
        categoryId: S.id("Zielkategorie (bebuchbar)"), textContains: S.str("Teilstring in Gegenpartei/Verwendungszweck"),
        conditions: { type: "object", description: "Bedingungsbaum (Format siehe list_rules)" }, priority: S.int("kleiner = zuerst", 0, 10000),
      },
    },
    args: z.object({ categoryId: id, textContains: z.string().min(1).max(200).optional(), conditions: z.unknown().optional(), priority: z.number().int().min(0).max(10000).optional() }).strict(),
    run: async (a) => {
      await assertBookableCategory(a.categoryId);
      const { textTree } = await import("./rule-expr");
      const tree = a.conditions ?? (a.textContains ? textTree("ANY_TEXT", "CONTAINS", a.textContains) : null);
      if (!tree || !isValidTree(tree)) throw new ToolError("Bedingung fehlt oder ist ungültig (textContains oder gültiger Bedingungsbaum).");
      const r = await prisma.rule.create({ data: { categoryId: a.categoryId, conditions: tree as object, priority: a.priority ?? 100 } });
      return { id: r.id };
    },
  }),
  tool({
    name: "update_rule", write: true,
    description: "Regel ändern: Zielkategorie, Priorität, aktiv (zum „Löschen\" active=false), Bedingungsbaum.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["id"],
      properties: { id: S.id("Regel-ID"), categoryId: S.id("Zielkategorie"), priority: S.int("kleiner = zuerst", 0, 10000), active: S.bool("aktiv"), conditions: { type: "object", description: "Bedingungsbaum" } },
    },
    args: z.object({ id, categoryId: id.optional(), priority: z.number().int().min(0).max(10000).optional(), active: z.boolean().optional(), conditions: z.unknown().optional() }).strict(),
    run: async (a) => {
      if (a.categoryId) await assertBookableCategory(a.categoryId);
      if (a.conditions !== undefined && !isValidTree(a.conditions)) throw new ToolError("Ungültiger Bedingungsbaum.");
      await prisma.rule.update({ where: { id: a.id }, data: { categoryId: a.categoryId, priority: a.priority, active: a.active, conditions: a.conditions as object | undefined } });
      return { id: a.id };
    },
  }),

  // --- Umsätze
  tool({
    name: "set_transaction_category", write: true,
    description: "Kategorie für einen oder mehrere Umsätze setzen (categoryId=null entfernt die Zuordnung). Max. 1000 je Aufruf.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["transactionIds", "categoryId"],
      properties: { transactionIds: { type: "array", items: { type: "string" }, description: "Umsatz-IDs" }, categoryId: { type: ["string", "null"], description: "Kategorie-ID oder null" } },
    },
    args: z.object({ transactionIds: z.array(id).min(1).max(1000), categoryId: id.nullable() }).strict(),
    run: async (a) => {
      await assertBookableCategory(a.categoryId);
      const res = await prisma.transaction.updateMany({ where: { id: { in: a.transactionIds } }, data: { categoryId: a.categoryId } });
      return { aktualisiert: res.count };
    },
  }),

  // --- Offene Posten
  tool({
    name: "create_open_item", write: true,
    description: "Offenen Posten anlegen (Forderung/Verbindlichkeit mit Fälligkeit). Fließt mit dem offenen Rest in die Prognose.",
    inputSchema: schema(openItemProps, ["kind", "counterparty", "amountEur", "dueDate"]),
    args: z.object(openItemFields).strict(),
    run: async (a) => {
      await assertBookableCategory(a.categoryId);
      const o = await prisma.openItem.create({
        data: {
          kind: a.kind, counterparty: a.counterparty, reference: a.reference ?? null, amount: eurToCents(a.amountEur),
          paidAmount: eurToCents(a.paidEur ?? 0), dueDate: toDate(a.dueDate), issueDate: optDate(a.issueDate) ?? null,
          paid: a.paid ?? false, paidDate: a.paid ? startOfDayUTC(new Date()) : null, reminderLevel: a.reminderLevel ?? 0,
          categoryId: a.categoryId ?? null, note: a.note ?? null,
        },
      });
      return { id: o.id };
    },
  }),
  tool({
    name: "update_open_item", write: true,
    description: "Offenen Posten ändern: z. B. als bezahlt markieren (paid=true), Teilzahlung (paidEur), Mahnstufe, Fälligkeit. Löschen gibt es per MCP nicht – erledigte Posten als bezahlt markieren.",
    inputSchema: schema({ id: S.id("Posten-ID"), ...openItemProps }, ["id"]),
    args: z.object(openItemFields).partial().extend({ id }).strict(),
    run: async (a) => {
      if (a.categoryId) await assertBookableCategory(a.categoryId as string);
      const o = await prisma.openItem.update({
        where: { id: a.id as string },
        data: {
          kind: a.kind as "RECEIVABLE" | "PAYABLE" | undefined, counterparty: a.counterparty as string | undefined,
          reference: a.reference as string | null | undefined,
          amount: a.amountEur === undefined ? undefined : eurToCents(a.amountEur as number),
          paidAmount: a.paidEur === undefined ? undefined : eurToCents(a.paidEur as number),
          dueDate: a.dueDate === undefined ? undefined : toDate(a.dueDate as string),
          issueDate: optDate(a.issueDate as string | null | undefined),
          paid: a.paid as boolean | undefined,
          paidDate: a.paid === undefined ? undefined : a.paid ? startOfDayUTC(new Date()) : null,
          reminderLevel: a.reminderLevel as number | undefined, categoryId: a.categoryId as string | null | undefined,
          note: a.note as string | null | undefined,
        },
      });
      return { id: o.id };
    },
  }),

  // --- Szenarien
  tool({
    name: "create_scenario", write: true,
    description: "Szenario anlegen: Faktoren auf Zu-/Abflüsse (1 = unverändert, 0.9 = −10 %) und Zahlungsverzug der Zuflüsse in Tagen.",
    inputSchema: schema({ name: S.str("Name"), inflowFactor: S.num("Faktor Zuflüsse"), outflowFactor: S.num("Faktor Abflüsse"), inflowShiftDays: S.int("Zahlungsverzug Zuflüsse (Tage)", 0, 365) }, ["name"]),
    args: z.object({ name: z.string().min(1).max(100), inflowFactor: z.number().min(0).max(10).optional(), outflowFactor: z.number().min(0).max(10).optional(), inflowShiftDays: z.number().int().min(0).max(365).optional() }).strict(),
    run: async (a) => {
      const s = await prisma.scenario.create({ data: { name: a.name, inflowFactor: a.inflowFactor ?? 1, outflowFactor: a.outflowFactor ?? 1, inflowShiftDays: a.inflowShiftDays ?? 0 } });
      return { id: s.id };
    },
  }),
  tool({
    name: "update_scenario", write: true,
    description: "Szenario ändern (Name, Faktoren, Zahlungsverzug).",
    inputSchema: schema({ id: S.id("Szenario-ID"), name: S.str("Name"), inflowFactor: S.num("Faktor Zuflüsse"), outflowFactor: S.num("Faktor Abflüsse"), inflowShiftDays: S.int("Zahlungsverzug (Tage)", 0, 365) }, ["id"]),
    args: z.object({ id, name: z.string().min(1).max(100).optional(), inflowFactor: z.number().min(0).max(10).optional(), outflowFactor: z.number().min(0).max(10).optional(), inflowShiftDays: z.number().int().min(0).max(365).optional() }).strict(),
    run: async (a) => {
      await prisma.scenario.update({ where: { id: a.id }, data: { name: a.name, inflowFactor: a.inflowFactor, outflowFactor: a.outflowFactor, inflowShiftDays: a.inflowShiftDays } });
      return { id: a.id };
    },
  }),
  tool({
    name: "set_scenario_category_factor", write: true,
    description: "Kategoriespezifischen Faktor in einem Szenario setzen (überschreibt den globalen). factor=1 entfernt die Abweichung.",
    inputSchema: schema({ scenarioId: S.id("Szenario-ID"), categoryId: S.id("Kategorie-ID"), factor: S.num("Faktor") }, ["scenarioId", "categoryId", "factor"]),
    args: z.object({ scenarioId: id, categoryId: id, factor: z.number().min(0).max(10) }).strict(),
    run: async (a) => {
      if (a.factor === 1) {
        await prisma.scenarioCategoryAdjustment.deleteMany({ where: { scenarioId: a.scenarioId, categoryId: a.categoryId } });
        return { entfernt: true };
      }
      await prisma.scenarioCategoryAdjustment.upsert({
        where: { scenarioId_categoryId: { scenarioId: a.scenarioId, categoryId: a.categoryId } },
        create: { scenarioId: a.scenarioId, categoryId: a.categoryId, factor: a.factor },
        update: { factor: a.factor },
      });
      return { gesetzt: true };
    },
  }),

  tool({
    name: "create_scenario_planned_item", write: true,
    description: "Planposten nur für ein Szenario anlegen. Ohne replacesPlannedItemId = zusätzliche Zahlung (z. B. neue Finanzierung). Mit replacesPlannedItemId = ersetzt den Basis-Planposten ab startDate (bis endDate bzw. Ende des Basis-Postens) – die Zahltermine des Basis-Postens bleiben, nur der Betrag ändert sich; Rhythmus/Kategorie werden dann übernommen. Betrag + Zufluss / − Abfluss.",
    inputSchema: schema({
      scenarioId: S.id("Szenario-ID"), name: S.str("Bezeichnung (optional bei Ersatz)"), amountEur: S.eur("Betrag, + Zufluss / − Abfluss"),
      recurrence: S.enum("Rhythmus (nur Zusatzposten)", ["ONCE", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]), interval: S.int("alle n Perioden", 1, 52),
      startDate: S.date("ab"), endDate: S.date("bis (optional)"), categoryId: S.id("Kategorie-ID (optional)"),
      replacesPlannedItemId: S.id("Basis-Planposten, der ersetzt wird (optional)"),
    }, ["scenarioId", "amountEur", "startDate"]),
    args: z.object({
      scenarioId: id, name: z.string().min(1).max(200).optional(), amountEur: eur, recurrence: recurrence.optional(),
      interval: z.number().int().min(1).max(52).optional(), startDate: isoDate, endDate: isoDate.nullable().optional(),
      categoryId: id.nullable().optional(), replacesPlannedItemId: id.optional(),
    }).strict(),
    run: async (a) => {
      const sc = await prisma.scenario.findUnique({ where: { id: a.scenarioId }, select: { id: true } });
      if (!sc) throw new ToolError("Szenario nicht gefunden.");
      if (a.categoryId) await assertBookableCategory(a.categoryId);
      let name = a.name;
      let rec = a.recurrence;
      let interval = a.interval;
      let categoryId = a.categoryId ?? null;
      if (a.replacesPlannedItemId) {
        const base = await prisma.plannedItem.findUnique({ where: { id: a.replacesPlannedItemId } });
        if (!base) throw new ToolError("Basis-Planposten nicht gefunden.");
        name = name ?? `${base.name} (Szenario)`;
        rec = base.recurrence;
        interval = base.interval;
        categoryId = categoryId ?? base.categoryId;
      } else if (!name || !rec) {
        throw new ToolError("Für einen Zusatzposten sind name und recurrence Pflicht.");
      }
      const item = await prisma.scenarioPlannedItem.create({
        data: {
          scenarioId: a.scenarioId, name: name!, amount: eurToCents(a.amountEur), recurrence: rec!, interval: interval ?? 1,
          startDate: toDate(a.startDate), endDate: optDate(a.endDate) ?? null, categoryId,
          replacesId: a.replacesPlannedItemId ?? null,
        },
      });
      return { id: item.id };
    },
  }),
  tool({
    name: "update_scenario_planned_item", write: true,
    description: "Szenario-Planposten ändern (Betrag, Zeitraum, Name, Kategorie). Zum „Löschen\" active=false setzen.",
    inputSchema: schema({
      id: S.id("Szenario-Planposten-ID"), name: S.str("Bezeichnung"), amountEur: S.eur("Betrag, + Zufluss / − Abfluss"),
      startDate: S.date("ab"), endDate: S.date("bis"), categoryId: S.id("Kategorie-ID"), active: S.bool("aktiv"),
    }, ["id"]),
    args: z.object({
      id, name: z.string().min(1).max(200).optional(), amountEur: eur.optional(), startDate: isoDate.optional(),
      endDate: isoDate.nullable().optional(), categoryId: id.nullable().optional(), active: z.boolean().optional(),
    }).strict(),
    run: async (a) => {
      if (a.categoryId) await assertBookableCategory(a.categoryId);
      await prisma.scenarioPlannedItem.update({
        where: { id: a.id },
        data: {
          name: a.name, amount: a.amountEur === undefined ? undefined : eurToCents(a.amountEur),
          startDate: a.startDate === undefined ? undefined : toDate(a.startDate), endDate: optDate(a.endDate),
          categoryId: a.categoryId, active: a.active,
        },
      });
      return { id: a.id };
    },
  }),

  tool({
    name: "create_scenario_budget", write: true,
    description: "Budget nur für ein Szenario anlegen (monatsgenau). Mit replacesBudgetId = ersetzt das Basis-Budget ab dem Monat von startDate (bis Monat von endDate bzw. Ende des Basis-Budgets) mit neuem Betrag je Periode – Art, Kategorie und Rhythmus kommen vom Basis-Budget; davor und danach gilt die Basis. Typisch für Kostenwegfall ab einem Datum (z. B. Benzinbudget nach Fahrzeugverkauf senken) statt positiver Planposten. Ohne replacesBudgetId = zusätzliches Budget (dann kind, period und categoryId angeben). Betrag positiv.",
    inputSchema: schema({
      scenarioId: S.id("Szenario-ID"), replacesBudgetId: S.id("Basis-Budget, das ersetzt wird (optional)"),
      amountEur: S.eur("Betrag je Periode, positiv (0 = Budget entfällt)"), startDate: S.date("ab (Monat zählt)"),
      endDate: S.date("bis (optional, Monat zählt)"), name: S.str("Bezeichnung (optional bei Ersatz)"),
      kind: S.enum("Art (nur Zusatzbudget)", ["INCOME", "EXPENSE"]), period: S.enum("Rhythmus (nur Zusatzbudget)", ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]),
      categoryId: S.id("Kategorie-ID (nur Zusatzbudget)"),
    }, ["scenarioId", "amountEur", "startDate"]),
    args: z.object({
      scenarioId: id, replacesBudgetId: id.optional(), amountEur: posEur, startDate: isoDate, endDate: isoDate.nullable().optional(),
      name: z.string().min(1).max(200).optional(), kind: z.enum(["INCOME", "EXPENSE"]).optional(), period: period.optional(),
      categoryId: id.optional(),
    }).strict(),
    run: async (a) => {
      const sc = await prisma.scenario.findUnique({ where: { id: a.scenarioId }, select: { id: true } });
      if (!sc) throw new ToolError("Szenario nicht gefunden.");
      let { name, kind, period: per, categoryId } = a;
      if (a.replacesBudgetId) {
        const base = await prisma.budget.findFirst({ where: { id: a.replacesBudgetId, deletedAt: null } });
        if (!base) throw new ToolError("Basis-Budget nicht gefunden.");
        name = name ?? `${base.title} (Szenario)`;
        kind = base.kind;
        per = base.period;
        categoryId = base.categoryId ?? undefined;
      } else {
        if (!name || !kind || !per || !categoryId) throw new ToolError("Für ein Zusatzbudget sind name, kind, period und categoryId Pflicht.");
        await assertBookableCategory(categoryId);
      }
      if (a.endDate && a.endDate < a.startDate) throw new ToolError("endDate liegt vor startDate.");
      const b = await prisma.scenarioBudget.create({
        data: {
          scenarioId: a.scenarioId, name: name!, kind: kind!, amount: eurToCents(a.amountEur), period: per!,
          startDate: toDate(a.startDate), endDate: optDate(a.endDate) ?? null, categoryId: categoryId ?? null,
          replacesId: a.replacesBudgetId ?? null,
        },
      });
      return { id: b.id };
    },
  }),
  tool({
    name: "update_scenario_budget", write: true,
    description: "Szenario-Budget ändern (Betrag, Zeitraum, Name). Zum „Löschen\" active=false setzen.",
    inputSchema: schema({
      id: S.id("Szenario-Budget-ID"), name: S.str("Bezeichnung"), amountEur: S.eur("Betrag je Periode, positiv"),
      startDate: S.date("ab"), endDate: S.date("bis"), active: S.bool("aktiv"),
    }, ["id"]),
    args: z.object({
      id, name: z.string().min(1).max(200).optional(), amountEur: posEur.optional(), startDate: isoDate.optional(),
      endDate: isoDate.nullable().optional(), active: z.boolean().optional(),
    }).strict(),
    run: async (a) => {
      await prisma.scenarioBudget.update({
        where: { id: a.id },
        data: {
          name: a.name, amount: a.amountEur === undefined ? undefined : eurToCents(a.amountEur),
          startDate: a.startDate === undefined ? undefined : toDate(a.startDate), endDate: optDate(a.endDate), active: a.active,
        },
      });
      return { id: a.id };
    },
  }),

  // --- Ertragsteuer-Schätzung (ADR-0010)
  tool({
    name: "get_tax_estimate",
    description: "Schätzung der ESt-/GewSt-Abschlusszahlung je Jahr mit Steuerprofil: Gewinn laut BWA des Steuerberaters (führend); Monate ohne BWA vorläufig aus Ist/Plan, an die BWA angeglichen, pessimistisch mindestens BWA-Durchschnitt, Steuern, festgesetzte Vorauszahlungen, Abschlusszahlung vorsichtig/pessimistisch (in der BWA gebuchte GewSt ist in beiden zurückgerechnet; vorsichtig = zusätzlich mit erwarteten Abschlussbuchungen laut Profil, also der günstigere Fall), BWA-Stand und Verlauf. Planungswert, keine Steuerberatung. EUR.",
    inputSchema: schema({ year: S.int("nur dieses Jahr (optional)", 2020, 2100) }),
    args: z.object({ year: z.number().int().min(2020).max(2100).optional() }).strict(),
    run: async ({ year }) => {
      const { estimateYear, estimateAllYears } = await import("./tax-estimate");
      const list = year ? [await estimateYear(year)].filter((x) => x !== null) : await estimateAllYears();
      const history = await prisma.taxEstimate.findMany({ where: year ? { year } : {}, orderBy: { createdAt: "desc" }, take: 24 });
      const bwas = await prisma.bwaReport.findMany({ where: year ? { year } : {}, orderBy: [{ year: "desc" }, { month: "desc" }], take: 24 });
      const tax = (t: import("./income-tax").TaxResult) => ({
        est: e(t.incomeTax), soli: e(t.solidarity), kist: e(t.churchTax), estGesamt: e(t.incomeTaxTotal),
        gewst: e(t.tradeTax), gewstMessbetrag: e(t.tradeTaxAssessmentBase), anrechnung35: e(t.tradeTaxCredit),
        abschlussEst: e(t.settlementIncomeTax), abschlussGewst: e(t.settlementTradeTax), abschlussGesamt: e(t.settlementTotal),
      });
      return {
        jahre: list.map((x) => x && ({
          jahr: x.year, erledigt: x.settled, bwaBisMonat: x.bwaMonth, bwaQuelle: x.bwaSource, tarifJahr: x.tariffYear,
          gewinn: {
            vorsichtig: e(x.profit.low), pessimistisch: e(x.profit.high), bwaErgebnis: e(x.profit.bwaResultYtd),
            gewstAusBwaZurueckgerechnet: e(x.profit.tradeTaxBookedYtd), folgemonateIstPlan: e(x.profit.monthsAfterBwa),
            restlicheAfa: e(x.profit.afaRest), angleichungJeMonat: x.profit.calibration ? e(x.profit.calibration.deviation) : null, bwaDurchschnittJeMonat: x.profit.calibration ? e(x.profit.calibration.average) : null, korrektur: e(x.profit.adjustment), erwarteteAbschlussbuchungen: e(x.profit.expectedClosing),
          },
          vorsichtig: tax(x.low), pessimistisch: tax(x.high), hinweise: x.notes,
        })),
        bwaBerichte: bwas.map((b) => ({ jahr: b.year, monat: b.month, ergebnisKum: e(b.resultYtd), einnahmenKum: e(b.incomeYtd), ausgabenKum: e(b.expensesYtd), afaKum: e(b.afaYtd), ustVoranmeldung: b.vatPayable === null ? null : e(b.vatPayable), sondervorauszahlungFolgejahr: b.vatNextPrepayment === null ? null : e(b.vatNextPrepayment), quelle: b.source })),
        verlauf: history.map((h) => ({ jahr: h.year, am: d(h.createdAt), anlass: h.trigger, bwaBisMonat: h.bwaMonth, abschlussVorsichtig: e(h.settlementLow), abschlussPessimistisch: e(h.settlementHigh), gewinnPessimistisch: e(h.profitHigh) })),
      };
    },
  }),
  tool({
    name: "get_tax_reserve",
    description: "Steuerrücklage: noch nicht bezahlte Steuern abgelaufener Zeiträume (ESt/GewSt je Jahr, laufendes Jahr anteilig, USt laut Voranmeldung, Sondervorauszahlung) gegen den heutigen Kontostand – günstig und pessimistisch. Planungswert, keine Steuerberatung. EUR.",
    run: async () => {
      const { getTaxReserve, TAX_RESERVE_NOTES } = await import("./tax-reserve-data");
      const r = await getTaxReserve();
      return {
        kontostand: e(r.liquidity), mindestliquiditaet: e(r.minLiquidity),
        posten: r.items.map((i) => ({ posten: i.label, faellig: i.due ? d(i.due) : null, guenstig: e(i.low), pessimistisch: e(i.high) })),
        ruecklage: { guenstig: e(r.totalLow), pessimistisch: e(r.totalHigh) },
        nachRuecklage: { guenstig: e(r.freeLow), pessimistisch: e(r.freeHigh) },
        hinweise: TAX_RESERVE_NOTES,
      };
    },
  }),
  tool({
    name: "set_tax_profile", write: true,
    description: "Steuerprofil je Veranlagungsjahr anlegen/ändern (Angaben aus dem letzten Bescheid, EUR) und die Schätzung neu rechnen. Keine Steuer-ID, keine Namen speichern. Optional: Planposten, der als „Nachzahlung (Schätzung)“ nachgeführt wird, mit Untergrenze (nie darunter).",
    inputSchema: schema({
      year: S.int("Veranlagungsjahr", 2020, 2100), hebesatzPct: S.int("Hebesatz GewSt in %", 200, 900),
      otherIncomeEur: S.eur("übrige Einkünfte (Lohn, Vermietung …)"), deductionsEur: S.eur("Sonderausgaben + außergewöhnliche Belastungen"),
      childAllowanceEur: S.eur("Freibeträge für Kinder gesamt"), childBenefitEur: S.eur("Kindergeld im Jahr"),
      withheldTaxEur: S.eur("anrechenbare Lohnsteuer/KiSt/Soli"), churchTaxPct: S.int("Kirchensteuersatz in % (0 = keine)", 0, 9),
      splitting: S.bool("Zusammenveranlagung"), incomeTaxAdjustmentEur: S.eur("feste ESt-Zu-/Abschläge (z. B. Kapitalerträge +, Handwerker −)"),
      prepaymentIncomeTaxEur: S.eur("festgesetzte ESt-Vorauszahlungen inkl. Soli/KiSt"), prepaymentTradeTaxEur: S.eur("festgesetzte GewSt-Vorauszahlungen"),
      profitAdjustmentEur: S.eur("pauschale Gewinnkorrektur, gilt in beiden Varianten"),
      expectedClosingEur: S.eur("erwartete, noch unsichere Abschlussbuchungen (negativ = gewinnmindernd); nur in der günstigeren Variante"),
      settled: S.bool("Bescheid liegt vor und ist bezahlt – Jahr zählt nicht mehr zur Steuerrücklage"),
      settlementPlannedItemId: S.id("Planposten für die Nachzahlung (leer = keiner)"), settlementFloorEur: S.eur("Untergrenze dieses Planpostens (positiv)"),
      note: S.str("Notiz (ohne personenbezogene Daten)"),
    }, ["year"]),
    args: z.object({
      year: z.number().int().min(2020).max(2100), hebesatzPct: z.number().int().min(200).max(900).optional(),
      otherIncomeEur: eur.optional(), deductionsEur: posEur.optional(), childAllowanceEur: posEur.optional(), childBenefitEur: posEur.optional(),
      withheldTaxEur: posEur.optional(), churchTaxPct: z.number().int().min(0).max(9).optional(), splitting: z.boolean().optional(),
      incomeTaxAdjustmentEur: eur.optional(), prepaymentIncomeTaxEur: posEur.optional(), prepaymentTradeTaxEur: posEur.optional(),
      profitAdjustmentEur: eur.optional(), expectedClosingEur: eur.max(0, "Nur gewinnmindernde Buchungen (≤ 0).").optional(), settled: z.boolean().optional(),
      settlementPlannedItemId: id.nullable().optional(), settlementFloorEur: posEur.nullable().optional(),
      note: z.string().max(500).optional(),
    }).strict(),
    run: async (a) => {
      if (a.settlementPlannedItemId) {
        const item = await prisma.plannedItem.findUnique({ where: { id: a.settlementPlannedItemId }, select: { id: true } });
        if (!item) throw new ToolError("Planposten nicht gefunden.");
      }
      const c = (v: number | undefined) => (v === undefined ? undefined : eurToCents(v));
      const data = {
        hebesatzPct: a.hebesatzPct, otherIncome: c(a.otherIncomeEur), deductions: c(a.deductionsEur), childAllowance: c(a.childAllowanceEur),
        childBenefit: c(a.childBenefitEur), withheldTax: c(a.withheldTaxEur), churchTaxPct: a.churchTaxPct, splitting: a.splitting,
        incomeTaxAdjustment: c(a.incomeTaxAdjustmentEur), prepaymentIncomeTax: c(a.prepaymentIncomeTaxEur), prepaymentTradeTax: c(a.prepaymentTradeTaxEur),
        profitAdjustment: c(a.profitAdjustmentEur), expectedClosing: c(a.expectedClosingEur), settled: a.settled, settlementPlannedItemId: a.settlementPlannedItemId,
        settlementFloor: a.settlementFloorEur === undefined ? undefined : a.settlementFloorEur === null ? null : eurToCents(a.settlementFloorEur),
        note: a.note,
      };
      await prisma.taxProfile.upsert({ where: { year: a.year }, create: { year: a.year, ...data }, update: data });
      const { recordTaxEstimates } = await import("./tax-estimate");
      const est = await recordTaxEstimates("profil");
      const mine = est.find((x) => x.year === a.year);
      return { jahr: a.year, abschlussPessimistisch: mine ? e(mine.high.settlementTotal) : null, abschlussVorsichtig: mine ? e(mine.low.settlementTotal) : null };
    },
  }),
  tool({
    name: "set_bwa_report", write: true,
    description: "Werte eines BWA-Kurzberichts (Einnahmen-Ausgaben-BWA, kumulierte Spalte) erfassen und die Steuerschätzung neu rechnen. Ein Bericht je Jahr/Monat; ein neuer ersetzt den alten.",
    inputSchema: schema({
      year: S.int("Jahr", 2020, 2100), month: S.int("letzter Monat des Berichts", 1, 12),
      incomeYtdEur: S.eur("Betriebseinnahmen kumuliert"), expensesYtdEur: S.eur("Betriebsausgaben kumuliert"),
      resultYtdEur: S.eur("vorläufiges Ergebnis kumuliert"), afaYtdEur: S.eur("Abschreibungen kumuliert"),
      vatPayableEur: S.eur("Zahlbetrag der Umsatzsteuer-Voranmeldung dieses Monats (Kennziffer 83), negativ = Erstattung"),
    }, ["year", "month", "incomeYtdEur", "expensesYtdEur", "resultYtdEur"]),
    args: z.object({
      year: z.number().int().min(2020).max(2100), month: z.number().int().min(1).max(12),
      incomeYtdEur: eur, expensesYtdEur: eur, resultYtdEur: eur, afaYtdEur: posEur.optional(), vatPayableEur: eur.optional(),
    }).strict(),
    run: async (a) => {
      const { saveBwa, validateBwa } = await import("./bwa-import");
      const v = { year: a.year, month: a.month, incomeYtd: eurToCents(a.incomeYtdEur), expensesYtd: eurToCents(a.expensesYtdEur), resultYtd: eurToCents(a.resultYtdEur), afaYtd: eurToCents(a.afaYtdEur ?? 0) };
      const err = validateBwa(v);
      if (err) throw new ToolError(err);
      const est = await saveBwa(v, "mcp", a.vatPayableEur === undefined ? null : { payable: eurToCents(a.vatPayableEur) });
      return { gespeichert: `${a.month}/${a.year}`, schaetzung: est.map((x) => ({ jahr: x.year, abschlussVorsichtig: e(x.low.settlementTotal), abschlussPessimistisch: e(x.high.settlementTotal) })) };
    },
  }),

  // --- Einstellungen (nur Planung, keine Zugangsdaten)
  tool({
    name: "update_planning_settings", write: true,
    description: "Planungs-Einstellungen ändern: Mindestliquidität (EUR), USt-Satz (%), USt-Rhythmus, Soll-/Ist-Versteuerung, Dauerfristverlängerung.",
    inputSchema: schema({
      minLiquidityEur: S.eur("Mindestliquidität"), vatRatePercent: S.num("USt-Satz in %"),
      vatCycle: S.enum("USt-Rhythmus", ["monthly", "quarterly"]), vatBasis: S.enum("Versteuerung", ["soll", "ist"]),
      vatExtension: S.bool("Dauerfristverlängerung (USt einen Monat später fällig)"),
    }),
    args: z.object({ minLiquidityEur: posEur.optional(), vatRatePercent: z.number().min(0).max(100).optional(), vatCycle: z.enum(["monthly", "quarterly"]).optional(), vatBasis: z.enum(["soll", "ist"]).optional(), vatExtension: z.boolean().optional() }).strict(),
    run: async (a) => {
      if (a.minLiquidityEur !== undefined) await setSetting("liquidity.minThreshold", String(eurToCents(a.minLiquidityEur)));
      if (a.vatRatePercent !== undefined) await setSetting("tax.vatRate", String(a.vatRatePercent));
      if (a.vatCycle) await setSetting("tax.vatCycle", a.vatCycle);
      if (a.vatBasis) await setSetting("tax.vatBasis", a.vatBasis);
      if (a.vatExtension !== undefined) await setSetting("tax.vatExtension", String(a.vatExtension));
      return { gespeichert: true };
    },
  }),
];

export const MCP_TOOLS: McpTool[] = [...READ_AGGREGATES, ...READ_DATA, ...WRITE];

export interface ToolCallResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

/** Validiert die Eingabe und führt ein Werkzeug aus. */
export async function callMcpTool(name: string, rawArgs: unknown): Promise<ToolCallResult> {
  const t = MCP_TOOLS.find((x) => x.name === name);
  if (!t) return { ok: false, error: `Unbekanntes Werkzeug: ${name}` };
  const parsed = t.args.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const issue = parsed.error.errors[0];
    return { ok: false, error: `Ungültige Eingabe${issue?.path.length ? ` (${issue.path.join(".")})` : ""}: ${issue?.message ?? "unbekannt"}` };
  }
  try {
    const data = await (t.run as (a: unknown) => Promise<unknown>)(parsed.data);
    if (t.write) {
      const ref = data && typeof data === "object" && "id" in data ? String((data as { id: unknown }).id) : undefined;
      log.info("mcp_write", { werkzeug: t.name, id: ref });
    }
    return { ok: true, data };
  } catch (err) {
    if (err instanceof ToolError) return { ok: false, error: err.message };
    // Prisma „Record not found" verständlich melden, sonst generisch (keine Interna).
    const code = (err as { code?: string }).code;
    if (code === "P2025") return { ok: false, error: "Objekt nicht gefunden." };
    log.error("mcp_tool_error", { werkzeug: t.name, code });
    return { ok: false, error: "Interner Fehler beim Ausführen des Werkzeugs." };
  }
}
