# ADR-0008: Szenario-Planposten (zusätzlich und ersetzend)

## Status
Angenommen

## Datum
2026-12-14

## Kontext
Szenarien kannten nur Faktoren (alle Zu-/Abflüsse oder je Kategorie) und einen
Zahlungsverzug. Typische Planungsfragen ließen sich damit nicht abbilden, z. B.
„neue Fahrzeugfinanzierung 620 €/Monat ab 01.03.2027" oder „Gehalt X ab
01.01.2027 auf 1.211,50 € anheben".

## Entscheidung
- Neue Tabelle `ScenarioPlannedItem` (rein additiv, Migration
  `20261214200631_szenario_planposten`).
- **Zusätzlicher Posten** (`replacesId` leer): eigene Termine nach Rhythmus.
- **Ersetzender Posten** (`replacesId` gesetzt): behält die Zahltermine des
  Basis-Planpostens und ändert im Zeitraum [startDate, endDate ?? Ende des
  Basis-Postens] nur den Betrag; davor und danach gilt der Basis-Posten.
- Umsetzung als reine Funktion `applyScenarioItems` (`plan-events.ts`, getestet),
  eingebunden über `getPlanEvents(horizont, scenarioId)` – damit wirken
  Szenario-Posten in Prognose, 13-Wochen-Vorschau, Monatsmatrix (Vergleichslinie)
  und Szenario-Vergleich gleich. Restbudgets derselben Kategorie werden durch
  Szenario-Posten gedeckt (keine Doppelzählung).
- Pflege per MCP (`create_scenario_planned_item`, `update_scenario_planned_item`,
  Löschen = `active=false`), Auswertung per `get_scenario_comparison`
  (Zeitraum frei wählbar, z. B. ein Kalenderjahr). Anzeige auf der Szenarien-Seite.

## Verworfene Alternativen
- **Kategorie-Faktoren als Annäherung:** wirken ab sofort statt ab Datum und
  verändern alle Posten der Kategorie.
- **Szenario-Posten als normale Planposten mit Kennzeichen:** würde die Basis-
  Prognose verfälschen bzw. überall Filter erfordern.

## Konsequenzen
- Kombinierte Szenarien entstehen, indem ein Szenario mehrere Posten bekommt.
- Wird ein Basis-Planposten gelöscht, entfallen seine Ersatzposten (Cascade).
