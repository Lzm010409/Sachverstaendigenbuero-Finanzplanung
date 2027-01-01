# Seiten & Logik – Handbuch

Dieses Dokument erklärt **jede Seite der App**: was sie zeigt, welche Funktionen
sie bietet und **wie sie rechnet** (Datenquellen und Formeln). Es richtet sich an
Nutzer *und* an Entwickler, die die Berechnungslogik nachvollziehen wollen.

> Kurzfassung der Rechenregeln steht in **[Grundkonzepte](#grundkonzepte)** –
> bitte zuerst lesen, danach ergeben die Seiten deutlich mehr Sinn.

---

## Inhalt

- [Grundkonzepte](#grundkonzepte) — Vorzeichen, Konten, Kategorien, Budgets vs. Planposten, die Prognose-Engine
- Navigation (seit 12/2026): Übersicht · **Planen** (Jahresplan, Budgets, Planposten, Szenarien) · **Ist** (Umsätze, Offene Posten, Import, Konten, Kategorien) · **Auswerten** (Liquiditätsvorschau, Soll/Ist, Steuer, Bericht) · **Weitere** (eingeklappt). Verwandte Seiten erscheinen als Reiter (`src/lib/navigation.ts`).
- Liquidität: [Übersicht](#übersicht--), [13-Wochen-Vorschau](#13-wochen-vorschau-forecast), [Fälligkeitskalender](#fälligkeitskalender-calendar), [Planung](#planung-planning), [Szenarien](#szenarien-scenarios), [Szenario-Vergleich](#szenario-vergleich-scenario-compare)
- Forderungen & Posten: [Offene Posten](#offene-posten-open-items), [Forderungen](#forderungen-receivables)
- Buchhaltung: [Umsätze](#umsätze-transactions), [Kategorien & Regeln](#kategorien--regeln-categories), [Budgets](#budgets-budgets), [Import](#import-import), [Konten](#konten-accounts)
- Auswertung & Berichte: [Auswertung](#auswertung-breakdown), [Plan/Ist](#planist-plan-actual), [Planungs-Check](#planungs-check-plan-check), [Steuer-Vorschau](#steuer-vorschau-tax), [Klumpenrisiko](#klumpenrisiko-concentration), [Prognose-Güte](#prognose-güte-forecast-accuracy), [Bericht](#bericht-report)
- System: [Benachrichtigungen](#benachrichtigungen-notifications), [Kontakte](#kontakte-contacts), [Einstellungen](#einstellungen-settings), [Selbsttest](#selbsttest-diagnostics)
- Sonstiges: [Drilldown](#drilldown-drilldown), [MCP-Connector & OAuth](#mcp-connector--oauth)
- [Automatisierung (Scheduler & Sync)](#automatisierung-scheduler--sync)

---

## Grundkonzepte

Diese Regeln gelten **überall** in der App.

### Geld & Vorzeichen
- Alle Beträge werden intern als **Ganzzahl in Cent** geführt (keine Float-Rundungsfehler).
- **Vorzeichen:** `positiv = Zufluss` (Einnahme), `negativ = Abfluss` (Ausgabe).
- Anzeige/Umrechnung kapseln `src/lib/money.ts` (`formatCents`, `parseAmountToCents`).

### Welche Konten zählen?
- Ein Konto hat die Flags `archived` und `excludedFromCalc`.
- Für **alle** Kennzahlen, Salden und die Prognose zählen nur Konten mit
  `archived = false` **und** `excludedFromCalc = false` (Konstante `INCLUDED_ACCOUNT`).
- **Kontostand eines Kontos** = `openingBalance` (Anfangssaldo zum `openingDate`) + Summe aller Umsätze.
- **Gesamtsaldo** = Summe der Kontostände aller einbezogenen Konten (`getTotalBalanceCents`).

### Kategorien und der „Geldtransfer"
- Kategorien sind reine **Labels** (Name, Art `INCOME`/`EXPENSE`, Farbe). Das Finanzielle (Budget) ist davon entkoppelt.
- Eine Kategorie kann als **`isTransfer` (neutraler Geldtransfer)** markiert sein.
  Umsätze solcher Kategorien (z. B. Umbuchungen zwischen eigenen Konten) zählen
  **nicht** als Einnahme/Ausgabe und fließen **nicht** in Prognose, KPIs oder
  Auswertung ein – sie bleiben aber im Kontostand. So blähen interne Transfers
  die Zahlen nicht auf. **Steuern sind kein Transfer** (echter Abfluss).
- **Soft-Delete:** gelöschte Kategorien/Budgets landen 30 Tage im Papierkorb.

### Die drei Planungs-Objekte (wichtig!)
| Objekt | Zweck | Wirkt in der Prognose? |
|---|---|---|
| **Budget** | Soll je Kategorie (mit Rhythmus & optionalem Zeitraum) – ungefähre Monatsbeträge | **Ja, automatisch als Restbudget** (siehe unten) |
| **Planposten** (`PlannedItem`) | konkrete Zahlung mit Datum, einmalig oder wiederkehrend | **Ja**, datumsgenau |
| **Offener Posten** (`OpenItem`) | unbezahlte Rechnung/Verbindlichkeit mit Fälligkeit | **Ja**, mit dem offenen Restbetrag (Terminierung siehe unten) |

**Restbudget statt Häkchen (ADR-0006):** Je Kategorie und Monat fließt nur der
**noch nicht gedeckte Teil** des Budgets in die Prognose:
`Restbudget = Monatsbudget − gebuchtes Ist (laufender Monat) − Planposten − offene Posten`
derselben Kategorie (inkl. Unterkategorien), nie negativ, gleichmäßig auf die
verbleibenden Tage des Monats verteilt. Zuflüsse **ohne Kategorie** (z. B.
sevDesk-Rechnungen) decken die Einnahmen-Budgets mit ab (größtes zuerst). Damit ist
Doppelzählung ausgeschlossen; der frühere Schalter „in Prognose einplanen" entfällt
(DB-Spalte `includeInForecast` bleibt ungenutzt bestehen). Umsetzung:
`src/lib/plan-events.ts` (`budgetRestEvents`), geladen über `getPlanEvents`.

### Die Prognose-Engine (`buildForecast`, `src/lib/forecast.ts`)
Reine Funktion, testbar, ohne DB-Zugriff. Sie erzeugt eine **tägliche** Saldo-Kurve:

1. **Startsaldo** = aktueller Gesamtsaldo aller einbezogenen Konten (`heute`).
2. **Zukünftige Ereignisse** bis zum Horizont – alle aus **einer** Quelle
   (`getPlanEvents`, `src/lib/queries.ts`), die auch Monatsmatrix, 13-Wochen-Vorschau
   und Zellen-Details nutzen:
   - alle aktiven **Planposten** (im jeweiligen Rhythmus/Intervall),
   - **offene Posten** (`scheduleOpenItems`): nur der offene Restbetrag;
     nicht fällig → am Fälligkeitsdatum; **Forderung 1–90 Tage überfällig → heute +
     erwartete Restdauer je nach eigenem Alter** (`expectedRemainingDays`: Median des Verzugs der
     Rechnungen, die nach ebenso vielen Tagen auch noch offen waren, minus verstrichene Tage; Historie
     = bezahlte Forderungen der letzten 12 Monate mit Zahldatum aus sevDesk; unter 10 Werten 14 Tage,
     bei weniger als 3 späteren Zahlern 60 Tage; ADR-0011); **Forderung > 90 Tage überfällig → nicht eingeplant** (nur als
     Risiko angezeigt); überfällige Verbindlichkeit → heute (vorsichtig),
   - **Restbudgets** (siehe oben).
3. **Szenario** (optional): Szenario-Planposten (zusätzlich oder einen Basis-Planposten
   ab Datum ersetzend, ADR-0008), Szenario-Budgets (ein Basis-Budget monatsgenau ab
   Datum mit anderem Betrag, vor der Restbudget-Berechnung, ADR-0009), dann globale Faktoren auf Zu-/Abflüsse,
   kategoriespezifische Faktoren und eine Verzögerung der Zuflüsse um *n* Tage.
4. Ergebnis: `points[]` (Tagessalden), `lowest` (Tiefpunkt), `endBalance`, Summen.

Transfers werden überall ausgeklammert.

### KPI-Zeitfenster
Die Durchschnitts-KPIs (`getKpis`) betrachten die **letzten 3 Monate**:
- `Ø Einnahmen/Monat` = Summe Zuflüsse / 3, `Ø Ausgaben/Monat` = Summe Abflüsse / 3,
- `Netto/Monat` = Ø Einnahmen − Ø Ausgaben,
- `Reichweite (Runway)` = `Saldo / −Netto` (nur wenn Netto negativ), sonst „unbegrenzt".

---

## Übersicht (`/`)

**Was sie zeigt:** Die Startseite – beantwortet vier Fragen: Wie viel Geld ist da?
Wird es knapp? Wie läuft der Monat? Was steht noch aus?

**Funktionen**
- **4 Standard-Kacheln:** Verfügbare Liquidität · Tiefster Stand (13 Wochen) ·
  Monatsergebnis (erwartet) = Ist bisher + geplanter Rest bis Monatsende · Offene
  Forderungen (davon überfällig). Weitere ~22 Kennzahlen über „KPIs anpassen"
  (Auswahl je Gerät in `localStorage`, Schlüssel `dash:kpis:v2`).
- **„Braucht Aufmerksamkeit":** die wichtigsten 5 Hinweise aller Bereiche
  (Fehler → Warnung → Info) statt einzelner Warnkästen; Link zu allen Hinweisen.
- **Zeitraum** (`src/lib/overview-range.ts`): „±6 Monate" (6 zurück + 6 voraus,
  blätterbar via `?offset`) oder **„Kalenderjahr"** (`?y=2027`, Jan–Dez, blätterbar
  laufendes Jahr −3 … +2). Darüber eine Summenzeile für den Zeitraum: Liquidität
  Anfang, Einzahlungen, Auszahlungen, Ergebnis, Liquidität Ende (im Kalenderjahr
  1.1./31.12.).
- **Szenario-Auswahl** (`?s=<id>`, `?s=basis` = Basis; ohne Parameter gilt das auf der
  Szenario-Seite aktivierte Szenario): Mit Szenario zeigen **Graph, Summenzeile und
  Monatstabelle die Szenario-Werte** (Faktoren und Szenario-Planposten wirken ab
  morgen, vergangene Monate bleiben Ist); die Basis läuft als gestrichelte
  Vergleichslinie mit und steht in der Summenzeile als „Basis …" darunter.
  Kennzahlen-Kacheln und Budget-Status bleiben Basis/Ist.
- **Cashflow-Chart**: Balken realisiert vs. geplant + Liquiditäts-Linie +
  Mindestliquiditäts-Schwelle (+ Basis-Linie, wenn ein Szenario gewählt ist).
- **Budget-Status-Karte:** Monat wählbar (`?bm`), Balken je Kategorie mit Ist/Soll/
  Hochrechnung; weißer Hintergrund, nur der Balken trägt die Ampel; Ausgaben zuerst,
  sortiert nach erwarteter Überschreitung in €.
- **Monatsmatrix** je Kategorie + Spalte **„% Jahr"**; Planmonate sind mit „Plan"
  gekennzeichnet und bekommen **keine Ampel**; Legende unter der Tabelle. Details
  (realisiert/geplant, Einzelbuchungen) zeigt der Hover je Zelle.

**Ampel (ADR-0006, `src/lib/budget-color.ts`)** – überall, wo Ist gegen Soll steht:
- Ausgaben: bis 100 % grün, bis 110 % gelb, darüber rot.
- Einnahmen: ab 100 % grün, 90–100 % neutral, 75–90 % gelb, darunter rot.
- Künftige Zeiträume neutral; laufende Zeiträume gegen das **zeitanteilige** Soll
  (z. B. Tag 14/31). Ausnahme Monatsmatrix: der laufende Monat enthält Ist + Plan-Rest
  und wird daher gegen das volle Monatssoll bewertet.

**Hochrechnung laufender Monat (`src/lib/budget-projection.ts`):** maßgeblich ist,
welcher Anteil der Monatssumme in den drei Vormonaten bis zum heutigen Kalendertag
üblicherweise schon gebucht war (`bookedShareByDay`). ≥ 95 % (z. B. Gehälter) →
Hochrechnung = Ist (bzw. Budget, solange diesen Monat noch nichts gebucht ist);
sonst Ist + (1 − Anteil) × Monatsbudget; ohne Historie Ist + Monatsbudget ×
Restanteil des Monats. Status Ausgaben: > 110 % „über Budget", > 100 % „knapp drüber".

**Rechenlogik (Cashflow-Matrix, `getCashflowMatrix`)**
- Vergangene/laufende Monate: **realisierte** (gebuchte) Umsätze.
- Laufender/künftige Monate: **geplant** = Planposten (ab morgen) + offene Posten + Restbudgets aus `getPlanEvents`.
- **Liquiditäts-Start/-Ende je Monat:** ein durchgehender „Liquiditäts-Walk", **verankert
  am aktuellen Kontostand** – d. h. der heutige Saldo ist der Fixpunkt, von dem aus
  vorwärts (Prognose) und rückwärts (Ist) gerechnet wird. Dadurch stimmt „Liquidität
  heute" exakt mit dem Kontostand überein.
- **KPIs:** siehe `getDashboardKpis` (unten).

**Die ~22 KPIs (`src/lib/dashboard-kpis.ts`)** – Auswahl:
Verfügbare Liquidität · Ø Einnahmen/Ausgaben/Netto pro Monat · Reichweite · Working
Capital (`Saldo + Forderungen − Verbindlichkeiten`) · Einnahmen/Ausgaben/Netto
laufender Monat · Umsatzwachstum MoM · Ausgabenquote (`Ausgaben/Einnahmen`) · offene
& überfällige Forderungen · **DSO** · offene Verbindlichkeiten · fällig in 30 Tagen ·
**Liquiditätsdeckung** = `(Saldo + Forderungen) / Verbindlichkeiten` · Prognose 30/90 T
· 13-Wochen-Tiefpunkt · Liquiditätspuffer (`Saldo − Mindestbestand`) · USt-Zahllast
(nächste Fälligkeit) · Klumpenrisiko Top-1.

---

## 13-Wochen-Vorschau (`/forecast`)

**Was sie zeigt:** Rollierende Wochenvorschau der Liquidität (Standard 13 Wochen).

**Funktionen:** Woche für Woche Start-/Endliquidität, Zufluss/Abfluss (realisiert vs.
geplant), Anteil aus überfälligen Forderungen, Markierung der Unterschreitung der
Mindestliquiditäts-Schwelle; optional pro Szenario.

**Rechenlogik (`getWeeklyForecast`)**
- Basis ist die tägliche Prognose (`getForecast(Wochen·7+7)`), aggregiert auf **Kalenderwochen** (Montag-Start).
- **Laufende Woche:** bereits gebuchte Umsätze (Mo–heute) = *realisiert*; der Rest = *geplant*.
- **Überfällige Forderungen** werden von der Engine auf „heute" gezogen und erscheinen in der aktuellen Woche.
- Startsaldo = aktueller Gesamtsaldo.

---

## Fälligkeitskalender (`/calendar`)

**Was sie zeigt:** Tages-Agenda der nächsten ~8 Wochen mit fälligen Zahlungen.

**Rechenlogik (`getPaymentCalendar`)**
- Quellen: **offene Posten** (Forderung = Zufluss, Verbindlichkeit = Abfluss; nur
  offener Rest `amount − paidAmount`, Fälligkeit = `dueDate`) und **Planposten**
  (Vorkommen im Zeitraum). Überfällige Posten erscheinen am ersten Tag.
- Je Tag: Zufluss-/Abfluss-Summe und Netto; gesamt In/Out über den Zeitraum.

---

## Planung (`/planning`)

**Was sie zeigt:** Alle **Planposten** (wiederkehrende/einmalige Cashflows).

**Funktionen**
- Anlegen mit: Bezeichnung, Richtung (Ein/Aus), Betrag, **Rhythmus**
  (einmalig/wöchentlich/monatlich/quartalsweise/jährlich) + **Intervall** („jede n-te"),
  Ab-/Bis-Datum, optionale Kategorie.
- **Inline bearbeiten**, pausieren/aktivieren, löschen.
- **Umwandeln:** „→ Budget ▾" mit **kopieren** (Quelle bleibt) oder **verschieben** (Quelle weg).

**Rechenlogik:** Planposten fließen **immer** in die Prognose ein (siehe Engine).
Der Rhythmus erzeugt Vorkommen via `occurrencesBetween` (`src/lib/recurrence.ts`).

---

## Szenarien (`/scenarios`)

**Was sie zeigt:** Simulations-Profile (z. B. Best/Base/Worst Case).

**Funktionen/Logik:** Ein Szenario definiert `inflowFactor` (Faktor auf Zuflüsse),
`outflowFactor` (Faktor auf Abflüsse), `inflowShiftDays` (Zuflüsse um *n* Tage nach
hinten verschieben) sowie **kategoriespezifische Faktoren**, die den globalen Faktor
überschreiben. Die Engine wendet diese beim Verbuchen jeder Zahlung an.

**Szenario-Planposten** (ADR-0008) werden je Szenario-Karte gepflegt: Art
„Zusätzliche Zahlung" (Name, Betrag, Rhythmus, ab/bis, Kategorie) oder „Betrag ändern:
<Planposten>" (neuer Betrag ab/bis; Rhythmus, Zahltermine und Kategorie kommen vom
Basis-Posten). Das Formular nutzt dieselbe Logik wie das MCP-Werkzeug
`create_scenario_planned_item`; „×" deaktiviert einen Szenario-Planposten (weich).

**Szenario-Budgets** (ADR-0009): „Budget" wählen, neuer Betrag je Periode (0 =
entfällt), ab Monat, optional bis. Gilt monatsgenau; davor und danach das
Basis-Budget. Mehrere Änderungen desselben Budgets werden nacheinander gelegt.
Formular nutzt `create_scenario_budget`; „×" deaktiviert (weich). Für Kostenwegfall
ab einem Datum gedacht – Kategorie-Faktoren wirken dagegen ganzjährig.

---

## Szenario-Vergleich (`/scenario-compare`)

**Was sie zeigt:** Mehrere Szenarien **nebeneinander** – Endliquidität, Tiefpunkt,
Schwellen-Unterschreitung – als Vergleichstabelle/Kurven. Rechnet je Szenario eine
eigene Prognose (`getForecast(..., scenarioId)` / `getWeeklyForecast`).

---

## Offene Posten (`/open-items`)

**Was sie zeigt:** Forderungen (`RECEIVABLE`) und Verbindlichkeiten (`PAYABLE`) mit
Fälligkeit, offener Rest, Mahnstufe, Quelle.

**Funktionen:** Paginierung + Filter; anlegen/bearbeiten; als **bezahlt** markieren
(auch Teilzahlung über `paidAmount`); Mahnstufe setzen. Viele Posten kommen per
**sevDesk-Sync** (Rechnungen/Belege, seitenweise geladen – sevDesk liefert höchstens
1000 Objekte je Abruf). Offene Posten speisen Prognose, Kalender und Forderungs-KPIs.

---

## Forderungen (`/receivables`)

**Was sie zeigt:** Forderungsmanagement mit **Alterstruktur (Aging)**, DSO und Mahnwesen.

**Rechenlogik (`getReceivablesReport`)**
- **Offen gesamt** / **überfällig**: Summe der offenen Reste; überfällig, wenn
  `Fälligkeit < heute` (Tage überfällig = `(heute − dueDate)` in Tagen).
- **Aging-Buckets:** Einordnung nach Tagen bis/seit Fälligkeit.
- **DSO (Days Sales Outstanding):** Ø **Zahlungsdauer** aus *bezahlten* Forderungen =
  `Zahldatum − Ausstellungsdatum` (Mittelwert in Tagen). Schätzt, wie lange Kunden im Schnitt brauchen.

---

## Umsätze (`/transactions`)

**Was sie zeigt:** Alle gebuchten Bankumsätze.

**Funktionen**
- **Filter** (Konto, Kategorie, Status „unkategorisiert", Freitext) – wirken **sofort
  bei Änderung** (kein „Filter"-Button) und werden **pro Seite im App-Speicher gemerkt**.
- **Verstellbare Seitengröße** (25/50/100/200) auf allen paginierten Seiten.
- **Kategorisieren einzeln** oder per **Multiselect** (mehrere auf einmal).
- Kategorie-Auswahl überall in **Einnahmen/Ausgaben gegliedert** (optgroups).
- **Stabilität:** Kategorisieren läuft **optimistisch** über eine schlanke API-Route
  (`/api/transactions`, `updateMany`) statt Server-Action-Vollrender – vermeidet
  503-Fehler und Sortiersprünge. Sortierung stabil (Datum, dann `id`).

**Logik:** Ein Umsatz zählt als Einnahme/Ausgabe je nach Vorzeichen; Kategorie ist
optional; Umsätze in `isTransfer`-Kategorien sind neutral. Dedup beim Import via `importHash`.

---

## Kategorien & Regeln (`/categories`)

**Was sie zeigt:** Kategorien (nach Einnahmen/Ausgaben getrennt) + **Auto-Kategorisierungs-Regeln**.

**Funktionen**
- Kategorie anlegen (Name, Art, Farbe, optional **Geldtransfer**), Soft-Delete + Papierkorb.
- **Regeln** mit **verschachtelten Bedingungs-Bäumen**: Gruppen mit **UND/ODER**,
  optional **NICHT**, beliebig tief. Bedingungstypen:
  - **Text** (Gegenpartei / Verwendungszweck / „Gegenpartei o. Zweck"): enthält /
    enthält nicht / ist genau / beginnt mit / endet mit / **Regex**,
  - **Betrag** (auch **Absolutbetrag**): >, ≥, <, ≤, =, **zwischen**,
  - **Konto**, **Wochentag**, **Monat**, **Datum** (vor/nach/zwischen).
  Mit **Live-Klartext-Vorschau**; bestehende Regeln als Satz lesbar + editierbar.
- „Regeln auf offene Umsätze anwenden" und „Aus kategorisierten Umsätzen lernen".

**Rechenlogik (`src/lib/rule-expr.ts`, `categorize`)**
- Regeln werden nach **Priorität** (aufsteigend) geprüft; die **erste** Regel, deren
  Bedingungs-Baum zutrifft, gewinnt und setzt die Kategorie.
- Textvergleiche sind case-insensitiv; `CONTAINS` erkennt zusätzlich das `/regex/`-Format.
- Regeln greifen automatisch beim **Import** (Datei) und beim **sevDesk-Sync** auf neue Umsätze.

---

## Jahresplan (`/plan`)

**Was sie zeigt:** Die zentrale Planungsseite – Kategorien (gruppiert nach
Überkategorie, Einnahmen oben, Ausgaben unten) × 12 Monate eines Jahres
(`?y=`, aktuelles Jahr −1 bis +2), dazu „Ø Ist 3 M." und Summen; unten Summe
Einnahmen, Summe Ausgaben und Ergebnis je Monat.

**Bedienung:** Klick auf einen Betrag → neuer Monatsbetrag → Enter. Der Wert gilt
**ab diesem Monat** für alle Folgemonate. Vergangene Monate sind grau und fest.
● markiert Monate mit zusätzlichen Planposten (Tooltip zeigt die Summe).

**Rechenlogik (`src/lib/annual-plan.ts`)**
- Zellwert = Summe der Monatsbudgets (Jahreswert / 12) aller aktiven Budgets der
  Kategorie, die den Monat überschneiden – dieselbe Regel wie beim Restbudget.
- Ändern (`planFromMonthOps`, `applyPlanFromMonth`): laufende Budgets enden am
  Vortag, später beginnende wandern in den Papierkorb, neues Monatsbudget
  „<Kategorie> ab MM/JJJJ" (Notiz „aus Jahresplan"); 0 € beendet nur. Alles in
  einer DB-Transaktion. Per MCP: `set_plan_from_month`.

---

## Budgets (`/budgets`)

**Was sie zeigt:** Budgets = Soll je Kategorie. Reiter: Budgets | Planposten | Plan aus Ist übernehmen.

**Funktionen**
- Anlegen (hinter „+ Neu"): Titel, Art, **Betrag je Periode**, Rhythmus
  (Woche/Monat/Quartal/Jahr), optionaler **Zeitraum** (ab/bis), optionale Kategorie.
- Inline bearbeiten, deaktivieren, Soft-Delete + Papierkorb (Scheduler löscht nach
  30 Tagen endgültig).
- **Umwandeln:** „→ Planposten ▾" (kopieren/verschieben).
- Budgets fließen automatisch als **Restbudget** in die Prognose (Grundkonzepte).

**Rechenlogik**
- Interne Normalisierung auf **Jahreswert** = `Betrag × Perioden/Jahr`
  (Woche 52, Monat 12, Quartal 4, Jahr 1). **Monatsbudget** = Jahreswert / 12.
- Mehrere Budgets je Kategorie werden **addiert**.
- Nur Budgets, die am Stichtag im Zeitraum liegen, zählen.

---

## Import (`/import`)

**Was sie zeigt:** Upload von Kontoauszügen.

**Funktionen/Logik**
- Formate: **CSV** (Auto-Spaltenerkennung für Sparkasse, VR-Bank, DKB, Commerzbank,
  ING …), **CAMT.053 (XML)**, **MT940 (.sta)**.
- **Duplikaterkennung** über `importHash` (Konto+Datum+Betrag+Zweck+Gegenpartei).
- Beim Import werden **aktive Regeln** direkt auf die neuen Umsätze angewandt.

---

## Konten (`/accounts`)

**Was sie zeigt:** Alle Konten mit Anfangssaldo und aktuellem Kontostand.

**Funktionen/Logik:** anlegen/bearbeiten/archivieren; Flag **`excludedFromCalc`**
(Konto sichtbar/synchronisiert, zählt aber **nicht** in Saldo/Prognose/Auswertung).
Kontostand = `openingBalance` + Summe der Umsätze.

---

## Auswertung (`/breakdown`)

**Was sie zeigt:** **Ist-Umsätze** je Kategorie und Zeitraum (Woche/Monat/Jahr,
blätterbar) mit **Budgetverbrauch**.

**Funktionen**
- Umschalter Granularität; Perioden verlinken in den **Drilldown**.
- **Zellfarbe** = Budgetverbrauch je Zeitraum (grün im Rahmen, rot überzogen; bei
  Einnahmen umgekehrt).
- Spalte **„% Jahr"** = Anteil des Jahresbudgets, im laufenden Kalenderjahr erreicht/verbraucht.
- **Hover je Kategorie:** Popover mit **Soll/Ist je Zeitraum** + Jahres-Summe.
- **Ecke unten rechts:** Gesamt-**Budgetauslastung (Jahr)** getrennt für Einnahmen
  und Ausgaben = `Σ Ist / Σ Jahresbudget` (nur Kategorien mit Budget; Ausgaben rot > 100 %).

**Wichtig:** Diese Seite ist **reine Ist-Betrachtung gegen Budget** – **keine**
Planposten, **keine** Prognose. Sie beantwortet „Halte ich meine Budgets ein?".

---

## Plan/Ist (`/plan-actual`)

**Was sie zeigt:** Geplante gegen gebuchte Werte je Kategorie für **einen Monat** (blätterbar).

**Rechenlogik (`getPlanVsActual`)**
- **Ist** = gebuchte Umsätze des Monats (einbezogene Konten).
- **Plan** je Kategorie mit **Vorrang für das Budget**: existiert ein Budget
  (Monatsbetrag = Jahreswert/12, sofern der Zeitraum den Monat überschneidet), zählt
  **nur** dieses als Soll; **ohne** Budget greift der aktive **Planposten** der
  Kategorie. So gibt es je Kategorie **genau eine** Plan-Quelle (keine Doppelzählung).
  Plan/Ist ist ein Soll-Ist-Vergleich, kein Cashflow-Forecast.
- **Laufender Monat:** die Ampel bewertet das Ist gegen das **zeitanteilige** Soll
  (Tag x von y); die Zahlenspalten zeigen weiter das volle Monatssoll.
- **Abweichung** = Ist − Plan (Vorzeichen folgt dem Betrag).

---

## Planungs-Check (`/plan-check`)

**Was sie zeigt:** Abgleich der Plandaten mit den **echten Umsätzen** – mit 1-Klick-Übernahme. Zwei Tabs:

**Tab „Nach Kategorie" (`getPlanReview`)**
- Je Kategorie: **Ø-Ist der letzten 3 vollen Monate** (inkl. der drei Einzelmonate)
  gegen den aktuellen Plan (**Budget + Planposten**), Differenz und ein Vorschlag
  (*neu / anpassen / unregelmäßig / kein Ist*).
- Pro Zeile Betrag prüfen und **als Budget** oder **als Planposten** übernehmen.
  **Idempotent:** vorhandenes Budget/Planposten wird **aktualisiert statt verdoppelt**.

**Tab „Nach Empfänger" (`detectRecurring`)**
- Automatisch erkannte **wiederkehrende Zahlungen je Gegenpartei** mit **echtem
  Rhythmus** → als Planposten übernehmen (präziser Zahlungstakt, auch quartals-/jährlich).

**Erkennungslogik (Wiederkehrer):** je Gegenpartei über 12 Monate; ≥3 Vorkommen,
stabiler Betrag (Abweichung ≤ 30 % um den **Median**), regelmäßiger Abstand. Der
mittlere Abstand wird klassifiziert: ~7 T → wöchentlich, ~30 T → monatlich, ~90 T →
quartalsweise, ~365 T → jährlich. Vorschlagsbetrag = Median.

> Unterschied der Tabs: „Nach Kategorie" = Budget-/Soll-Sicht (Monatsschnitt),
> „Nach Empfänger" = präziser Cashflow (richtiger Takt) für die Prognose.

---

## Steuern (`/tax`)

**Was sie zeigt:** **USt-Zahllast je Voranmeldungszeitraum** (Fälligkeit = 10. des Folgemonats,
mit Dauerfristverlängerung einen Monat später; Einstellung `tax.vatExtension`) und die **Steuerrücklage**.

**Führende Quelle (ADR-0012):** BWA und USt-Voranmeldung des Steuerberaters. Kontobuchungen ändern auf dieser Seite keinen Betrag.

**Rechenlogik (`getVatForecast`, `src/lib/vat-sources.ts`)**
- **Voranmeldung vorhanden:** Umsatzsteuer, Vorsteuer und Zahlbetrag (Kennziffer 83) aus dem BWA-PDF.
  „Bezahlt am“ = Abbuchung mit genau diesem Betrag bis 45 Tage nach Fälligkeit, sonst bleibt sie offen.
- **Abgelaufener Monat ohne Voranmeldung:** der höhere Wert aus sevDesk und dem Schnitt der letzten drei
  Voranmeldungen; Dezember abzüglich der angerechneten Sondervorauszahlung.
- **Sondervorauszahlung** fürs neue Jahr: laut Antrag im Dezemberbericht, sonst ein Elftel der USt des Vorjahres.
- Die Schätzung nutzt **bevorzugt echte sevDesk-Steuerbeträge** (nur Belege/Rechnungen in EUR mit MwSt > 0):
  `USt auf Erlöse` (Output) und `Vorsteuer` (Input) je Monat.
- **Ohne Token:** Schätzung aus den gebuchten Umsätzen bei einheitlichem Satz –
  Netto = `Brutto / (1 + Satz)`, USt = Brutto − Netto.
- **Zahllast** = `USt auf Erlöse − Vorsteuer` (positiv = zahlen). Zyklus standardmäßig monatlich.
- Abgelaufene, noch nicht fällige Zeiträume sind immer enthalten, auch wenn weniger Rückblick angefragt ist.

**Steuerrücklage (ADR-0011, `src/lib/tax-reserve.ts`, MCP `get_tax_reserve`)**
- Summe aus: erwarteter Abschlusszahlung je abgelaufenem Jahr (nicht „erledigt“), laufendem Jahr anteilig nach
  abgelaufenen Monaten, unbezahlter Zahllast abgelaufener USt-Zeiträume und offener Sondervorauszahlung.
- **Kontostand nach Rücklage** = Liquidität − Rücklage, günstig und pessimistisch. Erwartete Erstattungen
  mindern die Rücklage nicht; festgesetzte Vorauszahlungen gelten als bezahlt.
- Nur Anzeige, kein Abfluss in der Prognose: dort stehen die Zahlungen als Planposten.

**Geplante Steuerzahlungen (`src/lib/tax-payments.ts`)**
- Planposten der Kategorien Einkommensteuer, Gewerbesteuer und Umsatzsteuer je Monat, zwölf Monate voraus;
  daneben die USt laut Voranmeldung bzw. Schätzung zum Vergleich.

**Ausgelesene BWA-Werte (`src/lib/bwa-overview.ts`)**
- Je Monat alle Zeilen des PDFs samt Voranmeldung. „Summen geprüft“ = Einzelzeilen ergeben die Summen;
  „Vormonate geändert“ = aufgelaufener Wert passt nicht zum Vormonat; „BWA fehlt“ = kein Bericht.

**Ertragsteuer-Schätzung (ADR-0010, `src/lib/tax-estimate.ts`, `src/lib/income-tax.ts`)**
- Je Jahr mit **Steuerprofil** (Angaben aus dem letzten Bescheid, MCP `set_tax_profile`): erwartete
  **Abschlusszahlung** = ESt + Soli + KiSt − anrechenbare Lohnsteuer − festgesetzte ESt-Vorauszahlungen,
  plus GewSt − festgesetzte GewSt-Vorauszahlungen. Plus = Nachzahlung.
- **Gewinn** = Ergebnis des letzten **BWA-Kurzberichts** (PDF-Upload auf der Seite oder MCP `set_bwa_report`)
  + gewinnwirksamer Saldo der Monate danach aus der Monatsmatrix (Vergangenheit Ist, Zukunft Plan, Basis ohne
  Szenario; Kategorien mit „nicht gewinnwirksam“ ausgenommen) − restliche AfA (AfA-Durchschnitt der BWA)
  + Korrektur laut Profil + die bis zum BWA-Monat gezahlte Gewerbesteuer, weil die BWA sie als Ausgabe bucht,
  steuerlich aber nicht abziehbar ist (in beiden Varianten). **Günstig** zusätzlich − erwartete Abschlussbuchungen
  laut Profil (`expectedClosing`); ohne diese Angabe unterscheiden sich die Varianten nur durch Monate ohne BWA.
- **Monate ohne BWA (ADR-0012):** Ist/Plan plus die übliche Abweichung der Buchungen zur BWA; pessimistisch
  mindestens der durchschnittliche BWA-Gewinn je Monat. Bezug: eigenes Jahr ab sechs BWA-Monaten, sonst mit Vorjahr.
- **Steuer:** § 32a-Tarif (2024–2026; spätere Jahre mit dem letzten Tarif, Hinweis), Splitting,
  Günstigerprüfung Kinderfreibetrag/Kindergeld, § 35 (4 × Messbetrag, max. GewSt bzw. ESt), Soli mit
  Freigrenze/Milderungszone, KiSt ohne § 35; GewSt: Gewinn auf 100 € abgerundet − 24.500 € × 3,5 % × Hebesatz.
- **Verlauf:** gespeichert bei BWA-Upload, Profiländerung, „Neu berechnen“ und einmal je Woche (Scheduler).
  Ein verknüpfter Planposten „Nachzahlung (Schätzung)“ wird nachgeführt: Betrag = pessimistische
  Abschlusszahlung, nie unter der Untergrenze aus dem Profil.
- Auch im Wochenbericht als Hinweis je Jahr.

---

## Klumpenrisiko (`/concentration`)

**Was sie zeigt:** Erlöskonzentration nach Auftraggeber (Abhängigkeit von einzelnen Kunden).

**Rechenlogik (`getConcentration`)**
- Erlöse je Auftraggeber über die letzten *n* Monate (nur Einnahme-Kategorien).
- **Anteil** = Erlös des Auftraggebers / Gesamterlös.
- **HHI (Herfindahl-Hirschman-Index, 0…10000)** = Σ (Anteil in % )² – Konzentrationsmaß
  (hoch = starke Abhängigkeit). Zusätzlich **Top-1-/Top-3-Anteil** und aktuell offene
  Forderung je Auftraggeber.

---

## Prognose-Güte (`/forecast-accuracy`)

**Was sie zeigt:** Wie gut die Prognose die spätere Realität getroffen hat.

**Rechenlogik (`snapshots.ts`)**
- Zum Monatsanfang wird ein **Snapshot** der für ein Zieldatum (Horizont in Tagen)
  prognostizierten Liquidität gespeichert (idempotent je Zielmonat/Horizont).
- Später wird der **Ist-Wert** nachgetragen.
- **Abweichung** = `Ist − Prognose`; **Abweichung %** = `Abweichung / |Prognose|`.

---

## Bericht (`/report`)

**Was sie zeigt:** Kompakter **Liquiditätsbericht** (druck-/PDF-tauglich) – Kennzahlen,
Forderungs-Aging, USt-Vorschau u. a. auf einer Seite. Aggregiert bestehende
Auswertungen (`analytics`, `receivables`, `tax`) für Ausdruck/Weitergabe.

---

## Benachrichtigungen (`/notifications`)

**Was sie zeigt:** Übersicht der Alarme/Digests und deren Konfiguration.

**Logik:** Der Scheduler versendet einen **Wochen-Digest** und **Alarme** (z. B.
drohende Unterschreitung der Mindestliquidität). Regeln/Schwellen kommen aus den
Planungs-Einstellungen; Versand per E-Mail (Nodemailer).

---

## Kontakte (`/contacts`)

**Was sie zeigt:** Aus **Pipedrive** synchronisierte Kontakte (Personen/Organisationen),
paginiert und durchsuchbar. Dienen u. a. der Zuordnung/Anzeige bei Posten.

---

## Einstellungen (`/settings`)

**Was sie zeigt/kann:** Integrations-Zugangsdaten und Planungs-Parameter.
- **Integrationen:** sevDesk (Token/Domain) für Rechnungen/Belege/Umsätze, Pipedrive für Kontakte.
- **Planung:** **Mindestliquiditäts-Schwelle** (Basis für Warnungen), USt-Einstellungen
  (Satz, Rhythmus, Besteuerungsart, Dauerfristverlängerung),
  Sync-Optionen (täglicher Abgleich an/aus, Stunde).
- Zugangsdaten liegen im `Setting`-Schlüssel-Wert-Speicher bzw. in Umgebungsvariablen.

---

## Selbsttest (`/diagnostics`)

**Was sie zeigt:** Automatische **Datenintegritäts-Prüfungen** (`runDiagnostics`):
z. B. keine negativen Budgets, gültige Kategoriefarben, gültige Regel-Bedingungen,
offene Posten mit positivem Betrag, bezahlter Anteil im gültigen Bereich, u. v. m.
Auch als API (`/api/diagnostics`, token-/sessiongeschützt) abrufbar.

---

## Drilldown (`/drilldown`)

**Was sie zeigt:** Detail-Aufschlüsselung hinter einer Kennzahl oder einem Zeitraum
(z. B. „welche Bewegungen stecken in diesem Monat / dieser KPI?"). Von Übersicht und
Auswertung verlinkt (`?metric=…` bzw. `?metric=range&from=…&to=…`). Nutzt u. a.
`anomalies.ts` zur Hervorhebung auffälliger Buchungen.

---

## MCP-Connector & OAuth

**Zweck:** Lese- **und** Schreibzugriff für KI-Assistenten (claude.ai, ADR-0007), damit
Finanzanalysen und Planungsänderungen aus jeder Session möglich sind.

- **`/api/mcp`** – Remote-MCP-Server (JSON-RPC, Version 2.0.0). Werkzeuge in
  `src/lib/mcp-tools.ts` (JSON-Schema + Zod-Validierung, `readOnlyHint` je Werkzeug):
  - **Lesen:** `get_liquidity_kpis`, `get_forecast`, `get_open_items_aging`,
    `get_tax_preview`, `get_budgets`, `get_summary`, `list_accounts` (IBAN maskiert),
    `list_categories`, `list_transactions` (Einzelbuchungen, Filter, max. 500),
    `list_budgets`, `list_planned_items`, `list_open_items`, `list_rules`,
    `list_scenarios`, `get_cashflow_matrix`, `get_plan_vs_actual`,
    `get_category_breakdown`, `get_budget_status`, `get_planning_settings`.
  - **Schreiben:** `create/update/delete/restore_budget`, `create/update_planned_item`,
    `create/update/delete/restore_category`, `create/update_rule`,
    `set_transaction_category`, `create/update_open_item`, `create/update_scenario`,
    `set_scenario_category_factor`, `create/update_scenario_planned_item`, `update_planning_settings`;
    Auswertung mehrerer Szenarien über einen Zeitraum: `get_scenario_comparison`
    (vergangene Tage = Ist, künftige = Plan; Rechenweg in `src/lib/scenario-range.ts`).
  - **Leitplanken:** Löschen nur weich (Papierkorb bzw. `active=false`), kein
    endgültiges Löschen; Integrations-Zugangsdaten weder lesbar noch schreibbar;
    Überkategorien nicht bebuchbar; Beträge in EUR; jede Schreibaktion wird geloggt
    (`mcp_write`, Werkzeug + ID) und invalidiert den Seiten-Cache.
- **OAuth 2.1 (App-eigener Server, `/api/oauth/*`):** Authorization-Code + **PKCE**,
  Dynamic Client Registration, Discovery über `/.well-known/…`. Bearer-JWT oder
  statisches `MCP_TOKEN` im Header → Lesen und Schreiben. Statisches Token per
  `?token=` → **nur Lesen** (URLs landen in Logs). Sonst `401` + `WWW-Authenticate`.

---

## Automatisierung (Scheduler & Sync)

Läuft in der Node-Runtime (`src/lib/scheduler.ts`, gestartet über `instrumentation.ts`),
Prüfung alle 30 Minuten:
- **Täglicher Datenabgleich** (Standard 04:00 UTC, abschaltbar): zieht neue sevDesk-
  Belege/Umsätze und Pipedrive-Kontakte; wendet Regeln auf neue Umsätze an.
- **Wochen-Digest** + **Alarme** per E-Mail.
- **Forecast-Snapshots** für die Prognose-Güte.

---

## Datenmodell (Kurzüberblick)

`Account`, `Transaction`, `Category`, `Budget`, `Rule` (mit JSON-Bedingungsbaum),
`PlannedItem`, `OpenItem`, `Contact`, `Scenario` (+ `ScenarioCategoryAdjustment`),
`ForecastSnapshot`, `Setting`, sowie `OAuthClient`/`OAuthCode`/`OAuthToken`.
Schema: `prisma/schema.prisma`. Alle Beträge Int/Cent, Vorzeichen wie oben.
