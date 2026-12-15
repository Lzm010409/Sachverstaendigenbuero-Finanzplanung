# ADR-0006: Rechenlogik vereinheitlicht und Bedienung vereinfacht

## Status
Angenommen – ersetzt die Farbregeln aus ADR-0005 (die zentrale Funktion bleibt).

## Datum
2026-12-14

## Kontext
Die App zeigte sehr viel Rot, auch bei positivem Monatsergebnis, und die Prognose
lag systematisch zu hoch (Prognose-Güte November: Prognose rund 58 % über Ist).
Analyse:
- Die Farbskala war stufenlos von 0 % (grün) bis 100 % (voll rot): Wer sein Budget
  genau einhielt, bekam die schlechteste Farbe. Zukunftsmonate (reine Planwerte) und
  der laufende Monat (halbes Ist gegen volles Soll) wurden ebenfalls bewertet.
- Die Hochrechnung war linear: ein am 14. gezahltes Gehalt ergab 221 % und damit
  Fehlalarme („drohen zu reißen").
- Überfällige Forderungen – auch solche aus dem Vorjahr – wurden als Eingang „heute"
  gerechnet.
- Budgets flossen nur mit Häkchen in die Prognose; gesetzt war es nur beim
  Einnahmen-Budget. Die Prognose enthielt also geplante Einnahmen, aber kaum
  geplante Ausgaben.
- Prognose und Monatsmatrix setzten ihre Planbewegungen getrennt zusammen.
- 28 gleichrangige Menüpunkte, mehrere davon inhaltlich doppelt.

## Entscheidung
1. **Ampel** (`budget-color.ts`) mit festen Stufen und Zeitbezug: Ausgaben bis
   100 % grün, bis 110 % gelb, darüber rot; Einnahmen ab 100 % grün, 90–100 %
   neutral, 75–90 % gelb, darunter rot. Künftige Zeiträume neutral, laufende gegen
   das zeitanteilige Soll (`rangeTimeOptions`).
2. **Hochrechnung** (`budget-projection.ts`) nach dem Buchungsmuster der drei
   Vormonate: Anteil der Monatssumme, der bis zum gleichen Kalendertag üblicherweise
   gebucht war. ≥ 95 % (z. B. Gehälter) → Hochrechnung = Ist; sonst Ist + Rest-
   anteil × Budget; ohne Historie Ist + Planrate für den Restmonat. Warnung „über
   Budget" erst ab 110 %. (Erste Fassung „≤ 1 Buchung/Monat = Fixkosten" verworfen:
   echte Gehälter werden in mehreren Buchungen gezahlt und blieben bei 155 %.)
3. **Eine Quelle für alle Planbewegungen** (`plan-events.ts`, `getPlanEvents`):
   - offene Posten: Forderungen 1–90 Tage überfällig → heute + Ø Zahlungsverzug,
     > 90 Tage → nicht eingeplant; überfällige Verbindlichkeiten → heute;
   - Budgets automatisch als **Restbudget** (Budget − Ist − Planposten − offene
     Posten derselben Kategorie, gleichmäßig auf die Resttage verteilt; Zuflüsse
     ohne Kategorie decken die Einnahmen-Budgets). Der Schalter entfällt.
4. **Navigation** in Bereiche (Planen, Ist, Auswerten, Weitere) mit Reitern für
   verwandte Seiten (`navigation.ts`, `SectionTabs`). Routen bleiben unverändert.
5. **Übersicht**: 4 Standard-Kacheln, eine Hinweisliste statt Warnkästen,
   Budget-Status ohne Farbflächen, Planmonate gekennzeichnet.
6. **Jahresplan** (`/plan`) als zentrale Planungsseite: Kategorien × Monate,
   Zelle ändern = Monatsbudget **ab diesem Monat** (Budgets werden beendet bzw.
   neu angelegt). Für Nutzer gibt es damit einen Begriff „Planwert"; intern
   bleiben Budget und Planposten bestehen (keine Datenmigration).

## Verworfene Alternativen
- **Farbverlauf behalten, nur Schwelle verschieben:** bleibt unruhig, weiterhin
  viele Mischfarben.
- **Häkchen standardmäßig an:** würde Budgets und Planposten/offene Posten
  derselben Kategorie doppelt zählen.
- **Budget als Monatsblock am Monatsanfang/-ende:** erzeugt Sägezähne in der
  Wochenvorschau; gleichmäßige Verteilung ist für variable Kosten realistischer.
- **Seiten physisch zusammenlegen:** großer Umbau, bricht Lesezeichen; Reiter
  erreichen dasselbe Bedienerlebnis.

## Konsequenzen
- Prognose wird vorsichtiger (überfällige Altforderungen fehlen, Ausgabenbudgets
  sind enthalten) und konsistent über alle Ansichten.
- Fixkosten, die über Budgets geplant sind, werden gleichmäßig über den Monat
  verteilt – für den genauen Zahltag besser einen Planposten anlegen.
- Spalte `Budget.includeInForecast` ist ungenutzt (keine Migration nötig).
