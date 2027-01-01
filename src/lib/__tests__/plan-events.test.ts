import { describe, expect, it } from "vitest";
import { scheduleOpenItems, budgetRestEvents, expectedRemainingDays, typicalDelayDays } from "../plan-events";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

describe("scheduleOpenItems", () => {
  const today = d("2026-12-14");

  // Zahlungsverzug bezahlter Rechnungen in Tagen (Historie).
  const verzug = [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

  it("nicht fällige Posten bleiben auf ihrem Fälligkeitsdatum, nur der offene Rest zählt", () => {
    const out = scheduleOpenItems(
      [{ kind: "RECEIVABLE", amount: 1000_00, paidAmount: 200_00, dueDate: d("2026-12-20"), categoryId: "c" }],
      today,
      verzug,
    );
    expect(out).toEqual([{ date: d("2026-12-20"), amount: 800_00, categoryId: "c" }]);
  });

  it("überfällige Forderungen landen je nach Alter an verschiedenen Tagen statt gebündelt an einem", () => {
    const faellig = ["2026-12-09", "2026-11-14", "2026-10-15"]; // 5, 30 und 60 Tage überfällig
    const out = scheduleOpenItems(
      faellig.map((x) => ({ kind: "RECEIVABLE" as const, amount: 100_00, paidAmount: 0, dueDate: d(x), categoryId: null })),
      today,
      verzug,
    );
    // Median derer, die noch später zahlten: 55 / 70 / 85 Tage → noch 50 / 40 / 25 Tage
    expect(out.map((x) => x.date)).toEqual([d("2027-02-02"), d("2027-01-23"), d("2027-01-08")]);
    expect(sum(out)).toBe(300_00);
  });

  it("Forderungen über 90 Tage überfällig fließen nicht in die Prognose", () => {
    const out = scheduleOpenItems(
      [{ kind: "RECEIVABLE", amount: 500_00, paidAmount: 0, dueDate: d("2026-09-01"), categoryId: null }],
      today,
      verzug,
    );
    expect(out).toEqual([]);
  });

  it("überfällige Verbindlichkeiten bleiben vorsichtig auf heute", () => {
    const out = scheduleOpenItems(
      [{ kind: "PAYABLE", amount: 80_00, paidAmount: 0, dueDate: d("2026-08-01"), categoryId: null }],
      today,
      verzug,
    );
    expect(out).toEqual([{ date: today, amount: -80_00, categoryId: null }]);
  });

  it("voll bezahlte Posten entfallen", () => {
    expect(
      scheduleOpenItems([{ kind: "PAYABLE", amount: 80_00, paidAmount: 80_00, dueDate: today, categoryId: null }], today, []),
    ).toEqual([]);
  });
});

describe("expectedRemainingDays", () => {
  it("zu wenig Historie: Standard 14 Tage", () => {
    expect(expectedRemainingDays(10, [20, 30])).toBe(14);
  });
  it("kaum jemand zahlte so spät noch: vorsichtig 60 Tage", () => {
    expect(expectedRemainingDays(80, [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 85])).toBe(60);
  });
  it("einzelne Ausreißer verschieben die Erwartung nicht", () => {
    const normal = [1, 2, 3, 4, 5, 10, 12, 14, 16, 18, 20];
    expect(expectedRemainingDays(5, [...normal, 900])).toBe(expectedRemainingDays(5, [...normal, 22]));
  });
  it("liegt immer in der Zukunft", () => {
    expect(expectedRemainingDays(9, [10, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toBe(1);
  });
});

describe("typicalDelayDays", () => {
  it("Median, ohne Historie null", () => {
    expect(typicalDelayDays([0, 10, 20, 400])).toBe(15);
    expect(typicalDelayDays([])).toBeNull();
  });
});

describe("budgetRestEvents", () => {
  const today = d("2026-12-14"); // Dezember: 31 Tage, Rest ab 15.12. = 17 Tage
  const horizonEnd = d("2027-01-31");
  const base = {
    today,
    horizonEnd,
    parentOf: new Map<string, string | null>(),
    transferIds: new Set<string>(),
  };

  it("laufender Monat: Budget minus gebuchtes Ist, verteilt auf die Resttage", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [{ kind: "EXPENSE", amount: 1000_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "kfz" }],
      actualThisMonth: new Map([["kfz", 660_00]]),
      plannedEvents: [],
    });
    const dez = ev.filter((e) => e.date.getUTCMonth() === 11);
    expect(sum(dez)).toBe(-340_00);
    expect(dez[0].date).toEqual(d("2026-12-15"));
    expect(dez).toHaveLength(17);
    const jan = ev.filter((e) => e.date.getUTCMonth() === 0);
    expect(sum(jan)).toBe(-1000_00);
  });

  it("Planposten und offene Posten derselben Kategorie werden abgezogen (keine Doppelzählung)", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [{ kind: "EXPENSE", amount: 1000_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "kfz" }],
      actualThisMonth: new Map(),
      plannedEvents: [{ date: d("2027-01-10"), amount: -1200_00, categoryId: "kfz" }],
    });
    expect(sum(ev.filter((e) => e.date.getUTCMonth() === 0))).toBe(0);
  });

  it("Budget auf Überkategorie wird durch Ist der Unterkategorien gedeckt", () => {
    const ev = budgetRestEvents({
      ...base,
      parentOf: new Map([["gehalt", "personal"]]),
      budgets: [{ kind: "EXPENSE", amount: 5000_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "personal" }],
      actualThisMonth: new Map([["gehalt", 5000_00]]),
      plannedEvents: [],
    });
    expect(sum(ev.filter((e) => e.date.getUTCMonth() === 11))).toBe(0);
  });

  it("Einnahmen-Budgets erzeugen positive Restbeträge", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [{ kind: "INCOME", amount: 3000_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "erl" }],
      actualThisMonth: new Map([["erl", 1000_00]]),
      plannedEvents: [{ date: d("2026-12-20"), amount: 500_00, categoryId: "erl" }],
    });
    expect(sum(ev.filter((e) => e.date.getUTCMonth() === 11))).toBe(1500_00);
  });

  it("Gültigkeitszeitraum wird beachtet, Jahresbudgets werden auf Monate verteilt", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [
        { kind: "EXPENSE", amount: 1200_00, period: "YEARLY", startDate: d("2027-01-01"), endDate: null, categoryId: "a" },
        { kind: "EXPENSE", amount: 300_00, period: "MONTHLY", startDate: null, endDate: d("2026-12-31"), categoryId: "b" },
      ],
      actualThisMonth: new Map(),
      plannedEvents: [],
    });
    expect(sum(ev.filter((e) => e.categoryId === "a" && e.date.getUTCMonth() === 11))).toBe(0);
    expect(sum(ev.filter((e) => e.categoryId === "a" && e.date.getUTCMonth() === 0))).toBe(-100_00);
    expect(sum(ev.filter((e) => e.categoryId === "b" && e.date.getUTCMonth() === 0))).toBe(0);
  });

  it("Transfer-Kategorien werden ignoriert", () => {
    const ev = budgetRestEvents({
      ...base,
      transferIds: new Set(["t"]),
      budgets: [{ kind: "EXPENSE", amount: 100_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "t" }],
      actualThisMonth: new Map(),
      plannedEvents: [],
    });
    expect(ev).toEqual([]);
  });

  it("Tage nach dem Horizont werden nicht erzeugt", () => {
    const ev = budgetRestEvents({
      ...base,
      horizonEnd: d("2027-01-10"),
      budgets: [{ kind: "EXPENSE", amount: 310_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "x" }],
      actualThisMonth: new Map(),
      plannedEvents: [],
    });
    const jan = ev.filter((e) => e.date.getUTCMonth() === 0);
    expect(jan).toHaveLength(10);
    expect(sum(jan)).toBe(-100_00);
  });

  it("unkategorisierte Zuflüsse (z. B. sevDesk-Rechnungen ohne Kategorie) decken Einnahmen-Budgets", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [
        { kind: "INCOME", amount: 3000_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "erl" },
        { kind: "INCOME", amount: 100_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "zins" },
      ],
      actualThisMonth: new Map(),
      uncategorizedInflowThisMonth: 500_00,
      plannedEvents: [{ date: d("2026-12-20"), amount: 1000_00, categoryId: null }],
    });
    // Erst das größte Einnahmen-Budget: 3000 − 500 (Ist) − 1000 (Forderung) = 1500
    expect(sum(ev.filter((e) => e.categoryId === "erl" && e.date.getUTCMonth() === 11))).toBe(1500_00);
    expect(sum(ev.filter((e) => e.categoryId === "zins" && e.date.getUTCMonth() === 11))).toBe(100_00);
  });

  it("unkategorisierte Abflüsse decken keine Ausgaben-Budgets (vorsichtig)", () => {
    const ev = budgetRestEvents({
      ...base,
      budgets: [{ kind: "EXPENSE", amount: 100_00, period: "MONTHLY", startDate: null, endDate: null, categoryId: "x" }],
      actualThisMonth: new Map(),
      plannedEvents: [{ date: d("2027-01-05"), amount: -100_00, categoryId: null }],
    });
    expect(sum(ev.filter((e) => e.date.getUTCMonth() === 0))).toBe(-100_00);
  });
});

