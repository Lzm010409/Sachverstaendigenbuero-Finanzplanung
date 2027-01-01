"use client";

import { useState, type ReactNode } from "react";

/** Monatszeile der BWA-Tabelle; ein Klick öffnet alle ausgelesenen Zeilen darunter. */
export function BwaMonthRow({ label, cells, colSpan, children }: { label: string; cells: ReactNode; colSpan: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className="border-b border-slate-50">
        <td className="px-3 py-1.5 font-medium text-slate-700">
          {children ? (
            <button type="button" className="text-left text-brand hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "▾" : "▸"} {label}
            </button>
          ) : label}
        </td>
        {cells}
      </tr>
      {open && children && (
        <tr className="border-b border-slate-100 bg-slate-50/50">
          <td colSpan={colSpan} className="px-3 py-3">{children}</td>
        </tr>
      )}
    </>
  );
}
