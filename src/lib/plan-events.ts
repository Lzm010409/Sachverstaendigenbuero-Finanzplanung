// Gemeinsame, reine Bausteine für alle Prognose-Ansichten (ADR-0006):
// Prognose (getForecast), 13-Wochen-Vorschau und Monatsmatrix der Übersicht
// rechnen damit identisch.
//
// 1. scheduleOpenItems – offene Posten realistisch terminieren:
//    - nicht fällig: am Fälligkeitsdatum (offener Restbetrag),
//    - Forderung 1–90 Tage überfällig: je nach eigenem Alter (ADR-0011),
//    - Forderung > 90 Tage überfällig: NICHT eingeplant (nur Risiko-Anzeige),
//    - überfällige Verbindlichkeit: vorsichtig auf heute.
// 2. budgetRestEvents – Budgets fließen automatisch als Restbudget ein:
//    je Kategorie und Monat Budget − bereits gebuchtes Ist (laufender Monat)
//    − Planposten/offene Posten derselben Kategorie, nie negativ; gleichmäßig
//    auf die verbleibenden Tage des Monats verteilt. Damit ist Doppelzählung
//    ausgeschlossen und der frühere Schalter „in Prognose einplanen" entfällt.

import { budgetAnnualCents, type BudgetPeriod } from "./budget";
import { addDays, addMonths, startOfDayUTC } from "./dates";
import type { ForecastOneOff } from "./forecast";
import { occurrencesBetween, type Recurrence } from "./recurrence";

const DAY = 86_400_000;

/** Ab so vielen Tagen Überfälligkeit wird eine Forderung nicht mehr eingeplant. */
export const OVERDUE_CUTOFF_DAYS = 90;
/** Erwartete Restdauer, wenn zu wenig Historie vorliegt. */
const DEFAULT_REMAINING_DAYS = 14;
/** Erwartete Restdauer, wenn kaum jemand so spät noch gezahlt hat (vorsichtig). */
const LATE_REMAINING_DAYS = 60;
const MIN_HISTORY = 10;
const MIN_LATER_PAYERS = 3;

