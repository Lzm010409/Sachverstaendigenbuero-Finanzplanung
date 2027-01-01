import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchInvoices,
  fetchOpenInvoices,
  fetchOpenVouchers,
  fetchTransactions,
  fetchVatEntries,
  mapTransaction,
} from "../sevdesk";
import { isoDate } from "../dates";

function mockSevObjects(objects: Record<string, unknown>[]) {
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify({ objects }), { status: 200 }),
  ));
}

describe("sevDesk mapTransaction", () => {
  it("mappt einen Ausgabe-Umsatz", () => {
    const m = mapTransaction({
      id: "555",
      amount: "-84.46",
      valueDate: "2026-07-16T00:00:00+02:00",
      payeePayerName: "Tankstelle",
      paymtPurpose: "Diesel",
    })!;
    expect(m.externalId).toBe("555");
    expect(m.amountCents).toBe(-8446);
    expect(m.counterparty).toBe("Tankstelle");
    expect(m.purpose).toBe("Diesel");
    expect(isoDate(m.date)).toBe("2026-07-16");
  });

  it("mappt einen Einnahme-Umsatz und komma-Betrag", () => {
    const m = mapTransaction({ id: "9", amount: "1729,78", valueDate: "2026-07-20T00:00:00+02:00" })!;
    expect(m.amountCents).toBe(172978);
    expect(m.counterparty).toBe("");
  });

  it("liefert null ohne id oder ohne lesbaren Betrag/Datum", () => {
    expect(mapTransaction({ amount: "10", valueDate: "2026-01-01" })).toBeNull();
    expect(mapTransaction({ id: "1", amount: "abc", valueDate: "2026-01-01" })).toBeNull();
    expect(mapTransaction({ id: "1", amount: "10" })).toBeNull();
  });
});

describe("sevDesk Zahldaten", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("bezahlte Rechnungen kommen mit echtem Zahl- und Rechnungsdatum, offene mit Rechnungsdatum", async () => {
    mockSevObjects([
      { id: "1", status: "1000", sumGross: "100.00", paidAmount: 100, invoiceDate: "2026-10-01T00:00:00+02:00", payDate: "2026-10-25T00:00:00+02:00", timeToPay: "14" },
      { id: "2", status: "200", sumGross: "50.00", paidAmount: 0, invoiceDate: "2026-12-01T00:00:00+01:00", timeToPay: "14" },
      { id: "3", status: "100", sumGross: "70.00", invoiceDate: "2026-12-01T00:00:00+01:00" }, // Entwurf
      { id: "4", status: "1000", sumGross: "80.00", paidAmount: 80, invoiceDate: "2026-10-01T00:00:00+02:00", payDate: null },
    ]);
    const r = await fetchInvoices("t");
    expect(r.paid.map((p) => [p.externalId, isoDate(p.issueDate!), p.paidDate && isoDate(p.paidDate)])).toEqual([
      ["1", "2026-10-01", "2026-10-25"],
      ["4", "2026-10-01", null],
    ]);
    expect(r.open.map((o) => [o.externalId, isoDate(o.issueDate!), isoDate(o.dueDate)])).toEqual([["2", "2026-12-01", "2026-12-15"]]);
  });
});

