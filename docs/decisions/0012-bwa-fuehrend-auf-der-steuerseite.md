# ADR-0012: BWA und Voranmeldung sind auf der Steuerseite führend

## Status
Angenommen

## Datum
2027-01-01

## Kontext
Die Steuerseite mischte drei Quellen: BWA des Steuerberaters, sevDesk und Kontobuchungen. An das Finanzamt
gehen aber nur die Zahlen des Steuerberaters. Die USt aus sevDesk wich davon ab, und der Gewinn aus
Kontobuchungen lag regelmäßig unter der BWA. Beides machte die Schätzung zu günstig.

## Entscheidung
1. **Eine führende Quelle.** Gewinn und USt kommen aus dem BWA-PDF samt beigelegter USt-Voranmeldung.
   Kontobuchungen dienen Budgets und Soll/Ist, nicht der Steuer.
2. **Auslesen mit Prüfsummen.** Alle BWA-Zeilen werden gespeichert; Einzelzeilen müssen die Summen ergeben.
   Die Voranmeldung wird nach Position gelesen: Der Betrag steht auf der Höhe seiner amtlichen Kennziffer.
   Sie wird nur übernommen, wenn Monat und Rechnung (Betrag − Kz 39 = Kz 83) stimmen. Sonst Hinweis statt Zahl.
3. **Monate ohne Unterlagen sind vorläufig und vorsichtig.**
   - USt: der höhere Wert aus sevDesk und dem Schnitt der letzten drei Voranmeldungen. Im Dezember abzüglich
     der angerechneten Sondervorauszahlung.
   - Gewinn: Ist/Plan plus die übliche Abweichung zur BWA; pessimistisch mindestens der BWA-Durchschnitt.
     Vergleich ist das eigene Jahr ab sechs BWA-Monaten, davor zählt das Vorjahr mit.
4. **Sondervorauszahlung** fürs neue Jahr ist ein eigener Posten der Rücklage: laut Antrag des Steuerberaters,
   sonst ein Elftel der USt des Vorjahres.
5. **Das Konto ist nur Kontrolle.** Eine Voranmeldung gilt als bezahlt, wenn genau ihr Betrag zwischen Ende des
   Zeitraums und 45 Tagen nach Fälligkeit abgebucht wurde. Der Abgleich ändert keinen Betrag.
6. **Sichtbarkeit.** `/tax` zeigt alle ausgelesenen Werte je Monat, fehlende Berichte und nachträgliche
   Änderungen früherer Monate, außerdem die geplanten Steuerzahlungen der nächsten zwölf Monate.

## Verworfene Alternativen
- **Abweichungen zwischen Konto und Voranmeldung verrechnen:** ergäbe wieder zwei Wahrheiten.
- **USt-Planposten automatisch anlegen:** Gefahr doppelter Posten; die Tabelle stellt Soll und Voranmeldung nebeneinander.
- **Texterkennung für Scans:** zu unsicher für Steuerwerte; dafür gibt es die Eingabe von Hand.

## Folgen
- Neue, rein additive Spalten in `BwaReport`. Bereits gespeicherte Berichte einmal neu hochladen, damit
  Einzelzeilen und Voranmeldung vorhanden sind.
- Der pessimistische Wert steigt, solange Monate ohne BWA im Jahr liegen, und nähert sich mit jeder BWA an.
- Ändert DATEV den Formularaufbau, wird die Voranmeldung abgelehnt und nicht falsch gelesen.
