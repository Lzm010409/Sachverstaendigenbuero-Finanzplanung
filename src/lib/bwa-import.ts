// BWA-Kurzbericht speichern (ADR-0010): PDF → Text (unpdf) → Werte → Datenbank,
// danach Steuerschätzung neu rechnen. Für Upload (Server-Action) und MCP.
import { prisma } from "./db";
import { Prisma } from "@prisma/client";
import { parseBwaText, type BwaRow, type BwaValues } from "./bwa-parse";
import { recordTaxEstimates } from "./tax-estimate";
import { log } from "./logger";
import { parseVatReturn, type TextItem, type VatReturnValues } from "./vat-return-parse";

export const BWA_MAX_BYTES = 2 * 1024 * 1024;

/** Voranmeldung: aus dem PDF alle Werte, von Hand nur der Zahlbetrag. */
export type VatInput = Pick<VatReturnValues, "payable"> & Partial<VatReturnValues>;

export type BwaPdfResult =
  | { ok: true; value: BwaValues & { rows: BwaRow[] }; vat: VatReturnValues | null; vatError: string | null }
  | { ok: false; error: string };

/** BWA und beigelegte Umsatzsteuer-Voranmeldung auswerten. Wirft nie – Fehler kommen als Ergebnis. */
export async function readBwaPdf(bytes: Uint8Array): Promise<BwaPdfResult> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    const bwa = parseBwaText(text);
    if (!bwa.ok) return bwa;
    const pages: TextItem[][] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.flatMap((i) => ("str" in i && i.str.trim() ? [{ x: i.transform[4], y: i.transform[5], text: i.str }] : [])));
    }
    const vat = parseVatReturn(pages, bwa.value.year, bwa.value.month);
    return { ok: true, value: bwa.value, vat: vat.ok ? vat.value : null, vatError: vat.ok ? null : vat.error };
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

/**
 * Bericht speichern (einer je Jahr/Monat, neuer ersetzt alten), ohne neu zu schätzen.
 * Ohne Voranmeldung bleibt eine bereits gespeicherte unverändert.
 */
export async function storeBwa(v: BwaValues & { rows?: BwaRow[] }, source: string, vat: VatInput | null = null): Promise<void> {
  const err = validateBwa(v);
  if (err) throw new Error(err);
  const data = {
    incomeYtd: v.incomeYtd, expensesYtd: v.expensesYtd, resultYtd: v.resultYtd, afaYtd: v.afaYtd, source: source.slice(0, 120),
    rows: v.rows ? (v.rows as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    ...(vat && {
      vatOutput: vat.output ?? null, vatInput: vat.input ?? null, vatPrepaymentDeducted: vat.prepaymentDeducted ?? 0,
      vatPayable: vat.payable, vatNextPrepayment: vat.nextPrepayment ?? null,
    }),
  };
  await prisma.bwaReport.upsert({
    where: { year_month: { year: v.year, month: v.month } },
    create: { year: v.year, month: v.month, ...data },
    update: data,
  });
  log.info("bwa_gespeichert", { jahr: v.year, monat: v.month });
}

/** Speichern und Steuerschätzung neu rechnen. */
export async function saveBwa(v: BwaValues, source: string, vat: VatInput | null = null) {
  await storeBwa(v, source, vat);
  return recordTaxEstimates("bwa");
}
