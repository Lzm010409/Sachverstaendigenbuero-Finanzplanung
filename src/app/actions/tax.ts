"use server";

import { revalidatePath } from "next/cache";
import { BWA_MAX_BYTES, readBwaPdf, saveBwa, storeBwa, validateBwa } from "@/lib/bwa-import";
import { recordTaxEstimates } from "@/lib/tax-estimate";
import { parseAmountToCents } from "@/lib/money";
import { log, fehlerText } from "@/lib/logger";
import type { FormState } from "./types";

function done(message: string): FormState {
  revalidatePath("/tax");
  revalidatePath("/");
  return { ok: true, message };
}

const MAX_FILES = 12;

/** Eine Datei auswerten und speichern; Ergebnis als Text für die Anzeige. */
async function importBwaFile(file: File): Promise<{ saved: string | null; problem: string | null }> {
  const name = file.name.replace(/[^\w.\- ]/g, "").slice(0, 80) || "upload.pdf";
  if (file.size > BWA_MAX_BYTES) return { saved: null, problem: `${name}: zu groß (max. 2 MB).` };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return { saved: null, problem: `${name}: keine PDF-Datei.` };
  const parsed = await readBwaPdf(bytes);
  if (!parsed.ok) return { saved: null, problem: `${name}: ${parsed.error}` };
  try {
    await storeBwa(parsed.value, name, parsed.vat);
  } catch (e) {
    log.warn("bwa_upload_fehler", { grund: fehlerText(e) });
    return { saved: null, problem: `${name}: Speichern fehlgeschlagen.` };
  }
  return {
    saved: `${String(parsed.value.month).padStart(2, "0")}/${parsed.value.year}`,
    problem: parsed.vatError ? `${name}: BWA übernommen, aber ohne Voranmeldung. ${parsed.vatError}` : null,
  };
}

/** Einen oder mehrere BWA-Kurzberichte als PDF hochladen (ADR-0010, ADR-0012). */
export async function uploadBwaPdf(formData: FormData): Promise<FormState> {
  const files = formData.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { error: "Bitte den BWA-Kurzbericht (PDF) auswählen." };
  if (files.length > MAX_FILES) return { error: `Bitte höchstens ${MAX_FILES} Dateien auf einmal hochladen.` };
  const results = [];
  for (const file of files) results.push(await importBwaFile(file));
  const saved = results.flatMap((r) => r.saved ?? []);
  const problems = results.flatMap((r) => r.problem ?? []);
  if (saved.length > 0) {
    await recordTaxEstimates("bwa");
    done("");
  }
  const message = `BWA ${saved.sort().join(", ")} übernommen, Schätzung aktualisiert.`;
  if (problems.length === 0) return { ok: true, message };
  return { error: [...(saved.length > 0 ? [message] : []), ...problems].join("\n") };
}

/** BWA-Werte von Hand (z. B. bei gescannten Berichten). */
export async function saveBwaManual(formData: FormData): Promise<FormState> {
  const num = (k: string) => parseAmountToCents(String(formData.get(k) ?? ""));
  const year = Number(formData.get("year"));
  const month = Number(formData.get("month"));
  const income = num("income");
  const expenses = num("expenses");
  const afa = num("afa") ?? 0;
  const vatText = String(formData.get("vat") ?? "").trim();
  const vat = vatText ? num("vat") : null;
  if (vatText && vat === null) return { error: "Der Zahlbetrag der Voranmeldung ist keine gültige Zahl." };
  if (income === null || expenses === null) return { error: "Betriebseinnahmen und Betriebsausgaben (kumuliert) eintragen." };
  const v = { year, month, incomeYtd: income, expensesYtd: expenses, resultYtd: income - expenses, afaYtd: afa };
  const err = validateBwa(v);
  if (err) return { error: err };
  await saveBwa(v, "manuell", vat === null ? null : { payable: vat });
  return done(`BWA ${String(month).padStart(2, "0")}/${year} gespeichert, Schätzung aktualisiert.`);
}

/** Schätzung jetzt neu rechnen und im Verlauf speichern. */
export async function refreshTaxEstimate(): Promise<FormState> {
  await recordTaxEstimates("manuell");
  return done("Schätzung neu berechnet.");
}
