// Echte Zahl- und Rechnungsdaten aus sevDesk für bereits bezahlte Forderungen.
// Der Abgleich bemerkt eine Zahlung oft erst Tage später; für Zahlungsverzug und
// DSO zählt aber das Zahldatum aus sevDesk, nicht der Tag des Abgleichs.

export interface PaidInvoiceDates {
  externalId: string;
  issueDate: Date | null;
  paidDate: Date | null;
}

interface ItemDates {
  id: string;
  source: string | null;
  externalId: string | null;
  paid: boolean;
  paidDate: Date | null;
  issueDate: Date | null;
}

/** Nur die Posten, deren Daten von sevDesk abweichen. */
export function paymentDateUpdates(
  items: ItemDates[],
  invoices: PaidInvoiceDates[],
): { id: string; paidDate: Date | null; issueDate: Date | null }[] {
  const byId = new Map(invoices.map((i) => [i.externalId, i]));
  const out: { id: string; paidDate: Date | null; issueDate: Date | null }[] = [];
  for (const item of items) {
    if (!item.paid || item.source !== "sevdesk-invoice" || !item.externalId) continue;
    const inv = byId.get(item.externalId);
    if (!inv) continue;
    const paidDate = inv.paidDate ?? item.paidDate;
    const issueDate = inv.issueDate ?? item.issueDate;
    if (paidDate?.getTime() === item.paidDate?.getTime() && issueDate?.getTime() === item.issueDate?.getTime()) continue;
    out.push({ id: item.id, paidDate, issueDate });
  }
  return out;
}
