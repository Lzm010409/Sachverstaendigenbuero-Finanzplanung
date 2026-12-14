// Navigation und Reiter-Gruppen an EINER Stelle (Paket B, ADR-0006).
//
// Ziel: statt 28 gleichrangiger Menüpunkte wenige Bereiche, die beantworten,
// was man gerade tun will (planen, Ist pflegen, auswerten). Verwandte Seiten
// bleiben eigene Routen (Lesezeichen funktionieren weiter), erscheinen aber als
// Reiter einer gemeinsamen Seite.

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  /** Weitere Routen, bei denen dieser Menüpunkt aktiv ist (Reiter). */
  match?: string[];
}

export interface NavGroupDef {
  label: string;
  items: NavItem[];
  /** Eingeklappt, solange keine Seite daraus aktiv ist. */
  collapsed?: boolean;
}

export interface TabDef {
  href: string;
  label: string;
}

/** Reiter-Gruppen: Seiten, die inhaltlich zusammengehören. */
export const TAB_SETS: TabDef[][] = [
  [
    { href: "/plan", label: "Jahresplan" },
    { href: "/budgets", label: "Budgets" },
    { href: "/planning", label: "Planposten (einmalig/wiederkehrend)" },
    { href: "/plan-check", label: "Plan aus Ist übernehmen" },
  ],
  [
    { href: "/scenarios", label: "Szenarien" },
    { href: "/scenario-compare", label: "Vergleich" },
  ],
  [
    { href: "/open-items", label: "Alle offenen Posten" },
    { href: "/receivables", label: "Forderungen & Mahnungen" },
  ],
  [
    { href: "/forecast", label: "13 Wochen" },
    { href: "/calendar", label: "Fälligkeitskalender" },
  ],
  [
    { href: "/breakdown", label: "Jahr (je Monat)" },
    { href: "/plan-actual", label: "Monat im Detail" },
  ],
];

export const HOME: NavItem = { href: "/", label: "Übersicht", icon: "📊" };

export const NAV_GROUPS: NavGroupDef[] = [
  {
    label: "Planen",
    items: [
      { href: "/plan", label: "Jahresplan & Budgets", icon: "🗓️", match: ["/budgets", "/planning", "/plan-check", "/recurring"] },
      { href: "/scenarios", label: "Szenarien", icon: "🎚️", match: ["/scenario-compare"] },
    ],
  },
  {
    label: "Ist",
    items: [
      { href: "/transactions", label: "Umsätze", icon: "💶" },
      { href: "/open-items", label: "Offene Posten", icon: "🧾", match: ["/receivables"] },
      { href: "/import", label: "Import", icon: "📥" },
      { href: "/accounts", label: "Konten", icon: "🏦" },
      { href: "/categories", label: "Kategorien & Regeln", icon: "🏷️" },
    ],
  },
  {
    label: "Auswerten",
    items: [
      { href: "/forecast", label: "Liquiditätsvorschau", icon: "🔮", match: ["/calendar"] },
      { href: "/breakdown", label: "Soll/Ist", icon: "📐", match: ["/plan-actual"] },
      { href: "/tax", label: "Steuer-Vorschau", icon: "🧮" },
      { href: "/report", label: "Bericht", icon: "📄" },
    ],
  },
  {
    label: "Weitere",
    collapsed: true,
    items: [
      { href: "/notifications", label: "Hinweise & E-Mail", icon: "🔔" },
      { href: "/concentration", label: "Klumpenrisiko", icon: "🎯" },
      { href: "/forecast-accuracy", label: "Prognose-Güte", icon: "📉" },
      { href: "/custom-kpis", label: "Eigene Kennzahlen", icon: "🧩" },
      { href: "/contacts", label: "Kontakte", icon: "👥" },
      { href: "/settings", label: "Einstellungen", icon: "⚙️" },
      { href: "/diagnostics", label: "Selbsttest", icon: "🩺" },
    ],
  },
];

const matchesPath = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

/** Ist der Menüpunkt für den aktuellen Pfad aktiv (inkl. seiner Reiter)? */
export function isNavItemActive(item: Pick<NavItem, "href" | "match">, pathname: string): boolean {
  return [item.href, ...(item.match ?? [])].some((h) => matchesPath(pathname, h));
}

/** Reiter-Gruppe, zu der der Pfad gehört (oder null). */
export function tabsFor(pathname: string): TabDef[] | null {
  return TAB_SETS.find((set) => set.some((t) => matchesPath(pathname, t.href))) ?? null;
}

export function isTabActive(tab: TabDef, pathname: string): boolean {
  return matchesPath(pathname, tab.href);
}
