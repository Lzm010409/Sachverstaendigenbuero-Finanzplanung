// Anlege-Formular hinter „+ Neu" (Paket E): Formulare stehen nicht mehr
// dauerhaft offen über den Listen, sondern klappen bei Bedarf auf. Reines
// <details>, daher ohne Client-JavaScript.
export function NewItemPanel({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <details className="card group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold text-slate-700">{title}</span>
        <span className="btn-primary px-3 py-1 text-sm group-open:hidden">+ Neu</span>
        <span className="hidden text-xs text-slate-400 group-open:inline">schließen ✕</span>
      </summary>
      <div className="mt-4">
        {hint && <div className="mb-3 text-xs text-slate-400">{hint}</div>}
        {children}
      </div>
    </details>
  );
}
