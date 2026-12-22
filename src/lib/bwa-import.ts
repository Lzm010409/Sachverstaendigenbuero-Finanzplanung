// BWA-Kurzbericht speichern (ADR-0010): PDF → Text (unpdf) → Werte → Datenbank,
// danach Steuerschätzung neu rechnen. Für Upload (Server-Action) und MCP.
import { prisma } from "./db";
import { parseBwaText, type BwaParseResult, type BwaValues } from "./bwa-parse";
import { recordTaxEstimates } from "./tax-estimate";
import { log } from "./logger";

export const BWA_MAX_BYTES = 2 * 1024 * 1024;

/** Text aus dem PDF lesen und auswerten. Wirft nie – Fehler kommen als Ergebnis. */
export async function readBwaPdf(bytes: Uint8Array): Promise<BwaParseResult> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    return parseBwaText(text);
  } catch (e) {
    log.warn("bwa_pdf_unlesbar", { grund: e instanceof Error ? e.message.slice(0, 120) : "unbekannt" });
    return { ok: false, error: "Das PDF konnte nicht gelesen werden. Bitte die Werte von Hand eintragen." };
  }
}

/** Plausibilität für manuelle/MCP-Eingaben. */
export function validateBwa(v: BwaValues): string | null {
  if (!Number.isInteger(v.year) || v.year < 2020 || v.year > 2100) return "Jahr ungültig.";
  if (!Number.isInteger(v.month) || v.month < 1 || v.month > 12) return "Monat muss 1–12 sein.";
  if (Math.abs(v.incomeYtd - v.expensesYtd - v.resultYtd) > 2) return "Einnahmen − Ausgaben muss das Ergebnis ergeben.";
  if (v.afaYtd < 0) return "Abschreibungen dürfen nicht negativ sein.";
  return null;
}

/** Speichern (ein Bericht je Jahr/Monat, neuer ersetzt alten) und neu schätzen. */
export async function saveBwa(v: BwaValues, source: string) {
  const err = validateBwa(v);
  if (err) throw new Error(err);
  const data = { incomeYtd: v.incomeYtd, expensesYtd: v.expensesYtd, resultYtd: v.resultYtd, afaYtd: v.afaYtd, source: source.slice(0, 120) };
  await prisma.bwaReport.upsert({
    where: { year_month: { year: v.year, month: v.month } },
    create: { year: v.year, month: v.month, ...data },
    update: data,
  });
  log.info("bwa_gespeichert", { jahr: v.year, monat: v.month });
  return recordTaxEstimates("bwa");
}
