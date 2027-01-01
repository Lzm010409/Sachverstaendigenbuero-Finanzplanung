import { describe, expect, it } from "vitest";
import { z } from "zod";
import { MCP_TOOLS, callMcpTool, eurToCents, maskIban, maskIbansInText } from "../mcp-tools";

describe("MCP-Werkzeuge – Registry", () => {
  it("Namen sind eindeutig", () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("JSON-Schema und Validierung beschreiben dieselben Felder", () => {
    for (const t of MCP_TOOLS) {
      const props = Object.keys((t.inputSchema as { properties?: object }).properties ?? {}).sort();
      const shape = t.args instanceof z.ZodObject ? Object.keys(t.args.shape).sort() : [];
      expect(props, t.name).toEqual(shape);
    }
  });

  it("Pflichtfelder im Schema sind auch in der Validierung Pflicht", () => {
    for (const t of MCP_TOOLS) {
      const required = (t.inputSchema as { required?: string[] }).required ?? [];
      const shape = (t.args as z.ZodObject<z.ZodRawShape>).shape ?? {};
      for (const key of required) expect(shape[key].isOptional(), `${t.name}.${key}`).toBe(false);
    }
  });

  it("es gibt kein endgültiges Löschen und kein Lesen von Zugangsdaten", () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names.some((n) => /purge|hard|token|secret|credential/i.test(n))).toBe(false);
  });

  it("Schreibwerkzeuge sind als solche markiert, Lesewerkzeuge nicht", () => {
    for (const t of MCP_TOOLS) {
      const looksWrite = /^(create|update|delete|restore|set)_/.test(t.name);
      expect(t.write, t.name).toBe(looksWrite);
    }
  });

  it("deckt Lesen und Schreiben aller Planungsobjekte ab", () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const n of [
      "list_transactions", "list_budgets", "list_planned_items", "list_open_items", "list_categories", "list_rules",
      "list_scenarios", "list_accounts", "get_cashflow_matrix", "get_plan_vs_actual", "get_budget_status",
      "create_budget", "update_budget", "delete_budget", "restore_budget", "create_planned_item", "update_planned_item",
      "create_category", "update_category", "delete_category", "create_rule", "update_rule", "set_transaction_category",
      "create_open_item", "update_open_item", "create_scenario", "update_scenario", "update_planning_settings",
      "set_plan_from_month", "create_scenario_planned_item", "update_scenario_planned_item", "get_scenario_comparison",
      "get_tax_estimate", "get_tax_reserve", "set_tax_profile", "set_bwa_report",
    ]) expect(names.has(n), n).toBe(true);
  });
});

describe("MCP-Werkzeuge – Eingaben", () => {
  it("lehnt unbekannte Werkzeuge ab", async () => {
    expect(await callMcpTool("gibt_es_nicht", {})).toEqual({ ok: false, error: "Unbekanntes Werkzeug: gibt_es_nicht" });
  });
  it("lehnt unbekannte Felder ab (strict)", async () => {
    const r = await callMcpTool("create_budget", { title: "x", kind: "EXPENSE", amountEur: 1, period: "MONTHLY", foo: 1 });
    expect(r.ok).toBe(false);
  });
  it("lehnt ungültige Datumsformate ab", async () => {
    const r = await callMcpTool("create_planned_item", { name: "x", amountEur: -10, recurrence: "ONCE", startDate: "14.12.2026" });
    expect(r).toMatchObject({ ok: false });
    expect(r.error).toContain("startDate");
  });
  it("lehnt negative Budgetbeträge ab", async () => {
    const r = await callMcpTool("create_budget", { title: "x", kind: "EXPENSE", amountEur: -5, period: "MONTHLY" });
    expect(r.ok).toBe(false);
  });
});

describe("Hilfen", () => {
  it("rechnet EUR exakt in Cent", () => {
    expect(eurToCents(12.34)).toBe(1234);
    expect(eurToCents(0.1 + 0.2)).toBe(30);
  });
  it("maskiert IBANs", () => {
    expect(maskIban("DE89 3704 0044 0532 0130 00")).toBe("DE** **** 3000");
    expect(maskIban(null)).toBeNull();
  });
  it("maskiert IBANs im Fließtext (Verwendungszweck)", () => {
    expect(maskIbansInText("SEPA-Dauerauftrag RÜCKLAGE IBAN:DE89370400440532013000 BIC:COBADEHD077"))
      .toBe("SEPA-Dauerauftrag RÜCKLAGE IBAN:DE** **** 3000 BIC:COBADEHD077");
    expect(maskIbansInText("Ueberweisung an DE89 3704 0044 0532 0130 00 Danke")).toBe("Ueberweisung an DE** **** 3000 Danke");
    expect(maskIbansInText("Rechnung 2026-123 vom 01.12.")).toBe("Rechnung 2026-123 vom 01.12.");
  });
});
