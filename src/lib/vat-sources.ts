// Umsatzsteuer je Monat aus der verlässlichsten Quelle (ADR-0012):
// 1. Voranmeldung des Steuerberaters (aus dem BWA-PDF),
// 2. sonst Schätzung aus sevDesk, für abgelaufene Monate vorsichtig nach oben
//    begrenzt durch den Schnitt der letzten drei Voranmeldungen.
// Das Konto liefert keine Beträge, sondern nur die Kontrolle „ist bezahlt“.

const DAY = 86_400_000;
/** So lange nach der Fälligkeit wird die Abbuchung noch gesucht. */
const SEARCH_DAYS = 45;
const AVERAGE_OF = 3;

export interface VatReturn {
  year: number;
  month: number;
  payable: number;
  prepaymentDeducted: number;
  nextPrepayment: number | null;
  output: number | null;
  input: number | null;
}

interface Period {
  periodStart: Date;
  periodEnd: Date; // exklusiv
  dueDate: Date;
}

interface Booking {
  date: Date;
  amount: number; // Cent, Abbuchung negativ
}

export interface ResolvedVat {
  source: "voranmeldung" | "schaetzung";
  output: number;
  input: number;
  prepaymentDeducted: number;
  payable: number;
  paid: boolean;
  /** true = Schnitt der letzten drei Voranmeldungen statt des niedrigeren Werts aus sevDesk. */
  averaged: boolean;
  /** Tag der gefundenen Abbuchung; null = keine gefunden. */
  paidOn: Date | null;
}

/** Abbuchung mit genau einem der Beträge zwischen Ende des Zeitraums und 45 Tagen nach Fälligkeit. */
export function findVatPayment(amounts: number[], period: Pick<Period, "periodEnd" | "dueDate">, bookings: Booking[]): Date | null {
  const until = period.dueDate.getTime() + SEARCH_DAYS * DAY;
  const hit = bookings.find(
    (b) => b.amount < 0 && amounts.includes(-b.amount) && b.date.getTime() >= period.periodEnd.getTime() && b.date.getTime() <= until,
  );
  return hit?.date ?? null;
}

export function resolveVatPeriod(i: {
  period: Period;
  today: Date;
  returns: VatReturn[];
  /** Bisheriger Stand aus sevDesk bzw. aus den Umsätzen. */
  fallback: { output: number; input: number };
  transactions: Booking[];
}): ResolvedVat {
  const year = i.period.periodStart.getUTCFullYear();
  const month = i.period.periodStart.getUTCMonth() + 1;
  const filed = i.returns.find((r) => r.year === year && r.month === month);
  if (filed) {
    const amounts = [filed.payable, ...(filed.nextPrepayment ? [filed.payable + filed.nextPrepayment] : [])];
    const paidOn = filed.payable > 0 ? findVatPayment(amounts, i.period, i.transactions) : null;
    return {
      source: "voranmeldung",
      averaged: false,
      output: filed.output ?? i.fallback.output,
      input: filed.input ?? i.fallback.input,
      prepaymentDeducted: filed.prepaymentDeducted,
      payable: filed.payable,
      paid: filed.payable <= 0 || paidOn !== null,
      paidOn,
    };
  }

  const { output, input } = i.fallback;
  let payable = output - input;
  let prepaymentDeducted = 0;
  let averaged = false;
  if (i.period.periodEnd.getTime() <= i.today.getTime()) {
    const key = (r: { year: number; month: number }) => r.year * 12 + r.month;
    const recent = i.returns
      .filter((r) => key(r) < key({ year, month }))
      .sort((a, b) => key(b) - key(a))
      .slice(0, AVERAGE_OF);
    if (recent.length === AVERAGE_OF) {
      const average = Math.round(recent.reduce((s, r) => s + r.payable + r.prepaymentDeducted, 0) / AVERAGE_OF);
      averaged = average > payable;
      payable = Math.max(payable, average);
    }
    if (month === 12) {
      prepaymentDeducted = i.returns.find((r) => r.year === year - 1 && r.month === 12)?.nextPrepayment ?? 0;
      payable -= prepaymentDeducted;
    }
  }
  return { source: "schaetzung", averaged, output, input, prepaymentDeducted, payable, paid: i.period.dueDate.getTime() < i.today.getTime(), paidOn: null };
}

export interface VatPrepayment {
  /** Jahr, für das vorausgezahlt wird. */
  year: number;
  amount: number;
  dueDate: Date;
  source: "voranmeldung" | "schaetzung";
  paid: boolean;
}

/** So viele Voranmeldungen müssen für eine Schätzung mindestens vorliegen. */
const MIN_RETURNS = 3;

/**
 * Sondervorauszahlung fürs Folgejahr von `year` (nur mit Dauerfristverlängerung):
 * laut Antrag des Steuerberaters, sonst ein Elftel der Vorauszahlungen des Jahres
 * vor Abzug der alten Sondervorauszahlung. null = zu wenige Voranmeldungen.
 */
export function nextVatPrepayment(i: {
  year: number;
  decemberBeforeDeduction: number;
  returns: VatReturn[];
  transactions: Booking[];
  today: Date;
  dueDate: Date;
}): VatPrepayment | null {
  const own = i.returns.filter((r) => r.year === i.year);
  const december = own.find((r) => r.month === 12);
  const common = { year: i.year + 1, dueDate: i.dueDate };
  if (december?.nextPrepayment) {
    const amount = december.nextPrepayment;
    const period = { periodEnd: new Date(Date.UTC(i.year + 1, 0, 1)), dueDate: i.dueDate };
    const paid = findVatPayment([amount, amount + december.payable], period, i.transactions) !== null;
    return { ...common, amount, source: "voranmeldung", paid };
  }
  const known = own.filter((r) => r.month < 12).map((r) => r.payable + r.prepaymentDeducted);
  if (known.length < MIN_RETURNS) return null;
  const sum = known.reduce((s, v) => s + v, 0);
  const year = sum + (sum / known.length) * (11 - known.length) + i.decemberBeforeDeduction;
  const amount = Math.max(0, Math.round(year / 11));
  return { ...common, amount, source: "schaetzung", paid: i.dueDate.getTime() < i.today.getTime() };
}
