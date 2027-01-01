// Liest den DATEV-Kurzbericht "Einnahmen-Ausgaben-BWA" (Text aus dem PDF) aus
// (ADR-0010). Gerechnet wird mit den kumulierten Werten (zweite Zahlenspalte); alle
// Zeilen werden zusätzlich aufbewahrt, damit man sie mit dem PDF vergleichen kann.
// Reine Funktion – das PDF-Auslesen passiert in bwa-import.ts.

export interface BwaValues {
  year: number;
  month: number;
  /** Alle Beträge in Cent, kumuliert ab Januar. */
  incomeYtd: number;
  expensesYtd: number;
  resultYtd: number;
  afaYtd: number;
}

/** Zeile des Berichts mit Monats- und aufgelaufenem Wert (Cent). */
export interface BwaRow {
  label: string;
  month: number;
  ytd: number;
}

export type BwaParseResult = { ok: true; value: BwaValues & { rows: BwaRow[] } } | { ok: false; error: string };

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mrz: 3, mär: 3, apr: 4, mai: 5, jun: 6, jul: 7, aug: 8, sep: 9, okt: 10, nov: 11, dez: 12,
};

const NUM = String.raw`(-?[\d.]+,\d{2})`;

/** "1.234,56" → 123456 (Cent). */
function toCents(s: string): number {
  const negative = s.startsWith("-");
  const [euros, cents] = s.replace("-", "").split(",");
  const value = Number(euros.replace(/\./g, "")) * 100 + Number(cents);
  return negative ? -value : value;
}

const INCOME = "Betriebseinnahmen";
const EXPENSES = "Betriebsausgaben";
const RESULT = "Ergebnis der Einnahmen-Ausgaben-BWA";

/** Alle Zeilen „Beschriftung Monatswert kumuliert“ bis zum Ergebnis, in der Reihenfolge des Berichts. */
function readRows(text: string): BwaRow[] {
  const rows: BwaRow[] = [];
  for (const m of text.matchAll(new RegExp(`^(\\S.*?)\\s+${NUM}\\s+${NUM}\\s*$`, "gm"))) {
    rows.push({ label: m[1], month: toCents(m[2]), ytd: toCents(m[3]) });
    if (m[1] === RESULT) break;
  }
  return rows;
}

/** Ergeben die Einzelzeilen die Summenzeile? Zeilen mit „- “ werden abgezogen. */
function sumsUp(rows: BwaRow[], from: number, totalIndex: number): boolean {
  const parts = rows.slice(from, totalIndex);
  const sum = (k: "month" | "ytd") => parts.reduce((s, r) => s + (r.label.startsWith("- ") ? -r[k] : r[k]), 0);
  const total = rows[totalIndex];
  return Math.abs(sum("month") - total.month) <= 2 && Math.abs(sum("ytd") - total.ytd) <= 2;
}

export function parseBwaText(text: string): BwaParseResult {
  if (!text || text.replace(/\s/g, "").length < 50) {
    return { ok: false, error: "Das PDF enthält keinen lesbaren Text (vermutlich ein Scan). Bitte die Werte von Hand eintragen." };
  }
  const period = text.match(/Berichtsposition\s+([A-Za-zä]{3})\/(\d{4})/);
  if (!period || !text.includes("Einnahmen-Ausgaben-BWA")) {
    return { ok: false, error: "Kein Kurzbericht der Einnahmen-Ausgaben-BWA erkannt. Bitte den „Betriebswirtschaftlichen Kurzbericht“ hochladen." };
  }
  const month = MONTHS[period[1].toLowerCase()];
  const year = Number(period[2]);
  if (!month) return { ok: false, error: `Monat „${period[1]}“ nicht erkannt.` };

  const rows = readRows(text);
  const index = (label: string) => rows.findIndex((r) => r.label === label);
  const [iIncome, iExpenses, iResult] = [index(INCOME), index(EXPENSES), index(RESULT)];
  if (iIncome < 0 || iExpenses < iIncome || iResult < iExpenses) {
    return { ok: false, error: "Betriebseinnahmen, Betriebsausgaben oder Ergebnis nicht gefunden. Bitte die Werte von Hand eintragen." };
  }
  const [incomeYtd, expensesYtd, resultYtd] = [rows[iIncome].ytd, rows[iExpenses].ytd, rows[iResult].ytd];
  const afaYtd = rows.find((r) => r.label === "Abschreibungen")?.ytd ?? 0;
  if (Math.abs(incomeYtd - expensesYtd - resultYtd) > 2) {
    return { ok: false, error: "Einnahmen, Ausgaben und Ergebnis passen nicht zusammen – bitte die Werte prüfen und von Hand eintragen." };
  }
  if (!sumsUp(rows, 0, iIncome) || !sumsUp(rows, iIncome + 1, iExpenses)) {
    return { ok: false, error: "Die Einzelzeilen der BWA ergeben nicht die Summen – bitte die Werte prüfen und von Hand eintragen." };
  }
  return { ok: true, value: { year, month, incomeYtd, expensesYtd, resultYtd, afaYtd, rows } };
}
