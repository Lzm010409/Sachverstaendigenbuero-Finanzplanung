import { describe, expect, it } from "vitest";
import { HOME, NAV_GROUPS, TAB_SETS, isNavItemActive, tabsFor } from "../navigation";

describe("Navigation", () => {
  const items = [HOME, ...NAV_GROUPS.flatMap((g) => g.items)];

  it("jede Reiter-Seite gehört zu genau einem Menüpunkt", () => {
    for (const tab of TAB_SETS.flat()) {
      const owners = items.filter((i) => isNavItemActive(i, tab.href));
      expect(owners, tab.href).toHaveLength(1);
    }
  });

  it("Unterseiten aktivieren ihren Menüpunkt, aber nicht ähnlich beginnende Pfade", () => {
    const forecast = items.find((i) => i.href === "/forecast")!;
    expect(isNavItemActive(forecast, "/forecast")).toBe(true);
    expect(isNavItemActive(forecast, "/calendar")).toBe(true);
    expect(isNavItemActive(forecast, "/forecast-accuracy")).toBe(false);
  });

  it("Übersicht ist nur auf / aktiv", () => {
    expect(isNavItemActive(HOME, "/")).toBe(true);
    expect(isNavItemActive(HOME, "/budgets")).toBe(false);
  });

  it("tabsFor liefert die Reiter-Gruppe der Seite", () => {
    expect(tabsFor("/receivables")?.map((t) => t.href)).toEqual(["/open-items", "/receivables"]);
    expect(tabsFor("/custom-kpis/abc")).toBeNull();
    expect(tabsFor("/forecast-accuracy")).toBeNull();
  });

  it("Hauptbereiche zeigen höchstens 12 Menüpunkte", () => {
    const visible = NAV_GROUPS.filter((g) => !g.collapsed).flatMap((g) => g.items);
    expect(visible.length + 1).toBeLessThanOrEqual(12);
  });
});
