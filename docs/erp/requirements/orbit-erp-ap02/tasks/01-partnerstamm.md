# AP02.1 - Gemeinsamer Geschäftspartnerstamm

**Abhängigkeiten:** AP00, bestehende AP01.3-Basis; aktueller Main

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| KUN-003 | P1 | Kundentyp (B2B/B2C) |
| KUN-004 | P1 | Status |
| KUN-006 | P1 | Firmenname |
| KUN-011 | P1 | Anrede |
| KUN-012 | P1 | Titel |
| KUN-013 | P1 | Vorname |
| KUN-014 | P1 | Nachname |
| KUN-016 | P1 | Telefon |
| KUN-017 | P1 | Mobiltelefon |
| KUN-018 | P1 | E-Mail |
| KUN-019 | P1 | Bevorzugter Kontaktweg |
| KUN-020 | P1 | Hauptadresse |
| KUN-021 | P1 | Mehrere Rechnungsadressen |
| KUN-022 | P1 | Mehrere Lieferadressen |
| KUN-023 | P1 | Mehrere Ansprechpartner |
| KUN-024 | P1 | Name des Ansprechpartners |
| KUN-025 | P1 | Abteilung |
| KUN-026 | P1 | Position |
| KUN-027 | P1 | Kontaktdaten des Ansprechpartners |
| KUN-070 | P1 | Lösch- und Sperrstatus |
| KUN-074 | P1 | Änderungshistorie |
| LIE-004 | P1 | Name |
| LIE-006 | P1 | Adressen |
| LIE-008 | P1 | Ansprechpartner Vertrieb |
| LIE-009 | P1 | Ansprechpartner Innendienst |
| LIE-010 | P1 | Ansprechpartner Buchhaltung |
| LIE-011 | P1 | Ansprechpartner Support |

## Ziel
Ein gemeinsamer, versionierter Partnerstamm, auf den CRM, Sales, Inventory und später Purchasing mit jeweils eng begrenzten Rechten zugreifen. Bestehende Herstellerdaten und kommerzielle Referenzen bleiben unverändert. Dieses Paket schafft den gemeinsamen Editor, nicht alle fachlichen Kunden-/Lieferantenprofile.

## Ist-Abgleich und Einstiegspunkte
- `apps/api/src/modules/crm/counterparties.ts`, `contract.ts`, `client-records.ts`, `routes.ts`, `manifest.ts`
- `apps/api/src/modules/inventory/manufacturers.ts`, `manufacturer-schemas.ts`, `manufacturer-routes.ts`, `manifest.ts`
- `apps/api/src/platform/modules/business-partner-extension.ts`; `packages/db/prisma/schema.prisma`
- `apps/web/src/platform/ui/record-workspace.tsx`, bestehende Artikel-/Herstellerentwürfe und CRM-UI
- AP01.3-Dokumentation und AP00 Partneraudit. Zum Referenzstand ersetzen Herstellerwrites ganze Adress-/Kontaktlisten bei Prüfung der Herstellerversion. Dies ist ein zu testendes Risiko für verlorene gemeinsame Änderungen.

