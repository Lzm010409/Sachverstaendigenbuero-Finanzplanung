# Architecture Decision Records

Dieses Verzeichnis hält die bedeutsamen technischen Entscheidungen des Projekts
fest – das *Warum*, die Alternativen und die Konsequenzen. Alte ADRs werden nicht
gelöscht; ändert sich eine Entscheidung, ersetzt ein neuer ADR den alten und
verweist auf ihn.

Format: MADR-nah, Markdown, fortlaufende Nummerierung `NNNN-titel.md`.

| Nr | Titel | Status |
|----|-------|--------|
| [0001](0001-prisma-postgresql.md) | Prisma + PostgreSQL als Datenhaltung | Angenommen |
| [0002](0002-auth-passwort-fallback.md) | Auth.js v5 mit Passwort-Fallback | Angenommen |
| [0003](0003-eigenstaendige-postgres.md) | Eigenständige Coolify-Postgres statt In-Compose-DB | Angenommen |
| [0004](0004-ueberkategorien-einstufig.md) | Überkategorien als einstufige, nicht bebuchbare Gliederung | Angenommen |
| [0005](0005-budget-farbskala.md) | Einheitliche Budget-Farbskala für Ist-gegen-Plan | Teilweise ersetzt durch 0006 |
| [0006](0006-rechenlogik-und-bedienung-vereinfacht.md) | Rechenlogik vereinheitlicht, Bedienung vereinfacht | Teilweise ersetzt durch 0011 |
| [0007](0007-mcp-lesen-und-schreiben.md) | MCP-Server mit Lese- und Schreibzugriff | Angenommen |
| [0008](0008-szenario-planposten.md) | Szenario-Planposten (zusätzlich und ersetzend) | Angenommen |
| [0009](0009-szenario-budgets.md) | Szenario-Budgets (Budget ab Datum ändern) | Angenommen |
| [0010](0010-ertragsteuer-schaetzung.md) | Ertragsteuer-Schätzung aus BWA, Ist und Plan | Teilweise ersetzt durch 0011, 0012 |
| [0011](0011-steuerruecklage-und-zahlungseingaenge.md) | Steuerrücklage, Steuerspanne und Zahlungseingänge | Teilweise ersetzt durch 0012 |
| [0012](0012-bwa-fuehrend-auf-der-steuerseite.md) | BWA und Voranmeldung sind auf der Steuerseite führend | Angenommen |
