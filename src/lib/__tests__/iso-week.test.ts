import { describe, expect, it } from "vitest";
import { isoWeek } from "../dates";

const kw = (s: string) => isoWeek(new Date(`${s}T00:00:00.000Z`));

describe("isoWeek", () => {
  it("stimmt an Jahreswechseln, auch in Jahren mit 53 Wochen", () => {
    expect([kw("2026-12-28"), kw("2027-01-01"), kw("2027-01-04"), kw("2027-03-01")]).toEqual([53, 53, 1, 9]);
    expect([kw("2025-12-29"), kw("2026-01-01"), kw("2026-07-20")]).toEqual([1, 1, 30]);
    expect([kw("2028-01-01"), kw("2028-01-03"), kw("2029-01-01")]).toEqual([52, 1, 1]);
  });
});