## Umsetzung
1. Bestandsaufnahme aller Writer/Importer/Referenzen und ACLs. Definiere kanonische Identität `FinanceCounterparty.id`, Namen (Bedeutung von `CrmCompany.name` explizit entscheiden), Unternehmen/Privatperson, Rollen und rollenbezogenen Aktivstatus. Verhindere, dass das Archivieren einer Rolle andere Rollen oder historische Belege entfernt. Vorhandene Herstellerrolle weiter über `InventoryManufacturer` ableiten, kein zweiter Manufacturer-Datensatz. Neue Rollen nur nach echter Fachautorität. Dublettenhinweis anhand realer Normalisierung; ausdrücklich vorhandenen oder neuen Partner wählen, kein automatisches Matching/Merge. Gemeinsame Suche/Referenzauswahl.
2. Bestehende `BusinessPartnerAddress` erweitern: Haupt-, Geschäfts-, Rechnungs-, Liefer-, Post-, Sitz-, bei Bedarf Bestell-/Retourenadresse; mehrere je Verwendungszweck, eindeutige Standardadresse je relevantem Kontext. Label, Land/Region, Straße/Hausnummer, Zusatz, PLZ, Ort, internationale Validierung ohne DE-Zwang; stabile ID. Keine automatische Entfernung alter Typen. Prüfe Mehrzweck-Semantik und Standardwechsel atomar. Adressprojektionen für Sales/Purchasing mit Beleg-Snapshot-Vertrag.
3. Bestehende `BusinessPartnerContact` erweitern: Anrede, Titel, getrennte Namen, Funktion (Vertrieb, Einkauf, Buchhaltung, Innendienst, Support, allgemein), Abteilung, Position, E-Mail, Telefon/Mobil, bevorzugter Kanal/Kontakt. Privatpersonendaten nicht blind mit Kontaktpersonen verschmelzen. Regeln für `CrmContact` (bestehende CRM-spezifische Daten und ACLs bleiben); keine automatische Kopie oder Verschmelzung. Alte Herstellerkontakte erhalten.
4. Zentrale autorisierte Schreiboperationen für Identität/Rollen/Adressen/Kontakte. Gemeinsamer Versionsschutz (Aggregat oder granular mit nachgewiesenen Invarianten), Transaktion, explizite Create/Update/Delete/Archive-Operationen. Fehlende Felder = keine Änderung; fehlende IDs in Teilprojektion = keine Löschung. Alte Hersteller-API auf kompatiblen sicheren Vertrag bringen; unsichere Altclients ablehnen, wenn sie ohne Version gemeinsame Daten überschreiben könnten. Kein lost update; Audit mit Feldnamen/IDs statt vertraulichen Werten. Datenhoheit und Manifestzuordnung für bereits vorhandene gemeinsame Tabellen prüfen und korrigieren, ohne Doppel-Ownership.
5. Sicherheitsverträge: minimaler Partnerzugriff unter autorisiertem Consumer ohne volle CRM-Lizenz, CRM-Vollzugriff separat. Nicht jedes Inventory-Mitglied darf Kunden verwalten. Feld-/Rollenrechte, Mandant und Projekt validieren; Delete nur unreferenziert unter bestehendem Contract, sonst Archivierung/Deaktivierung. Hersteller-, Finance-, Sales-, Contracts-, Portal-, CRM- und Supportreferenzen erhalten.
6. Gemeinsame Partner-Workspace-UI: links Kontextbaum Alle/Kunden/Lieferanten/Hersteller/Mehrfachrollen/Inaktive soweit erlaubt; Tabelle Name, Typ, Rollen, Ort, Land, erlaubte Telefon-/E-Mail-Felder, Status und letzte Änderung. Serverseitige Pagination, Suche, Sortierung, kombinierte Filter; persönliche Spalten. Untere Tabs Allgemein, Rollen, Adressen, Ansprechpartner; Vollansicht mit linkem Baummenü. Ein gemeinsamer versionierter Entwurf und dieselben Validatoren/Write-API. Kein zweiter CRM-Editor mit abweichender Datenhoheit.

## Zusätzliche Abnahmetests
- Ein Partner Kunde und Lieferant; vorhandenen Hersteller wiederverwenden, identische ID. Status je Rolle, keine fremden Rollen löschen.
- Mehrere Rechnungs-/Lieferadressen, Default-Wechsel, internationale Felder und mehrere Kontaktfunktionen. Konkurrenztest zwischen Hersteller- und Kundeneditor (staler Submit, auch getrennte Datenrechte); keine neu hinzugefügte Adresse/Kontakt geht verloren. Explizites Löschen vs. ausgelassene Felder; atomarer Rollback.
- CRM deaktiviert, autorisierter Inventory-/Sales-/Finance-Minimalzugriff funktioniert; keine CRM-Kontakte, Dokumente, Finance-Sensitivfelder oder unzulässigen Rollenwrites.
- Alte Hersteller- und CRM-Importfixtures, Snapshots, verknüpfte IDs, Hard-Delete-Refusal, Migration und neue UI-Navigation. Gemeinsamer Draft bleibt zwischen Schnell- und Vollansicht erhalten; Konflikt sichtbar.
- Keine Veränderung bestehender ausgestellter Sales-/Finance-Belege bei Stammdatenedit.

## Abgrenzung
Nummernkreise, Gruppen, Steuer-/Finanzprofile, Zahlungs-/Lieferkonditionen, Einkauf, Vertreter, vollständige Partnerakte und MCP-Erweiterung erst nachfolgend. KUN-003/004/070 nur dann vollständig, wenn die fachliche Semantik tatsächlich erfüllt ist; Datenschutz-Löschprozesse nicht vortäuschen.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-1-partnerstamm.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
