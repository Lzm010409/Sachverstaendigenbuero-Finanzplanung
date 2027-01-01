# ADR-0009: Szenario-Budgets (Budget ab Datum ändern)

## Status
Angenommen

## Datum
2026-12-15

## Kontext
Wegfallende Kosten (z. B. Benzin, Wartung und Versicherung eines verkauften
Fahrzeugs ab 04/2027) laufen über Budgets, nicht über Planposten. Szenarien
konnten das nur annähern:
- **positive Szenario-Planposten** in einer Ausgaben-Kategorie zählen als
  Einzahlung und mindern das Budget nicht (Einzahlungen künstlich erhöht),
- **Kategorie-Faktoren** wirken ganzjährig ohne Datum (Ersparnis schon ab
  Januar, auch im laufenden Monat).

## Entscheidung
- Neue Tabelle `ScenarioBudget` (rein additiv, Migration
  `20261215140000_szenario_budgets`).
- **Ersetzendes Budget** (`replacesId` gesetzt): gilt monatsgenau vom Monat von
  `startDate` bis zum Monat von `endDate` (bzw. Ende des Basis-Budgets) mit neuem
  Betrag je Periode; Art, Kategorie und Rhythmus kommen vom Basis-Budget, davor
  und danach gilt das Basis-Budget. Mehrere Ersatz-Budgets für dasselbe
  Basis-Budget werden nach Beginn hintereinander gelegt (z. B. E-Auto ab März,
  zusätzlich Verkauf ab April). Betrag 0 = Budget entfällt.
- **Zusätzliches Budget** (`replacesId` leer): eigenes Budget mit Zeitraum.
- Umsetzung als reine Funktion `applyScenarioBudgets` (`plan-events.ts`,
  getestet), eingebunden in `getPlanEvents(horizont, scenarioId)` vor der
  Restbudget-Berechnung – wirkt damit in Prognose, Monatsmatrix,
  Szenario-Vergleich und Übersicht gleich.
- Pflege per MCP (`create_scenario_budget`, `update_scenario_budget`, Löschen =
  `active=false`) und auf der Szenarien-Seite (Formular legt Ersatz-Budgets an,
  über dasselbe MCP-Werkzeug).
- Modellierungsregel: Kostenwegfall nie als positiver Planposten, sondern als
  Szenario-Budget bzw. ersetzender Szenario-Planposten.

## Verworfene Alternativen
- **Zeitraum an Kategorie-Faktoren:** hätte die Eindeutigkeit je Kategorie
  aufgehoben, mehrere Faktoren je Kategorie ergeben und bliebe ein relativer
  Wert statt eines nachvollziehbaren Betrags.
- **Positive Planposten als Budgetminderung deuten:** mehrdeutig (echte
  Erstattungen sind Einzahlungen) und hätte die Basis-Prognose verändert.

## Konsequenzen
- Budgets der Basis bleiben unverändert; Ampel und Plan/Ist rechnen weiter ohne
  Szenario.
- Wird ein Basis-Budget gelöscht (weich), entfällt sein Ersatz faktisch, weil
  nur aktive Basis-Budgets geladen werden; endgültig gelöscht → Cascade.
