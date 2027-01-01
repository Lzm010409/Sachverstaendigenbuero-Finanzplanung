# ADR-0011: Steuerrücklage, Steuerspanne und Zahlungseingänge

## Status
Angenommen

## Datum
2027-01-01

## Kontext
Die Auswertungen sollen verlässlich genug sein, dass ein Agent sie ohne Rückfrage
vorlesen kann. Vier Stellen waren es nicht:

1. Alle 1–90 Tage überfälligen Forderungen landeten an **einem** Tag (heute + Ø
   Verzug, gedeckelt auf 60 Tage). Ergebnis war ein künstlicher Sprung in einer Woche.
   Zudem galt als Zahldatum der Tag des Abgleichs, nicht das Datum aus sevDesk.
2. Die günstige Steuervariante behandelte die Gewerbesteuer als abziehbar. Das ist
   sie nie (§ 4 Abs. 5b EStG).
3. Die USt war trotz Dauerfristverlängerung einen Monat zu früh fällig, und bei
   kleinem Rückblick fehlten abgelaufene, noch offene Zeiträume ganz.
4. Nirgends stand, wie viel vom Kontostand bereits für Steuern gebunden ist.

## Entscheidung
- **Eingang je Forderung nach eigenem Alter:** Median des Verzugs der Rechnungen,
  die nach ebenso vielen Tagen auch noch offen waren, minus verstrichene Tage.
  Der Median hält einzelne Ausreißer heraus. Rechnungs- und Zahldatum kommen aus
  sevDesk und werden beim Abgleich auch für ältere Posten nachgetragen.
- **Gewerbesteuer in beiden Varianten zurückgerechnet.** Eine Spanne gibt es nur
  noch, wenn im Profil erwartete Abschlussbuchungen (`expectedClosing`, ≤ 0) stehen.
- **Dauerfristverlängerung** als Einstellung `tax.vatExtension` (Standard: nein).
- **Steuerrücklage** als reine Anzeige (`computeTaxReserve`, Seite Steuern, MCP
  `get_tax_reserve`). Jahre mit bezahltem Bescheid bekommen `settled`.
- Die MCP-Feldnamen `vorsichtig`/`pessimistisch` bleiben; in der Oberfläche heißt
  die erste Variante „günstig“.

## Verworfene Alternativen
- **Überfällige gleichmäßig über n Wochen verteilen:** glatt, aber ohne Bezug zum
  tatsächlichen Zahlungsverhalten.
- **Rücklage als Abfluss in die Prognose buchen:** doppelt, weil die Zahlungen dort
  schon als Planposten stehen.

## Konsequenzen
- Ohne `expectedClosing` zeigen beide Varianten denselben, höheren Wert.
- Nicht fällige Forderungen stehen weiter auf ihrem Fälligkeitstag (ADR-0006). Das
  ist bei spät zahlenden Versicherern eher zu optimistisch.
- Die USt-Sondervorauszahlung ist nicht abgebildet; die Rücklage ist dadurch für
  Dezember etwas zu hoch.
- Die Historie enthält nur bezahlte Rechnungen. Nie bezahlte fehlen, deshalb bleibt
  die 90-Tage-Grenze bestehen.