describe("sevDesk offene Posten", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("Rechnung: Status 1000 (bezahlt) wird nicht als offen geführt", async () => {
    mockSevObjects([
      { id: "1", status: "1000", sumGross: "100.00", paidAmount: 100, invoiceDate: "2024-01-01T00:00:00+01:00", timeToPay: "14" },
    ]);
    expect(await fetchOpenInvoices("t")).toHaveLength(0);
  });

  it("Rechnung: 0,01-€-Restbetrag (Rundung) gilt als bezahlt", async () => {
    mockSevObjects([
      { id: "2", status: "750", sumGross: "100.00", paidAmount: 99.99, invoiceDate: "2024-01-01T00:00:00+01:00", timeToPay: "14" },
    ]);
    expect(await fetchOpenInvoices("t")).toHaveLength(0);
  });

  it("Rechnung: offener Posten – Fälligkeit = Rechnungsdatum + timeToPay", async () => {
    mockSevObjects([
      { id: "3", status: "200", sumGross: "119.00", paidAmount: 0, invoiceDate: "2026-03-01T00:00:00+01:00", timeToPay: "30", payDate: null },
    ]);
    const items = await fetchOpenInvoices("t");
    expect(items).toHaveLength(1);
    expect(items[0].amountCents).toBe(11900);
    expect(isoDate(items[0].dueDate)).toBe("2026-03-31");
  });

  it("Beleg: Status 1000 wird übersprungen, Status 100 mit paymentDeadline bleibt", async () => {
    mockSevObjects([
      { id: "10", status: "1000", sumGross: "56.08", paidAmount: 56.08, voucherDate: "2026-01-01T00:00:00+01:00", creditDebit: "C", paymentDeadline: "2026-02-01T00:00:00+01:00" },
      { id: "11", status: "100", sumGross: "200.00", paidAmount: 0, voucherDate: "2026-01-01T00:00:00+01:00", creditDebit: "C", paymentDeadline: "2026-02-15T00:00:00+01:00" },
    ]);
    const items = await fetchOpenVouchers("t");
    expect(items).toHaveLength(1);
    expect(items[0].externalId).toBe("11");
    expect(isoDate(items[0].dueDate)).toBe("2026-02-15");
  });

  it("Beleg: creditDebit C = Ausgabe → Verbindlichkeit, D = Einnahme → Forderung", async () => {
    mockSevObjects([
      { id: "20", status: "100", sumGross: "119.00", paidAmount: 0, voucherDate: "2026-01-01T00:00:00+01:00", creditDebit: "C", paymentDeadline: "2026-01-31T00:00:00+01:00" },
      { id: "21", status: "100", sumGross: "500.00", paidAmount: 0, voucherDate: "2026-01-01T00:00:00+01:00", creditDebit: "D", paymentDeadline: "2026-01-31T00:00:00+01:00" },
    ]);
    const items = await fetchOpenVouchers("t");
    const byId = Object.fromEntries(items.map((i) => [i.externalId, i.kind]));
    expect(byId["20"]).toBe("PAYABLE");
    expect(byId["21"]).toBe("RECEIVABLE");
  });
});

describe("sevDesk seitenweises Laden (mehr als 1000 Objekte)", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Bildet sevDesk nach: höchstens 1000 Objekte je Abruf, Fortsetzung über offset.
  function mockSeiten(alle: Record<string, unknown>[]) {
    const aufrufe: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      aufrufe.push(url);
      const q = new URL(url).searchParams;
      const limit = Math.min(1000, Number(q.get("limit") ?? 100));
      const offset = Number(q.get("offset") ?? 0);
      return new Response(JSON.stringify({ objects: alle.slice(offset, offset + limit) }), { status: 200 });
    }));
    return aufrufe;
  }

  const bezahlt = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: String(i + 1), status: "1000", sumGross: "100", sumTax: "19", invoiceDate: "2026-01-10", voucherDate: "2026-01-10",
    }));

  it("findet eine offene Rechnung hinter den ersten 1000 Rechnungen", async () => {
    const aufrufe = mockSeiten([
      ...bezahlt(1200),
      { id: "9001", status: "200", sumGross: "500", invoiceNumber: "ALT-1", invoiceDate: "2023-05-01", timeToPay: "14" },
    ]);
    const items = await fetchOpenInvoices("t");
    expect(items.map((i) => i.reference)).toEqual(["ALT-1"]);
    expect(aufrufe).toHaveLength(2);
    expect(aufrufe[0]).toContain("embed=contact&limit=1000&offset=0");
  });

  it("findet einen offenen Beleg hinter den ersten 1000 Belegen", async () => {
    mockSeiten([
      ...bezahlt(1000),
      { id: "9002", status: "100", sumGross: "80", creditDebit: "C", voucherNumber: "B-1", voucherDate: "2026-02-01" },
    ]);
    expect((await fetchOpenVouchers("t")).map((i) => i.reference)).toEqual(["B-1"]);
  });

  it("zählt die Umsatzsteuer aller Seiten", async () => {
    mockSeiten(bezahlt(1500));
    const v = await fetchVatEntries("t");
    expect(v.invoiceCount).toBe(1500);
    expect(v.outputByMonth["2026-01"]).toBe(1500 * 1900);
  });

  it("zählt doppelt gelieferte Objekte nur einmal", async () => {
    // Kommt während des Abrufs ein Umsatz hinzu, verschiebt sich die Seitengrenze.
    const umsatz = (i: number) => ({ id: String(i), amount: "1", valueDate: "2026-01-10" });
    const alle = Array.from({ length: 1000 }, (_, i) => umsatz(i + 1));
    mockSeiten([...alle, umsatz(1000), umsatz(1001)]);
    expect(await fetchTransactions("t", "1")).toHaveLength(1001);
  });
});
