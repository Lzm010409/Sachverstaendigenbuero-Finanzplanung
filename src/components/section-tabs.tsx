"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { isTabActive, tabsFor } from "@/lib/navigation";

// Reiter über verwandten Seiten (z. B. Offene Posten | Forderungen). Wird einmal
// im Layout gerendert und erkennt die Gruppe am Pfad – die Seiten selbst
// brauchen dafür nichts zu wissen.
export function SectionTabs() {
  const pathname = usePathname();
  const tabs = tabsFor(pathname);
  if (!tabs) return null;
  return (
    <nav className="mb-6 flex flex-wrap gap-1 border-b border-slate-200 print:hidden" aria-label="Unterseiten">
      {tabs.map((t) => {
        const active = isTabActive(t, pathname);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={clsx(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition",
              active ? "border-brand text-brand-fg" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
