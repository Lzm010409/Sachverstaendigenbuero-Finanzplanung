import Link from "next/link";
import { getAllAnomalies, getAnomaliesForPage, type Anomaly, type AnomalyLevel } from "@/lib/anomalies";

// Kompakte Hinweisliste statt großer farbiger Kästen: eine Zeile je Hinweis,
// Farbe nur am Punkt. Wichtigste zuerst (Fehler → Warnung → Info).
const DOT: Record<AnomalyLevel, string> = { error: "bg-red-500", warn: "bg-amber-500", info: "bg-sky-400" };
const RANK: Record<AnomalyLevel, number> = { error: 0, warn: 1, info: 2 };

function sortByLevel(list: Anomaly[]): Anomaly[] {
  return [...list].sort((a, b) => RANK[a.level] - RANK[b.level]);
}

function AlertList({ items, title, more }: { items: Anomaly[]; title: string; more?: { href: string; count: number } }) {
  return (
    <div className="card py-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-700">{title}</h2>
        {more && more.count > 0 && (
          <Link href={more.href} className="text-xs text-brand hover:underline">
            alle {more.count} Hinweise →
          </Link>
        )}
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map((a) => (
          <li key={a.key} className="flex items-start gap-3 py-1.5 text-sm">
            <span className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${DOT[a.level]}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <span className="font-medium text-slate-800">{a.title}</span>
              <span className="text-slate-500"> – {a.detail}</span>
            </div>
            {a.href && (
              <Link href={a.href} className="whitespace-nowrap text-xs text-brand hover:underline">
                ansehen →
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Hinweise einer Seite. Rendert nichts, wenn keine vorliegen. */
export async function PageAlerts({ page }: { page: string }) {
  let anomalies: Anomaly[];
  try {
    anomalies = await getAnomaliesForPage(page);
  } catch {
    return null;
  }
  if (!anomalies.length) return null;
  return <AlertList items={sortByLevel(anomalies)} title={`Hinweise (${anomalies.length})`} />;
}

/** Übersicht: die wichtigsten Hinweise aller Bereiche (max. 5). */
export async function AttentionList({ max = 5 }: { max?: number }) {
  let anomalies: Anomaly[];
  try {
    anomalies = await getAllAnomalies();
  } catch {
    return null;
  }
  if (!anomalies.length) {
    return (
      <div className="card flex items-center gap-3 py-3 text-sm text-slate-600">
        <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
        Nichts zu tun – keine Auffälligkeiten.
      </div>
    );
  }
  const sorted = sortByLevel(anomalies);
  return (
    <AlertList
      items={sorted.slice(0, max)}
      title="Braucht Aufmerksamkeit"
      more={sorted.length > max ? { href: "/notifications", count: sorted.length } : undefined}
    />
  );
}
