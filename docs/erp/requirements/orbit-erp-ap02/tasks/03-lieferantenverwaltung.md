# AP02.3 - Lieferantenverwaltung und Purchasing-Grenze

**Abhängigkeiten:** AP02.1

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| LIE-001 | P1 | Lieferantennummer |
| LIE-002 | P1 | Kreditorennummer |
| LIE-003 | P1 | Eigene Kundennummer beim Lieferanten |
| LIE-005 | P1 | Rechtsform |
| LIE-007 | P1 | Website |
| LIE-012 | P1 | USt-IdNr. |
| LIE-013 | P1 | Steuerkategorie |
| LIE-018 | P1 | IBAN |
| LIE-019 | P1 | BIC |
| LIE-020 | P1 | Kontoinhaber |
| STD-002 | P1 | Lieferantengruppen |

## Ziel
Lieferanten als fachliches Profil der gemeinsamen Partneridentität verwalten. Purchasing-Grenze vor neuen fachlichen Tabellen/Routen explizit entscheiden.

## Umsetzung
1. Lies Abschnitt 2 der gemeinsamen Architekturregeln. Im aktuellen Repo Purchasing-Key, Catalog, Registry, Entitlement- und Abhängigkeitsverhalten verifizieren. Entwirf ADR für eigenständiges optionales Purchasing-Modul im bestehenden Monolithen. Beachte ggf. notwendige Freigabe. Wenn lokale Entscheidung zulässig, registriere vollständigen Modul-Lifecycle mit Permission- und Lizenztests, Default off nach Repo-Konvention; keine neue Produktionslizenz oder automatische Aktivierung. Wenn nicht zulässig, dokumentiere exakt den Blocker und entwickle nur zulässige bestehende gemeinsame Stammdaten/Contracts, ohne Lieferantenverwaltung in Inventory oder CRM als Umgehung zu verstecken.
2. Profil mit eindeutiger projektlokaler Lieferantennummer (transaktionale Nummernvergabe, bestehende AP05-Funktion bevorzugt), Kreditorennummer (Finance-Autorität), eigener Kundennummer beim Lieferanten. Vorhandenen Kunden/Hersteller als Lieferant wiederverwenden. Rechtsform, Website, USt-ID und Steuerkategorie aus gemeinsamem/relevanten Profil mit eindeutiger Datenhoheit statt doppelter widersprüchlicher Kopien. Bestehende Kontakte/Adressen aus AP02.1, insbesondere Bestell-/Rechnungs-/Retourenkontakt. Hersteller != Lieferant.
3. Lieferantengruppen (STD-002) unter klarem Owner mit stabilem Code/Name, aktiv/archiviert, Referenzintegrität, expliziter Kardinalität. Keine Zugriffsbedeutung, kein Preisresolver. Lieferantenrollenstatus, Archivierung, Audit und Datenvalidierung.
4. Lieferantenbankverbindung (IBAN/BIC/Kontoinhaber) nur mit autorisiertem sensitiven Owner, sichere Speicherung und maskierte Anzeige. Wenn vorhandene Finance-Schnittstelle fehlt, keine alternative ungeschützte Ablage; dokumentiere Voraussetzung, lasse nicht-finanzielle Profilfunktionen weiterlaufen. Keine Payment-Aktion.
5. Lieferantenliste mit Kontextbaum Gruppen/Status; konfigurierbare Spalten Lieferantennr., Kreditorennr. soweit erlaubt, Name, Gruppe, Ort/Land, Kontakt und Status. Schnellansicht und volle Detailansicht analog AP02.1; Bereiche Allgemein, Adressen, Ansprechpartner, Steuer/Bank nur erlaubt. Später Konditionen, Bezugsquellen, Bestellungen etc. aus echten Folgepaketen einhängen. API mit autorisierter paginierter Auswahl für AP02.5 und AP02.6, keine sensitiven Felder im Picker.

## Abnahmetests
- Purchasing nur falls korrekt lizenziert/aktiviert; fehlende Lizenz/Installation/Projektaktivierung sperrt Routen und UI, CRM-off zulässige Minimalreferenz. Sales/Finance/Inventory-only unverändert; keine Zwangsaktivierung. Deaktivierung und Reaktivierung ohne Datenverlust.
- Ein Partner gleichzeitig Kunde, Hersteller, Lieferant; Rollen und IDs erhalten. Nummernrennen, Kollision/Referenz, fremdes Projekt, archivierte Gruppe, maskierte Finanzfelder. Keine sensitive Export-/Audit-/API-Leaks.
- Lieferantenliste Filter, Paging, persistente Spalten und gemeinsamer Draft. Finance-Kreditor-Referenz ohne Finance-Vollzugriff nur in zulässigem Kontext.

## Abgrenzung
Noch keine Bestellungen, Lieferantenpreise, Artikelquellen oder Lieferanten-Adapter. Purchasing-Architektur ist ein realer Freigabepunkt; nur abhängige Arbeiten sperren.

## Abhängige oder sensible Requirements

- **LIE-018** (Finance / Datenschutz): Bank-/Mandatsdaten beim zuständigen sensitiven Eigentümer, keine Payment-Ausführung oder neue externe SEPA-Integration.
- **LIE-019** (Finance / Datenschutz): Bank-/Mandatsdaten beim zuständigen sensitiven Eigentümer, keine Payment-Ausführung oder neue externe SEPA-Integration.
- **LIE-020** (Finance / Datenschutz): Bank-/Mandatsdaten beim zuständigen sensitiven Eigentümer, keine Payment-Ausführung oder neue externe SEPA-Integration.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-3-lieferantenverwaltung.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
