import { type NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { MCP_TOOLS, callMcpTool } from "@/lib/mcp-tools";
import { revalidatePath } from "next/cache";
import { baseUrl, resourceUrl, verifyAccessToken } from "@/lib/oauth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Remote-MCP-Server (Streamable HTTP, JSON-RPC) für claude.ai-Connectoren.
// Lese- UND Schreibzugriff auf alle Planungsdaten (ADR-0007, Werkzeuge in
// src/lib/mcp-tools.ts). Löschen nur weich, IBANs maskiert, keine Zugangsdaten. Zugriff per OAuth 2.1 (Bearer-JWT, siehe /api/oauth/*) –
// claude.ai richtet den Connector darüber ein. Als Fallback wird weiterhin ein
// statisches MCP_TOKEN akzeptiert (Authorization: Bearer <token> oder ?token=).
// URL: https://<host>/api/mcp

const PROTOCOL_VERSION = "2025-06-18";


function matchesStaticToken(provided: string): boolean {
  const expected = process.env.MCP_TOKEN;
  if (!expected || !provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

// Prüft OAuth-Bearer-JWT (bevorzugt) oder das statische MCP_TOKEN (Fallback).
// Ergebnis: "full" = Lesen und Schreiben, "read" = nur Lesen, null = kein Zugriff.
// Ein Token in der URL (?token=) landet in Proxy- und Server-Logs; seit der
// MCP-Server schreiben darf, gibt es darüber nur noch Lesezugriff (ADR-0007).
async function authorized(req: NextRequest): Promise<"full" | "read" | null> {
  const authz = req.headers.get("authorization");
  const bearer = authz?.toLowerCase().startsWith("bearer ") ? authz.slice(7).trim() : "";
  const queryToken = req.nextUrl.searchParams.get("token") ?? "";

  // 1) OAuth-Zugriffstoken (JWT) validieren.
  if (bearer) {
    const payload = await verifyAccessToken(bearer, resourceUrl(req));
    if (payload) return "full";
    if (matchesStaticToken(bearer)) return "full";
    return null;
  }
  // 2) Fallback: statisches MCP_TOKEN als Query-Parameter → nur Lesen.
  return matchesStaticToken(queryToken) ? "read" : null;
}

// 401 mit WWW-Authenticate + resource_metadata (RFC 9728), damit claude.ai den
// OAuth-Flow automatisch startet.
function unauthorized(req: NextRequest) {
  const challenge = `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource"`;
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "unauthorized" } },
    { status: 401, headers: { "WWW-Authenticate": challenge } },
  );
}

function rpcResult(id: unknown, result: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id, result });
}
function rpcError(id: unknown, code: number, message: string, status = 200) {
  return NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } }, { status });
}

export async function POST(req: NextRequest) {
  const access = await authorized(req);
  if (!access) {
    return unauthorized(req);
  }

  let msg: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  try {
    msg = await req.json();
  } catch {
    return rpcError(null, -32700, "Parse error", 400);
  }
  const { id, method, params } = msg;

  switch (method) {
    case "initialize":
      return rpcResult(id, {
        protocolVersion: (params?.protocolVersion as string) || PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "gollenstede-liquiditaet", version: "2.0.0" },
        instructions:
          "Finanzplanung des Büros Gollenstede: Lesen (Kennzahlen, Umsätze, Budgets, Planposten, offene Posten, Szenarien, Monatsmatrix, Plan/Ist) " +
          "und Schreiben (Budgets, Planposten, Kategorien, Regeln, Kategorie von Umsätzen, offene Posten, Szenarien, Planungs-Einstellungen). " +
          "Beträge in EUR. Budgets fließen automatisch als Restbudget in die Prognose – nicht zusätzlich als Planposten anlegen. " +
          "Löschen ist immer weich (Papierkorb bzw. deaktivieren). Vor Schreibaktionen die betroffenen Objekte mit list_* prüfen.",
      });

    case "notifications/initialized":
    case "notifications/cancelled":
      // Benachrichtigung ohne Antwort.
      return new NextResponse(null, { status: 202 });

    case "ping":
      return rpcResult(id, {});

    case "tools/list":
      return rpcResult(id, {
        tools: MCP_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !t.write, destructiveHint: false },
        })),
      });

    case "tools/call": {
      const name = params?.name as string;
      const isWrite = MCP_TOOLS.find((t) => t.name === name)?.write ?? false;
      if (isWrite && access !== "full") {
        return rpcResult(id, {
          content: [{ type: "text", text: "Fehler: Schreibzugriff nur mit Authorization-Header (OAuth oder Bearer-Token), nicht per ?token=." }],
          isError: true,
        });
      }
      const result = await callMcpTool(name, params?.arguments);
      if (!result.ok) {
        return rpcResult(id, { content: [{ type: "text", text: `Fehler: ${result.error}` }], isError: true });
      }
      // Nach Schreibaktionen alle Seiten neu rendern lassen.
      if (isWrite) revalidatePath("/", "layout");
      return rpcResult(id, { content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }] });
    }

    default:
      return rpcError(id, -32601, `Methode nicht unterstützt: ${method}`);
  }
}

// Manche Clients öffnen einen GET-SSE-Stream; dieser Server ist zustandslos und
// braucht keinen server-initiierten Kanal -> 405 (laut MCP-Spec zulässig).
export function GET() {
  return new NextResponse("Method Not Allowed", { status: 405 });
}
