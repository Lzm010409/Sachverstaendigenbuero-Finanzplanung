// Liest den DATEV-Kurzbericht "Einnahmen-Ausgaben-BWA" (Text aus dem PDF) aus
// (ADR-0010). Verwendet werden nur die kumulierten Werte (zweite Zahlenspalte).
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

export type BwaParseResult = { ok: true; value: BwaValues } | { ok: false; error: string };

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

/** Zweite Zahl (kumuliert) hinter einer Zeilenbeschriftung. */
function cumulative(text: string, label: string): number | null {
  const re = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&")}\\s+${NUM}\\s+${NUM}\\s*$`, "m");
  const m = text.match(re);
  return m ? toCents(m[2]) : null;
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

  const incomeYtd = cumulative(text, "Betriebseinnahmen");
  const expensesYtd = cumulative(text, "Betriebsausgaben");
  const resultYtd = cumulative(text, "Ergebnis der Einnahmen-Ausgaben-BWA");
  const afaYtd = cumulative(text, "Abschreibungen");
  if (incomeYtd === null || expensesYtd === null || resultYtd === null) {
    return { ok: false, error: "Betriebseinnahmen, Betriebsausgaben oder Ergebnis nicht gefunden. Bitte die Werte von Hand eintragen." };
  }
  if (Math.abs(incomeYtd - expensesYtd - resultYtd) > 2) {
    return { ok: false, error: "Einnahmen, Ausgaben und Ergebnis passen nicht zusammen – bitte die Werte prüfen und von Hand eintragen." };
  }
  return { ok: true, value: { year, month, incomeYtd, expensesYtd, resultYtd, afaYtd: afaYtd ?? 0 } };
}
