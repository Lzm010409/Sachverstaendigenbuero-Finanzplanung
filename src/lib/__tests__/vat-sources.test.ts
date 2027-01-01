import { describe, expect, it } from "vitest";
import { findVatPayment, nextVatPrepayment, resolveVatPeriod } from "../vat-sources";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const nov = { periodStart: d("2026-11-01"), periodEnd: d("2026-12-01"), dueDate: d("2027-01-10") };
const melde = (year: number, month: number, payable: number, prepaymentDeducted = 0, nextPrepayment: number | null = null) => ({
  year, month, payable, prepaymentDeducted, nextPrepayment, output: payable + 1000_00, input: 1000_00,
});

describe("findVatPayment", () => {
  const umsatz = (tag: string, amount: number) => ({ date: d(tag), amount });
  it("findet die Abbuchung mit genau diesem Betrag nach Ende des Zeitraums", () => {
    expect(findVatPayment([7000_12], nov, [umsatz("2027-01-15", -7000_12)])).toEqual(d("2027-01-15"));
  });
  it("anderer Betrag, Eingang oder falsche Zeit zählen nicht", () => {
    expect(findVatPayment([7000_12], nov, [umsatz("2027-01-15", -7000_13), umsatz("2027-01-15", 7000_12), umsatz("2026-11-20", -7000_12), umsatz("2027-03-20", -7000_12)])).toBeNull();
  });
});

describe("resolveVatPeriod", () => {
  const basis = { period: nov, today: d("2027-01-01"), fallback: { output: 6000_00, input: 1500_00 }, returns: [] as ReturnType<typeof melde>[], transactions: [] as { date: Date; amount: number }[] };

  it("Voranmeldung geht immer vor", () => {
    const r = resolveVatPeriod({ ...basis, returns: [melde(2026, 11, 7000_00)] });
    expect([r.source, r.payable, r.paid, r.paidOn]).toEqual(["voranmeldung", 7000_00, false, null]);
  });
  it("bezahlt erst, wenn die Zahlung auf dem Konto steht – nicht schon nach Fälligkeit", () => {
    const today = d("2027-01-20");
    expect(resolveVatPeriod({ ...basis, today, returns: [melde(2026, 11, 7000_00)] }).paid).toBe(false);
    const r = resolveVatPeriod({ ...basis, today, returns: [melde(2026, 11, 7000_00)], transactions: [{ date: d("2027-01-15"), amount: -7000_00 }] });
    expect([r.paid, r.paidOn]).toEqual([true, d("2027-01-15")]);
  });
  it("eine Erstattung ist nichts, was noch zu zahlen wäre", () => {
    expect(resolveVatPeriod({ ...basis, returns: [melde(2026, 11, -500_00)] }).paid).toBe(true);
  });
  it("ohne Voranmeldung: abgelaufener Monat mindestens wie der Schnitt der letzten drei", () => {
    const returns = [melde(2026, 8, 5000_00), melde(2026, 9, 8000_00), melde(2026, 10, 6500_00), melde(2026, 7, 99_00)];
    const r = resolveVatPeriod({ ...basis, returns });
    expect([r.source, r.payable, r.averaged]).toEqual(["schaetzung", 6500_00, true]);
    expect(resolveVatPeriod({ ...basis, returns, fallback: { output: 9000_00, input: 0 } }).payable).toBe(9000_00);
  });
  it("Dezember ohne Voranmeldung: bekannte Sondervorauszahlung wird abgezogen", () => {
    const dez = { periodStart: d("2026-12-01"), periodEnd: d("2027-01-01"), dueDate: d("2027-02-10") };
    const r = resolveVatPeriod({ ...basis, period: dez, returns: [melde(2025, 12, -500_00, 4000_00, 4400_00)] });
    expect([r.payable, r.prepaymentDeducted]).toEqual([4500_00 - 4400_00, 4400_00]);
  });
  it("Dezember: erkennt auch die gemeinsame Abbuchung mit der neuen Sondervorauszahlung", () => {
    const dez = { periodStart: d("2026-12-01"), periodEnd: d("2027-01-01"), dueDate: d("2027-02-10") };
    const r = resolveVatPeriod({ ...basis, today: d("2027-03-01"), period: dez, returns: [melde(2026, 12, 400_00, 4400_00, 6000_00)], transactions: [{ date: d("2027-02-12"), amount: -6400_00 }] });
    expect(r.paidOn).toEqual(d("2027-02-12"));
  });
  it("laufender Monat bleibt beim bisherigen Stand aus sevDesk", () => {
    const r = resolveVatPeriod({ ...basis, today: d("2026-11-10"), returns: [melde(2026, 10, 6500_00)] });
    expect(r.payable).toBe(4500_00);
  });
});

describe("nextVatPrepayment", () => {
  const jahr = Array.from({ length: 11 }, (_, i) => melde(2026, i + 1, 5500_00));
  const basis = { year: 2026, decemberBeforeDeduction: 5500_00, returns: jahr, transactions: [] as { date: Date; amount: number }[], today: d("2027-01-05"), dueDate: d("2027-02-10") };

  it("schätzt ein Elftel der Vorauszahlungen des Jahres", () => {
    expect(nextVatPrepayment(basis)).toEqual({ year: 2027, amount: 6000_00, dueDate: d("2027-02-10"), source: "schaetzung", paid: false });
  });
  it("fehlende Monate zählen mit dem Schnitt der bekannten", () => {
    expect(nextVatPrepayment({ ...basis, returns: jahr.slice(0, 4) })?.amount).toBe(6000_00);
  });
  it("der Antrag des Steuerberaters geht vor; bezahlt erst mit Abbuchung", () => {
    const returns = [...jahr, melde(2026, 12, 900_00, 4400_00, 5900_00)];
    expect(nextVatPrepayment({ ...basis, returns })).toMatchObject({ amount: 5900_00, source: "voranmeldung", paid: false });
    expect(nextVatPrepayment({ ...basis, returns, transactions: [{ date: d("2027-02-12"), amount: -6800_00 }] })?.paid).toBe(true);
  });
  it("mit zu wenigen Voranmeldungen keine Schätzung", () => {
    expect(nextVatPrepayment({ ...basis, returns: jahr.slice(0, 2) })).toBeNull();
  });
});
