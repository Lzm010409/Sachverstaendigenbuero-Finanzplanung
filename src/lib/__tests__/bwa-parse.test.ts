import { describe, expect, it } from "vitest";
import { parseBwaText } from "../bwa-parse";

// Aufbau wie der DATEV-Kurzbericht (Einnahmen-Ausgaben-BWA), Zahlen erfunden.
const KURZBERICHT = `Berichtsposition Mrz/2027 Jan/2027 -
Mrz/2027
B e t r i e b s e i n n a h m e n
Betriebliche und sonstige Erlöse 30.000,00 90.123,45
Erhaltene Anzahlungen 0,00 0,00
Umsatzsteuer (inkl. USt-Erstattung) 5.700,00 17.123,46
- Zugang Forderungen 0,00 0,00
Betriebseinnahmen 35.700,00 107.246,91
B e t r i e b s a u s g a b e n
Material-/Wareneinkauf 0,00 0,00
Fremdleistungen 100,00 300,00
Personalkosten 2.500,00 7.500,00
Abschreibungen 1.000,00 3.000,00
sonstige 4.000,00 12.000,00
Vorsteuer (inkl. USt-Zahlung) 5.000,00 15.000,00
- Zugang Verbindlichkeiten 0,00 -1.234,56
Betriebsausgaben 12.600,00 36.565,44
Vorläufiges betriebswirtschaftliches
Ergebnis der Einnahmen-Ausgaben-BWA 23.100,00 70.681,47
Umsatzrentabilität in %
Betriebseinnahmen 32.579 71.198 107.247
Betriebsausgaben 8.924 28.035 36.565`;

describe("parseBwaText", () => {
  it("liest Monat, Jahr und die kumulierten Werte", () => {
    expect(parseBwaText(KURZBERICHT)).toEqual({
      ok: true,
      value: {
        year: 2027,
        month: 3,
        incomeYtd: 107_246_91,
        expensesYtd: 36_565_44,
        resultYtd: 70_681_47,
        afaYtd: 3_000_00,
      },
    });
  });

  it("negatives Ergebnis", () => {
    const t = KURZBERICHT
      .replace("Betriebsausgaben 12.600,00 36.565,44", "Betriebsausgaben 12.600,00 108.481,41")
      .replace("Ergebnis der Einnahmen-Ausgaben-BWA 23.100,00 70.681,47", "Ergebnis der Einnahmen-Ausgaben-BWA -2.000,00 -1.234,50");
    const r = parseBwaText(t);
    expect(r.ok && r.value.resultYtd).toBe(-1_234_50);
  });

  it("Dezember-Bericht", () => {
    const t = KURZBERICHT.replace("Berichtsposition Mrz/2027", "Berichtsposition Dez/2026");
    const r = parseBwaText(t);
    expect(r.ok && [r.value.year, r.value.month]).toEqual([2026, 12]);
  });

  it("gescannte PDFs ohne Text → verständlicher Fehler", () => {
    expect(parseBwaText("")).toEqual({ ok: false, error: expect.stringContaining("keinen lesbaren Text") });
  });

  it("anderer Bericht → Fehler statt falscher Werte", () => {
    const r = parseBwaText("Summen- und Saldenliste Jan/2027 Konto 1200 1.000,00");
    expect(r.ok).toBe(false);
  });

  it("Prüfsumme: Einnahmen − Ausgaben muss das Ergebnis ergeben", () => {
    const t = KURZBERICHT.replace("Betriebsausgaben 12.600,00 36.565,44", "Betriebsausgaben 12.600,00 36.000,00");
    const r = parseBwaText(t);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("passen nicht zusammen") });
  });
});
