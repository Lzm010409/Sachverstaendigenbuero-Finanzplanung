import { describe, expect, it } from "vitest";
import { parseVatReturn, type TextItem } from "../vat-return-parse";

// Aufbau wie das DATEV-Formular (Kennziffer links, Betrag in Euro und Cent rechts), Zahlen erfunden.
const t = (y: number, x: number, text: string): TextItem => ({ x, y, text });
const seite2 = (ust: [string, string]): TextItem[] => [
  t(208, 53, "Umsatzsteuer (Summe der Zeilen 13 bis 18 und 25 bis 32)"), t(211, 492, ust[0]), t(211, 525, ust[1]),
  t(142, 419, "66"), t(142, 500, "498"), t(142, 525, "58"),
];
const seite3 = (o: { vor: [string, string]; rest: [string, string]; abzug?: [string, string]; zeitraum: string }): TextItem[] => [
  t(818, 202, o.zeitraum),
  t(532, 66, "Umsatzsteuer-Vorauszahlung/Überschuss"), t(527, 506, o.vor[0]), t(527, 539, o.vor[1]),
  t(496, 434, "39"), ...(o.abzug ? [t(496, 506, o.abzug[0]), t(496, 539, o.abzug[1])] : []),
  t(477, 66, "Verbleibende Umsatzsteuer-Vorauszahlung"),
  t(454, 434, "83"), t(454, 506, o.rest[0]), t(454, 539, o.rest[1]),
  t(274, 491, "29"), t(168, 166, "500"),
];
const sonder = (betrag: string): TextItem[] => [
  t(600, 66, "Anmeldung der Sondervorauszahlung"), t(341, 461, "38"), t(341, 531, betrag), t(401, 491, "10"),
];

describe("parseVatReturn", () => {
  it("liest Steuer, Vorsteuer und Zahlbetrag", () => {
    const r = parseVatReturn([seite2(["8.412", "50"]), seite3({ vor: ["7.912", "30"], rest: ["7.912", "30"], zeitraum: "2711" })], 2027, 11);
    expect(r).toEqual({ ok: true, value: { output: 841250, input: 50020, prepaymentDeducted: 0, payable: 791230, nextPrepayment: null } });
  });

  it("Dezember: zieht die Sondervorauszahlung ab, Erstattung negativ, nächste Sondervorauszahlung", () => {
    const r = parseVatReturn(
      [seite2(["4.000", "00"]), seite3({ vor: ["3.000", "50"], abzug: ["3.500", "00"], rest: ["-499", "50"], zeitraum: "2712" }), sonder("4.200")],
      2027, 12,
    );
    expect(r).toEqual({ ok: true, value: { output: 400000, input: 99950, prepaymentDeducted: 350000, payable: -49950, nextPrepayment: 420000 } });
  });

  it("lehnt ab, wenn die Rechnung im Formular nicht aufgeht", () => {
    const r = parseVatReturn([seite2(["8.412", "50"]), seite3({ vor: ["7.912", "30"], rest: ["7.192", "30"], zeitraum: "2711" })], 2027, 11);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("geht nicht auf") });
  });

  it("lehnt ab, wenn die Voranmeldung zu einem anderen Monat gehört", () => {
    const r = parseVatReturn([seite2(["8.412", "50"]), seite3({ vor: ["7.912", "30"], rest: ["7.912", "30"], zeitraum: "2710" })], 2027, 11);
    expect(r).toEqual({ ok: false, error: expect.stringContaining("anderen Monat") });
  });

  it("ohne Voranmeldung im PDF: Hinweis statt Wert", () => {
    expect(parseVatReturn([[t(700, 60, "Betriebswirtschaftlicher Kurzbericht")]], 2027, 11)).toEqual({ ok: false, error: expect.stringContaining("Keine Umsatzsteuer-Voranmeldung") });
  });
});