export interface OpenItemLike {
  kind: "RECEIVABLE" | "PAYABLE";
  amount: number; // Cent, positiv
  paidAmount: number; // Cent, positiv
  dueDate: Date;
  categoryId: string | null;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Zahlungsverzug einer bezahlten Rechnung in Tagen (pünktlich oder früher = 0). */
export function delayInDays(dueDate: Date, paidDate: Date): number {
  return Math.max(0, Math.round((startOfDayUTC(paidDate).getTime() - startOfDayUTC(dueDate).getTime()) / DAY));
}

/** Typischer Zahlungsverzug (Median, Tage) – nur zur Anzeige. null = keine Historie. */
export function typicalDelayDays(history: number[]): number | null {
  return history.length ? Math.round(median(history)) : null;
}

/**
 * Wie viele Tage dauert es noch, bis eine seit `overdueDays` überfällige Forderung
 * bezahlt wird? Median des Verzugs aller Rechnungen, die zu diesem Zeitpunkt
 * ebenfalls noch offen waren, abzüglich der schon verstrichenen Tage.
 */
export function expectedRemainingDays(overdueDays: number, history: number[]): number {
  if (history.length < MIN_HISTORY) return DEFAULT_REMAINING_DAYS;
  const later = history.filter((d) => d > overdueDays);
  if (later.length < MIN_LATER_PAYERS) return LATE_REMAINING_DAYS;
  return Math.max(1, Math.round(median(later) - overdueDays));
}

/** delayHistory = Zahlungsverzug bezahlter Rechnungen in Tagen (siehe delayInDays). */
export function scheduleOpenItems(items: OpenItemLike[], today: Date, delayHistory: number[]): ForecastOneOff[] {
  const t0 = startOfDayUTC(today);
  const out: ForecastOneOff[] = [];
  for (const i of items) {
    const open = i.amount - i.paidAmount;
    if (open <= 0) continue;
    const due = startOfDayUTC(i.dueDate);
    const signed = i.kind === "RECEIVABLE" ? open : -open;
    if (due.getTime() >= t0.getTime()) {
      out.push({ date: due, amount: signed, categoryId: i.categoryId });
      continue;
    }
    if (i.kind === "PAYABLE") {
      out.push({ date: t0, amount: signed, categoryId: i.categoryId });
      continue;
    }
    const overdueDays = Math.round((t0.getTime() - due.getTime()) / DAY);
    if (overdueDays > OVERDUE_CUTOFF_DAYS) continue;
    out.push({ date: addDays(t0, expectedRemainingDays(overdueDays, delayHistory)), amount: signed, categoryId: i.categoryId });
  }
  return out;
}

export interface BudgetLike {
  kind: "INCOME" | "EXPENSE";
  amount: number; // Cent, positiv, je Periode
  period: BudgetPeriod;
  startDate: Date | null;
  endDate: Date | null;
  categoryId: string | null;
}

export interface BudgetRestInput {
  budgets: BudgetLike[];
  today: Date;
  /** Letzter Tag (inklusive), für den Ereignisse erzeugt werden. */
  horizonEnd: Date;
  /** Bereits gebuchtes Ist im laufenden Monat je Kategorie (Betrag, Cent). */
  actualThisMonth: Map<string, number>;
  /** Gebuchte Zuflüsse OHNE Kategorie im laufenden Monat (Cent, positiv). */
  uncategorizedInflowThisMonth?: number;
  /** Planposten + offene Posten, die bereits in der Prognose stehen. */
  plannedEvents: ForecastOneOff[];
  /** Unterkategorie → Überkategorie (für Budgets auf Überkategorien). */
  parentOf: Map<string, string | null>;
  transferIds: Set<string>;
}

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}`;

function overlapsMonth(b: BudgetLike, monthStart: Date, monthEnd: Date): boolean {
  if (b.startDate && startOfDayUTC(b.startDate).getTime() >= monthEnd.getTime()) return false;
  if (b.endDate && startOfDayUTC(b.endDate).getTime() < monthStart.getTime()) return false;
  return true;
}

export function budgetRestEvents(input: BudgetRestInput): ForecastOneOff[] {
  const today = startOfDayUTC(input.today);
  const tomorrow = addDays(today, 1);
  const horizonEnd = startOfDayUTC(input.horizonEnd);
  if (horizonEnd.getTime() < tomorrow.getTime()) return [];

  // Kategorie + alle Vorfahren (Budget auf Überkategorie deckt Unterkategorien).
  const ancestry = (cat: string | null | undefined): string[] => {
    const out: string[] = [];
    let c = cat ?? null;
    let guard = 0;
    while (c && guard++ < 5) {
      out.push(c);
      c = input.parentOf.get(c) ?? null;
    }
    return out;
  };

  // Deckung je Kategorie und Monat getrennt nach Richtung (Zufluss/Abfluss).
  const covered = new Map<string, number>();
  const addCover = (cat: string, mk: string, inflow: boolean, amount: number) => {
    const k = `${cat}|${mk}|${inflow ? "in" : "out"}`;
    covered.set(k, (covered.get(k) ?? 0) + amount);
  };
  // Zuflüsse ohne Kategorie (z. B. sevDesk-Rechnungen) sind trotzdem Einnahmen:
  // sie decken die Einnahmen-Budgets mit ab (größtes Budget zuerst). Abflüsse
  // ohne Kategorie decken bewusst nichts (vorsichtige Prognose).
  const uncatInflow = new Map<string, number>();
  for (const e of input.plannedEvents) {
    const mk = monthKey(e.date);
    if (!e.categoryId && e.amount > 0) uncatInflow.set(mk, (uncatInflow.get(mk) ?? 0) + e.amount);
    for (const c of ancestry(e.categoryId)) addCover(c, mk, e.amount >= 0, Math.abs(e.amount));
  }
  const curMk = monthKey(today);
  if (input.uncategorizedInflowThisMonth) {
    uncatInflow.set(curMk, (uncatInflow.get(curMk) ?? 0) + Math.abs(input.uncategorizedInflowThisMonth));
  }
  // Ist des laufenden Monats: Richtung ergibt sich aus dem Budget (Betrag).
  const actualRolled = new Map<string, number>();
  for (const [cat, amt] of input.actualThisMonth) {
    for (const c of ancestry(cat)) actualRolled.set(c, (actualRolled.get(c) ?? 0) + Math.abs(amt));
  }

  // Monatsbudget je Kategorie (+Richtung) und Monat aufsummieren.
  const firstMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const out: ForecastOneOff[] = [];
  for (let m = firstMonth; m.getTime() <= horizonEnd.getTime(); m = addMonths(m, 1)) {
    const mEnd = addMonths(m, 1);
    const mk = monthKey(m);
    const perKey = new Map<string, { cat: string | null; income: boolean; monthly: number }>();
    for (const b of input.budgets) {
      if (b.categoryId && input.transferIds.has(b.categoryId)) continue;
      if (!overlapsMonth(b, m, mEnd)) continue;
      const income = b.kind === "INCOME";
      const k = `${b.categoryId ?? "__none__"}|${income}`;
      const monthly = Math.round(budgetAnnualCents(Math.abs(b.amount), b.period) / 12);
      const prev = perKey.get(k);
      if (prev) prev.monthly += monthly;
      else perKey.set(k, { cat: b.categoryId, income, monthly });
    }

    const firstDay = m.getTime() < tomorrow.getTime() ? tomorrow : m;
    const daysLeft = Math.round((mEnd.getTime() - firstDay.getTime()) / DAY);
    if (daysLeft <= 0) continue;

    const rests = [...perKey.values()].map(({ cat, income, monthly }) => {
      let cover = cat ? (covered.get(`${cat}|${mk}|${income ? "in" : "out"}`) ?? 0) : 0;
      if (cat && mk === curMk) cover += actualRolled.get(cat) ?? 0;
      return { cat, income, rest: Math.max(0, monthly - cover) };
    });
    let pool = uncatInflow.get(mk) ?? 0;
    for (const x of rests.filter((r) => r.income).sort((a, b) => b.rest - a.rest)) {
      const take = Math.min(pool, x.rest);
      x.rest -= take;
      pool -= take;
    }

    for (const { cat, income, rest } of rests) {
      if (rest === 0) continue;
      const daily = Math.floor(rest / daysLeft);
      const remainder = rest - daily * daysLeft;
      for (let i = 0; i < daysLeft; i++) {
        const date = addDays(firstDay, i);
        if (date.getTime() > horizonEnd.getTime()) break;
        const value = daily + (i === daysLeft - 1 ? remainder : 0);
        if (value === 0) continue;
        out.push({ date, amount: income ? value : -value, categoryId: cat });
      }
    }
  }
  return out;
}


// ---------------------------------------------------------------------------
// Szenario-Planposten (ADR-0008)

export interface PlannedDef {
  id: string;
  name: string;
  amount: number; // Cent, vorzeichenbehaftet
  recurrence: Recurrence;
  interval: number;
  startDate: Date;
  endDate: Date | null;
  categoryId: string | null;
}

export interface ScenarioItemDef {
  amount: number; // Cent, vorzeichenbehaftet
  recurrence: Recurrence;
  interval: number;
  startDate: Date;
  endDate: Date | null;
  categoryId: string | null;
  /** Gesetzt = ersetzt diesen Basis-Planposten im Zeitraum [startDate, endDate]. */
  replacesId: string | null;
}

/**
 * Wendet die Planposten eines Szenarios auf die Basis-Planposten an.
 * - Zusätzliche Posten (replacesId leer) erzeugen eigene Termine.
 * - Ersetzende Posten übernehmen die Termine des Basis-Postens und ändern im
 *   Zeitraum [startDate, endDate ?? Ende des Basis-Postens] nur den Betrag.
 * Ergebnis: unveränderte Basis-Posten (wiederkehrend) plus alle betroffenen
 * Termine im Fenster [from, to] als Einmal-Zahlungen.
 */
export function applyScenarioItems(
  planned: PlannedDef[],
  items: ScenarioItemDef[],
  from: Date,
  to: Date,
): { planned: PlannedDef[]; oneOffs: ForecastOneOff[] } {
  if (items.length === 0) return { planned, oneOffs: [] };
  const byId = new Map(planned.map((p) => [p.id, p]));
  const replacing = new Map<string, ScenarioItemDef[]>();
  const oneOffs: ForecastOneOff[] = [];

  for (const it of items) {
    if (it.replacesId) {
      if (!byId.has(it.replacesId)) continue; // Basis existiert nicht (mehr)
      replacing.set(it.replacesId, [...(replacing.get(it.replacesId) ?? []), it]);
    } else {
      for (const date of occurrencesBetween(it, from, to)) {
        oneOffs.push({ date, amount: it.amount, categoryId: it.categoryId });
      }
    }
  }

  for (const [id, reps] of replacing) {
    const p = byId.get(id)!;
    for (const date of occurrencesBetween(p, from, to)) {
      const t = date.getTime();
      const rep = reps.find(
        (r) => t >= startOfDayUTC(r.startDate).getTime() && (!r.endDate || t <= startOfDayUTC(r.endDate).getTime()),
      );
      oneOffs.push({ date, amount: rep ? rep.amount : p.amount, categoryId: rep?.categoryId ?? p.categoryId });
    }
  }

  oneOffs.sort((a, b) => a.date.getTime() - b.date.getTime());
  return { planned: planned.filter((p) => !replacing.has(p.id)), oneOffs };
}

// ---------------------------------------------------------------------------
// Szenario-Budgets (ADR-0009)

export interface BudgetDef extends BudgetLike {
  id: string;
}

export interface ScenarioBudgetDef {
  kind: "INCOME" | "EXPENSE";
  amount: number; // Cent, positiv, je Periode
  period: BudgetPeriod;
  startDate: Date;
  endDate: Date | null;
  categoryId: string | null;
  /** Gesetzt = ersetzt dieses Basis-Budget im Zeitraum [startDate, endDate]. */
  replacesId: string | null;
}

const monthStartOf = (x: Date) => new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1));
/** Letzter Tag des Monats von x (00:00 UTC). */
const monthLastDayOf = (x: Date) => addDays(addMonths(monthStartOf(x), 1), -1);

/**
 * Wendet die Budgets eines Szenarios auf die Basis-Budgets an. Budgets wirken
 * monatsweise, deshalb wird der Zeitraum auf ganze Monate gerundet.
 * - Zusätzliche Budgets (replacesId leer) kommen mit eigenem Zeitraum dazu.
 * - Ersetzende Budgets gelten im Zeitraum [Monat von startDate, Monat von
 *   endDate ?? Ende des Basis-Budgets] mit Art, Kategorie und Rhythmus des
 *   Basis-Budgets; davor und danach gilt das Basis-Budget. Mehrere Ersatz-
 *   Budgets für dasselbe Basis-Budget werden nach Beginn hintereinander gelegt.
 */
export function applyScenarioBudgets(budgets: BudgetDef[], items: ScenarioBudgetDef[]): BudgetLike[] {
  if (items.length === 0) return budgets;
  const byId = new Map(budgets.map((b) => [b.id, b]));
  const replacing = new Map<string, ScenarioBudgetDef[]>();
  const extra: BudgetLike[] = [];
  for (const it of items) {
    if (it.replacesId) {
      if (!byId.has(it.replacesId)) continue; // Basis existiert nicht (mehr)
      replacing.set(it.replacesId, [...(replacing.get(it.replacesId) ?? []), it]);
    } else {
      extra.push({
        kind: it.kind, amount: it.amount, period: it.period, categoryId: it.categoryId,
        startDate: monthStartOf(it.startDate), endDate: it.endDate ? monthLastDayOf(it.endDate) : null,
      });
    }
  }

  const out: BudgetLike[] = [];
  for (const b of budgets) {
    const reps = replacing.get(b.id);
    if (!reps) {
      out.push(b);
      continue;
    }
    const segment = (amount: number, start: Date | null, end: Date | null): BudgetLike => ({
      kind: b.kind, amount, period: b.period, categoryId: b.categoryId, startDate: start, endDate: end,
    });
    const baseEnd = b.endDate ? startOfDayUTC(b.endDate) : null;
    // cursor = erster Tag, ab dem noch nichts belegt ist (null = offen nach vorn).
    let cursor: Date | null = b.startDate ? startOfDayUTC(b.startDate) : null;
    let done = false;
    for (const r of [...reps].sort((x, y) => x.startDate.getTime() - y.startDate.getTime())) {
      if (done) break;
      let from = monthStartOf(r.startDate);
      if (cursor && from.getTime() < cursor.getTime()) from = cursor;
      let to = r.endDate ? monthLastDayOf(r.endDate) : baseEnd;
      if (to && baseEnd && to.getTime() > baseEnd.getTime()) to = baseEnd;
      if (to && to.getTime() < from.getTime()) continue;
      if (!cursor || cursor.getTime() < from.getTime()) out.push(segment(b.amount, cursor, addDays(from, -1)));
      out.push(segment(r.amount, from, to));
      if (!to) done = true;
      else cursor = addDays(to, 1);
    }
    if (!done && (!baseEnd || (cursor && cursor.getTime() <= baseEnd.getTime()))) {
      out.push(segment(b.amount, cursor, b.endDate));
    }
  }
  return [...out, ...extra];
}
