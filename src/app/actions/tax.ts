"use server";

import { revalidatePath } from "next/cache";
import { BWA_MAX_BYTES, readBwaPdf, saveBwa, validateBwa } from "@/lib/bwa-import";
import { recordTaxEstimates } from "@/lib/tax-estimate";
import { parseAmountToCents } from "@/lib/money";
import { log, fehlerText } from "@/lib/logger";
import type { FormState } from "./types";

function done(message: string): FormState {
  revalidatePath("/tax");
  revalidatePath("/");
  return { ok: true, message };
}

/** BWA-Kurzbericht als PDF hochladen (ADR-0010). */
export async function uploadBwaPdf(formData: FormData): Promise<FormState> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Bitte den BWA-Kurzbericht (PDF) auswählen." };
  if (file.size > BWA_MAX_BYTES) return { error: "Datei zu groß (max. 2 MB)." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return { error: "Das ist keine PDF-Datei." };
  const parsed = await readBwaPdf(bytes);
  if (!parsed.ok) return { error: parsed.error };
  try {
    await saveBwa(parsed.value, file.name.replace(/[^\w.\- ]/g, "").slice(0, 80) || "upload.pdf");
  } catch (e) {
    log.warn("bwa_upload_fehler", { grund: fehlerText(e) });
    return { error: e instanceof Error ? e.message : "Speichern fehlgeschlagen." };
  }
  return done(`BWA ${String(parsed.value.month).padStart(2, "0")}/${parsed.value.year} übernommen, Schätzung aktualisiert.`);
}

/** BWA-Werte von Hand (z. B. bei gescannten Berichten). */
export async function saveBwaManual(formData: FormData): Promise<FormState> {
  const num = (k: string) => parseAmountToCents(String(formData.get(k) ?? ""));
  const year = Number(formData.get("year"));
  const month = Number(formData.get("month"));
  const income = num("income");
  const expenses = num("expenses");
  const afa = num("afa") ?? 0;
  if (income === null || expenses === null) return { error: "Betriebseinnahmen und Betriebsausgaben (kumuliert) eintragen." };
  const v = { year, month, incomeYtd: income, expensesYtd: expenses, resultYtd: income - expenses, afaYtd: afa };
  const err = validateBwa(v);
  if (err) return { error: err };
  await saveBwa(v, "manuell");
  return done(`BWA ${String(month).padStart(2, "0")}/${year} gespeichert, Schätzung aktualisiert.`);
}

/** Schätzung jetzt neu rechnen und im Verlauf speichern. */
export async function refreshTaxEstimate(): Promise<FormState> {
  await recordTaxEstimates("manuell");
  return done("Schätzung neu berechnet.");
}
