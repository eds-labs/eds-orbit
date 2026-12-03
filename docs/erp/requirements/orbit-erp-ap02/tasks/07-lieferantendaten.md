# AP02.7 - Lieferantendaten und Schnittstellen

**Abhängigkeiten:** AP02.5

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| LIE-034 | P2 | API-Anbindung |
| LIE-035 | P2 | CSV-Import |
| LIE-036 | P2 | XML-Import |
| LIE-037 | P2 | FTP/SFTP |
| LIE-038 | P2 | EDI |
| LIE-039 | P2 | Automatischer Import von Lieferantenpreislisten |
| LIE-040 | P2 | Automatische Bestandsaktualisierung |
| LIE-041 | P2 | Feldzuordnung und Artikelabgleich nach EAN / Lieferantenartikelnummer |
| LIE-042 | P2 | Prüfung und Freigabe von Preisänderungen |

## Ziel
Sicherer Lieferantendatenimport und eine austauschbare Adapterarchitektur für Preislisten und Fremdbestände. Keine willkürlich gewählten Live-Provider.

## Umsetzung
1. Prüfe bestehende Import-Center-, Job-/Worker-, Secret-Store-, File- und Approval-Infrastruktur. Unter Purchasing-Owner ein Provider-/Transportmodell und Versionen für Datenquellen/Mapping (CSV, XML, generische API, FTP/SFTP, EDI) definieren. Wiederverwende gesicherte Transportadapter, wenn bereits vorhanden. Neue externe Abhängigkeit nach Freigaberegeln. Kein FTP-Plaintext-Secret im Log; sichere Varianten bevorzugen. Konkrete EDI-Nachrichtentypen/API-Schemata nur bei bekannter Spezifikation; generische Adaptertests sind keine vollständige produktive Anbindung.
2. CSV/XML lokal mit synthetischen Testdateien: Separator, Encoding, Dezimal-/Datumsformat, Pflichtspalten, Zuordnung von Lieferantenartikelnummer/GTIN, Währung, Einheiten/Staffeln, Zeitstempel und Lieferantenbestand. Mapping-Profile versionieren; vor Import Preview, Validierung, Fehler pro Zeile, Duplikate und Ambiguitäten. EAN nicht als Zahl behandeln; Artikel-/Variantenmatching deterministisch, keine automatische Anlage/Merge bei Mehrdeutigkeit. Preview nicht gleich Apply.
3. Staging für Preisänderungen: Differenz Alt/Neu, Gültigkeit, Quelle, Datensatzversion, Freigabe-/Ablehnungsworkflow mit vorhandenen Gates. Apply transaktional und idempotent, keine doppelte Historie bei Wiederholung; Konflikte mit manuellem Preisupdate erkennen. Fehler-/Teilimport-Policy festlegen; nachvollziehbare Batch-IDs und Retry. Freigabe vor Preisänderung, keine heimliche automatische Preisfreigabe. Lieferantenbestand getrennt mit Erfassungszeit/Alter; out-of-order Feeds nicht still über neuere Werte schreiben.
4. Automatisierte Abrufe durch echten scoped Worker mit Scheduler, Lock/Retry/Backoff, Entitlement-/Rechteprüfung bei Ausführung und Apply. Nur lokale simulierte Jobs in diesem Auftrag. Adapterverträge für API/SFTP/EDI mit Transport-Fixtures, Timeouts und Fehlerklassifikation; keine ausgehenden Live-Calls, keine Secrets anfordern. Bei fehlender Provider-Spezifikation/Abhängigkeit entsprechende IDs partial/blocked, nicht als voll integriert ausweisen.
5. UI pro Lieferant: Importprofile, Zuordnung, Testdatei, Preview, Fehlerliste, Historie, Preisfreigabe, letzte Aktualisierung/Frische, Jobzustand. Sichtbarkeit nur Purchasing-Rechte; sichere Dateireferenzen und kein Zugang zu anderen Lieferantendaten. Erweitere AP02.5 ohne separaten Preis-/Stock-Store.

## Abnahmetests
- CSV/UTF-8/BOM und XML-Fixtures, ungültige Felder/Einheiten/Preise, EAN mit führender Null, mehrdeutige Zuordnung, Duplikat, erneuter Import, geänderter Payload unter gleichem Key. Vorschau ohne Write.
- Genehmigung/Zurückweisung, staler Preisentwurf, concurrent Apply, Retry nach Fehler, fehlende Rechte oder deaktiviertes Modul beim Job. Kein automatischer Preiswechsel ohne Freigabe.
- XML XXE, CSV-Injection bei Export, Pfad-/Dateigrößen-/SSRF-Grenzen, fehlende Credentials, Transportfehler, veralteter/ungeordneter Bestand. Fremdbestand ändert keinen Inventory-Stock.
- Reale konkrete Providerprofile erst nach Spezifikation/Freigabe; dokumentiere exakt welche Adapter im lokalen Test funktionieren und was ungetestet bleibt.

## Abhängige oder sensible Requirements

- **LIE-034** (Integrationen / Freigabe): Generische Adapterverträge und lokale Fixtures; keine unautorisierte externe Verbindung, kein kostenpflichtiger Provider. Konkrete Providerprofile ggf. offen.
- **LIE-037** (Integrationen / Freigabe): Generische Adapterverträge und lokale Fixtures; keine unautorisierte externe Verbindung, kein kostenpflichtiger Provider. Konkrete Providerprofile ggf. offen.
- **LIE-038** (Integrationen / Freigabe): Generische Adapterverträge und lokale Fixtures; keine unautorisierte externe Verbindung, kein kostenpflichtiger Provider. Konkrete Providerprofile ggf. offen.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-7-lieferantendaten.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
