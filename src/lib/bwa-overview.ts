// Übersicht der ausgelesenen BWA-Werte je Jahr (ADR-0012) – zum Abgleich mit dem PDF.
import type { BwaRow } from "./bwa-parse";

export interface BwaReportLike {
  year: number;
  month: number;
  incomeYtd: number;
  expensesYtd: number;
  resultYtd: number;
  afaYtd: number;
  source: string;
  vatPayable: number | null;
  rows: BwaRow[] | null;
}

export interface BwaOverviewRow {
  month: number;
  /** ok · geaendert = früherer Monat wurde nachträglich geändert · fehlt = kein Bericht. */
  status: "ok" | "geaendert" | "fehlt";
  /** Monatswerte (Cent); null = ohne Einzelzeilen und ohne Vormonat nicht bestimmbar. */
  income: number | null;
  expenses: number | null;
  result: number | null;
  /** Nachträgliche Änderung früherer Monate am Ergebnis (Cent). */
  correction: number;
  incomeYtd: number | null;
  expensesYtd: number | null;
  resultYtd: number | null;
  report: BwaReportLike | null;
}

export function buildBwaOverview(year: number, reports: BwaReportLike[]): BwaOverviewRow[] {
  const byMonth = new Map(reports.filter((r) => r.year === year).map((r) => [r.month, r]));
  const last = Math.max(0, ...byMonth.keys());
  const out: BwaOverviewRow[] = [];
  // Der Dezemberbericht enthält das ganze Jahr; davor liegende Lücken stören dann nicht.
  const first = last === 12 ? Math.min(...byMonth.keys()) : 1;
  for (let month = first; month <= last; month++) {
    const r = byMonth.get(month);
    if (!r) {
      out.push({ month, status: "fehlt", income: null, expenses: null, result: null, correction: 0, incomeYtd: null, expensesYtd: null, resultYtd: null, report: null });
      continue;
    }
    const prev = month === 1 ? { incomeYtd: 0, expensesYtd: 0, resultYtd: 0 } : byMonth.get(month - 1);
    const value = (label: string, ytd: number, prevYtd: number | undefined) =>
      r.rows?.find((z) => z.label === label)?.month ?? (prevYtd === undefined ? null : ytd - prevYtd);
    const income = value("Betriebseinnahmen", r.incomeYtd, prev?.incomeYtd);
    const expenses = value("Betriebsausgaben", r.expensesYtd, prev?.expensesYtd);
    const result = income !== null && expenses !== null ? income - expenses : null;
    const correction = prev && result !== null ? r.resultYtd - prev.resultYtd - result : 0;
    out.push({
      month, status: correction !== 0 ? "geaendert" : "ok", income, expenses, result, correction,
      incomeYtd: r.incomeYtd, expensesYtd: r.expensesYtd, resultYtd: r.resultYtd, report: r,
    });
  }
  return out;
}
