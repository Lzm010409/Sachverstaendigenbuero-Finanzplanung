// Liest die Umsatzsteuer-Voranmeldung, die der Steuerberater dem BWA-PDF beilegt
// (ADR-0012). Jeder Betrag steht im Formular auf derselben Höhe wie seine amtliche
// Kennziffer, deshalb wird nach Position gelesen und nicht nach Textreihenfolge.
// Reine Funktion – das PDF-Auslesen passiert in bwa-import.ts.

export interface TextItem {
  x: number;
  y: number; // von unten gemessen
  text: string;
}

/** Alle Beträge in Cent. */
export interface VatReturnValues {
  /** Umsatzsteuer gesamt. */
  output: number;
  /** Abziehbare Vorsteuer gesamt. */
  input: number;
  /** Abgezogene Sondervorauszahlung (Kennziffer 39, in der Regel nur im Dezember). */
  prepaymentDeducted: number;
  /** Zahlbetrag (Kennziffer 83), negativ = Erstattung. */
  payable: number;
  /** Sondervorauszahlung fürs Folgejahr (Kennziffer 38), falls beigelegt. */
  nextPrepayment: number | null;
}

export type VatReturnResult = { ok: true; value: VatReturnValues } | { ok: false; error: string };

const KZ_MIN_X = 410;
const AMOUNT_MIN_X = 488;
const ROW = 2;
/** Beschriftungen stehen bis zu 6 Punkt über oder unter ihrem Betrag. */
const LABEL = 6;

/** Betrag rechts in der Zeile, die der Höhe y am nächsten liegt: Euro und (falls vorhanden) Cent als eigenes Textstück. */
function amountAt(page: TextItem[], y: number, tolerance: number): number | null {
  const near = page
    .filter((i) => i.x >= AMOUNT_MIN_X && Math.abs(i.y - y) <= tolerance && /^-?[\d.]+$/.test(i.text.trim()))
    .sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y));
  if (near.length === 0) return null;
  const row = near.filter((i) => Math.abs(i.y - near[0].y) < 1).sort((a, b) => a.x - b.x);
  const euros = row[0].text.trim();
  const cents = row.length > 1 && /^\d{2}$/.test(row[1].text.trim()) ? Number(row[1].text) : 0;
  const value = Number(euros.replace(/[-.]/g, "")) * 100 + cents;
  return euros.startsWith("-") ? -value : value;
}

const byLabel = (page: TextItem[], start: string): number | null => {
  const label = page.find((i) => i.text.trim().startsWith(start));
  return label ? amountAt(page, label.y, LABEL) : null;
};

const byKz = (page: TextItem[], kz: string): number | null => {
  const label = page.find((i) => i.text.trim() === kz && i.x >= KZ_MIN_X && i.x < AMOUNT_MIN_X);
  return label ? amountAt(page, label.y, ROW) : null;
};

export function parseVatReturn(pages: TextItem[][], year: number, month: number): VatReturnResult {
  const has = (p: TextItem[], text: string) => p.some((i) => i.text.includes(text));
  const taxPage = pages.find((p) => has(p, "Umsatzsteuer (Summe der Zeilen"));
  const payPage = pages.find((p) => has(p, "Verbleibende Umsatzsteuer-Vorauszahlung"));
  if (!taxPage || !payPage) return { ok: false, error: "Keine Umsatzsteuer-Voranmeldung im PDF gefunden." };

  const period = `${String(year).slice(2)}${String(month).padStart(2, "0")}`;
  if (!payPage.some((i) => i.text.trim() === period)) {
    return { ok: false, error: "Die Voranmeldung im PDF gehört zu einem anderen Monat als die BWA." };
  }
  const output = byLabel(taxPage, "Umsatzsteuer (Summe der Zeilen");
  const beforePrepayment = byLabel(payPage, "Umsatzsteuer-Vorauszahlung/Überschuss");
  const payable = byKz(payPage, "83");
  const prepaymentDeducted = byKz(payPage, "39") ?? 0;
  if (output === null || beforePrepayment === null || payable === null) {
    return { ok: false, error: "Die Beträge der Umsatzsteuer-Voranmeldung wurden nicht gefunden." };
  }
  if (beforePrepayment - prepaymentDeducted !== payable) {
    return { ok: false, error: "Die Umsatzsteuer-Voranmeldung geht nicht auf – bitte den Zahlbetrag von Hand eintragen." };
  }
  const prepaymentPage = pages.find((p) => has(p, "Anmeldung der Sondervorauszahlung"));
  return {
    ok: true,
    value: {
      output,
      input: output - beforePrepayment,
      prepaymentDeducted,
      payable,
      nextPrepayment: prepaymentPage ? byKz(prepaymentPage, "38") : null,
    },
  };
}
