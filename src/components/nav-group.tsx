"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { NavLink } from "./nav-link";
import { isNavItemActive, type NavItem } from "@/lib/navigation";

export type { NavItem };

// Navigations-Bereich. Hauptbereiche sind immer offen; „Weitere" ist
// eingeklappt, solange keine seiner Seiten aktiv ist.
export function NavGroup({ label, items, collapsed = false }: { label: string; items: NavItem[]; collapsed?: boolean }) {
  const pathname = usePathname();
  const containsActive = items.some((i) => isNavItemActive(i, pathname));
  const [open, setOpen] = useState(!collapsed || containsActive);

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400 hover:text-slate-600"
      >
        <span>{label}</span>
        <span className={`text-[10px] transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
      </button>
      {open && (
        <div className="mt-0.5 flex flex-col gap-0.5">
          {items.map((item) => (
            <NavLink key={item.href} href={item.href} icon={item.icon} label={item.label} match={item.match} />
          ))}
        </div>
      )}
    </div>
  );
}
