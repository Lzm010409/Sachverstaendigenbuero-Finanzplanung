import { describe, expect, it } from "vitest";
import { paymentDateUpdates } from "../open-item-payments";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const rechnung = (id: string, paidDate: Date | null, issueDate: Date | null = null) => ({
  id: `db-${id}`, source: "sevdesk-invoice", externalId: id, paid: true, paidDate, issueDate,
});

describe("paymentDateUpdates", () => {
  const ausSevdesk = [{ externalId: "1", issueDate: d("2026-10-01"), paidDate: d("2026-10-25") }];

  it("ersetzt den Tag des Abgleichs durch das echte Zahldatum und ergänzt das Rechnungsdatum", () => {
    expect(paymentDateUpdates([rechnung("1", new Date("2026-11-30T04:00:12Z"))], ausSevdesk)).toEqual([
      { id: "db-1", paidDate: d("2026-10-25"), issueDate: d("2026-10-01") },
    ]);
  });
  it("schreibt nichts, wenn schon alles stimmt", () => {
    expect(paymentDateUpdates([rechnung("1", d("2026-10-25"), d("2026-10-01"))], ausSevdesk)).toEqual([]);
  });
  it("ohne Zahldatum in sevDesk bleibt das vorhandene Datum stehen", () => {
    const vorhanden = new Date("2026-11-30T04:00:12Z");
    expect(paymentDateUpdates([rechnung("1", vorhanden)], [{ externalId: "1", issueDate: d("2026-10-01"), paidDate: null }])).toEqual([
      { id: "db-1", paidDate: vorhanden, issueDate: d("2026-10-01") },
    ]);
  });
  it("offene Posten, Belege und unbekannte Rechnungen bleiben unberührt", () => {
    expect(
      paymentDateUpdates(
        [{ ...rechnung("1", null), paid: false }, { ...rechnung("1", d("2026-11-30")), source: "sevdesk-voucher" }, rechnung("2", d("2026-11-30"))],
        ausSevdesk,
      ),
    ).toEqual([]);
  });
});
