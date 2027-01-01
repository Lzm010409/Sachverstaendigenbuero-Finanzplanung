import { describe, expect, it } from "vitest";
import { groupTaxPayments } from "../tax-payments";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("groupTaxPayments", () => {
  it("fasst Planposten je Monat und Steuerart zusammen und stellt die USt der Steuerseite daneben", () => {
    const r = groupTaxPayments(
      [
        { date: d("2027-02-15"), amount: -700_00, kind: "gewst", name: "GewSt Q1" },
        { date: d("2027-02-13"), amount: -600_00, kind: "ust", name: "USt Dezember" },
        { date: d("2027-02-20"), amount: 100_00, kind: "ust", name: "Erstattung" },
        { date: d("2027-03-10"), amount: -900_00, kind: "est", name: "ESt Q1" },
      ],
      [{ dueDate: d("2027-02-10"), payable: 250_00 }, { dueDate: d("2027-02-10"), payable: 300_00 }],
    );
    expect(r).toEqual([
      { month: "2027-02", est: 0, gewst: 700_00, ust: 500_00, total: 1200_00, vatExpected: 550_00, items: ["USt Dezember", "GewSt Q1", "Erstattung"] },
      { month: "2027-03", est: 900_00, gewst: 0, ust: 0, total: 900_00, vatExpected: null, items: ["ESt Q1"] },
    ]);
  });
});
