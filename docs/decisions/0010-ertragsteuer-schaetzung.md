# ADR-0010: Ertragsteuer-Schätzung aus BWA, Ist und Plan

## Status
Angenommen; Spanne günstig/pessimistisch ersetzt durch [0011](0011-steuerruecklage-und-zahlungseingaenge.md)

## Datum
2026-12-22

## Kontext
Die Abschlusszahlungen für ESt und GewSt kamen bisher überraschend (Bescheid ein
Jahr später) und wurden einmal im Jahr von Hand geschätzt. Vorhanden sind:
monatliche BWA-Kurzberichte des Steuerberaters (Einnahmen-Ausgaben-BWA, PDF),
gebuchte Umsätze und der Plan in der App sowie die Angaben des letzten Bescheids.

## Entscheidung
- **Abschlusszahlung = Jahressteuer − festgesetzte Vorauszahlungen** (Soll aus
  dem Bescheid im Steuerprofil), nicht die Summe gebuchter Zahlungen – Zahlungen
  lassen sich in den Umsätzen nicht sicher einem Steuerjahr zuordnen.
- **Gewinn** = BWA kumuliert + gewinnwirksamer Monatssaldo danach (Monatsmatrix:
  Ist für vergangene, Plan für künftige Monate, Basis ohne Szenario) − restliche
  AfA + Korrektur. Pessimistisch zusätzlich die in der BWA gebuchte GewSt.
- **Neues Kategorie-Kennzeichen `notInProfit`** für echte Abflüsse, die den
  Gewinn nicht mindern (Privatentnahmen, Geschäftsführergehalt des Inhabers,
  ESt/GewSt, Tilgung). USt bleibt gewinnwirksam (EÜR).
- **Rechenkern** `income-tax.ts` (rein, getestet): § 32a 2024–2026, Splitting,
  Günstigerprüfung, § 35, Soli, KiSt (ohne § 35), GewSt. Abgeglichen gegen einen
  echten Bescheid 2024 (Abweichung < 0,1 %, Test nur lokal – keine Steuerdaten
  im Repo).
- **BWA-Import**: PDF → Text mit `unpdf` (reines JS, kein Systemwerkzeug im
  Container) → `parseBwaText` (kumulierte Spalte, Prüfsumme Einnahmen − Ausgaben
  = Ergebnis). Gescannte Berichte → manuelle Eingabe.
- **Tabellen** `TaxProfile` (je Jahr), `BwaReport` (je Jahr/Monat), `TaxEstimate`
  (Verlauf). Pflege per MCP (`set_tax_profile`, `set_bwa_report`,
  `get_tax_estimate`) und Upload auf `/tax`.
- Verknüpfter Planposten „Nachzahlung (Schätzung)“ wird nach jedem Lauf auf die
  pessimistische Abschlusszahlung gesetzt, nie unter die im Profil festgelegte
  Untergrenze.

## Verworfene Alternativen
- **Gezahlte Vorauszahlungen aus den Bankumsätzen summieren:** Zuordnung zum
  Steuerjahr unsicher (Nachzahlungen, nachträgliche VZ, falsch kategorisierte
  ESt-Zahlungen).
- **`pdftotext` im Container:** zusätzliches Systempaket im Image.
- **Gewinn nur aus Bankumsätzen:** AfA, Forderungs-/Verbindlichkeitsabgrenzung
  und private Anteile fehlen; die BWA des Steuerberaters ist genauer.

## Konsequenzen
- Persönliche Steuerangaben liegen in der Datenbank (Tabelle `TaxProfile`), nicht
  im Code; keine Steuer-ID, keine Namen.
- Ergebnis ist ein Planungswert; Hinzurechnungen/Kürzungen (GewSt),
  Sonderabschreibungen und Tarifänderungen künftiger Jahre sind nicht abgebildet.
