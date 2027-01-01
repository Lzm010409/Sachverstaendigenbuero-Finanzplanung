# ADR-0007: MCP-Server mit Lese- und Schreibzugriff

## Status
Angenommen – ersetzt die Aggregat-only-Regel des MCP-Connectors.

## Datum
2026-12-14

## Kontext
Finanzanalysen und Planungsänderungen sollen aus beliebigen Claude-Sessions möglich
sein. Der bisherige MCP-Server lieferte nur sechs aggregierte Kennzahlen-Werkzeuge
ohne Einzelbuchungen und ohne Schreibzugriff.

## Entscheidung
- Vollzugriff lesend (inkl. Einzelbuchungen, Gegenparteien, offene Posten mit
  Namen); IBANs maskiert.
- Schreibend: Budgets, Planposten, Kategorien, Regeln, Kategorie von Umsätzen,
  offene Posten, Szenarien, Planungs-Einstellungen.
- Löschen nur weich (Papierkorb bzw. deaktivieren); kein endgültiges Löschen,
  keine Integrations-Zugangsdaten.
- Validierung je Werkzeug mit Zod (strict), fachliche Invarianten wie in der UI
  (Überkategorien nicht bebuchbar, Über-/Unterkategorie gleiche Art).
- Schreiben nur mit Authorization-Header (OAuth-JWT oder statisches Token);
  `?token=` erlaubt nur noch Lesen.
- Jede Schreibaktion wird strukturiert geloggt (Werkzeug + ID, ohne Inhalte).

## Verworfene Alternativen
- **Nur Aggregate, aber schreibend:** Analysen ohne Einzelbuchungen bleiben zu
  grob (z. B. Kategorisierung prüfen).
- **Hartes Löschen erlauben:** nicht rückgängig zu machen, unnötig für Planung.
- **Server-Actions wiederverwenden:** erwarten FormData und Session; eine eigene,
  typisierte Werkzeugschicht ist klarer und testbar.

## Konsequenzen
- Personenbezogene Daten (Gegenparteien) können in Chatverläufe gelangen –
  bewusst so entschieden; der Connector ist nur für das Büro freigegeben.
- Jeder Client mit gültigem OAuth-Token darf schreiben (keine Scopes); bei Bedarf
  später Scopes `read`/`write` einführen.
