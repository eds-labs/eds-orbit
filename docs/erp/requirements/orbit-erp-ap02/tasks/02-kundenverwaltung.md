# AP02.2 - Kundenverwaltung

**Abhängigkeiten:** AP02.1

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| KUN-001 | P1 | Kundennummer |
| KUN-002 | P1 | Debitorennummer |
| KUN-005 | P1 | Kunde seit |
| KUN-007 | P1 | Rechtsform |
| KUN-008 | P1 | Branche |
| KUN-009 | P1 | Website |
| KUN-010 | P2 | Handelsregisterdaten |
| KUN-015 | P2 | Geburtsdatum (optional, Zweck und Rechtsgrundlage prüfen) |
| KUN-028 | P1 | USt-IdNr. |
| KUN-029 | P1 | Steuernummer |
| KUN-030 | P1 | Steuerkategorie |
| KUN-031 | P1 | Steuerbefreiungsgrund |
| KUN-032 | P1 | Kundengruppe |
| KUN-041 | P2 | Kreditlimit |
| KUN-042 | P2 | Kreditsperre |
| KUN-043 | P2 | Mahnstopp |
| KUN-044 | P2 | Bankverbindungen |
| KUN-045 | P2 | SEPA-Mandate |
| KUN-050 | P1 | Vertriebsmitarbeiter |
| KUN-051 | P1 | Vertriebsgebiet |
| KUN-068 | P1 | Einwilligungen |
| KUN-069 | P1 | Newsletterstatus |
| STD-001 | P1 | Kundengruppen |

## Ziel
Vollwertige Kundenstammdaten als fachliches Profil auf der gemeinsamen Partner-ID. Kundenverwaltung auch im zulässigen Sales-Kontext ohne volle CRM-Lizenz. Kein zweiter CRM-Stamm.

## Umsetzung
1. Prüfe vorhandene CRM-/Sales-Kundenbeziehungen und Finance-Partnerreferenzen. Definiere autoritative Kundenprofilfelder mit stable unique partnerId je Projekt und explizitem Rollen-Lifecycle. Versionierte Datenänderungen; Neuaufnahme/Reuse aus AP02.1. Kundennummer und Debitorennummer getrennt; formatierbare, konkurrenzsichere Nummernvergabe mit projektlokaler Eindeutigkeit. Bestehende Nummern/Referenzen erhalten; kollidierende Bestandsdaten berichten, nicht automatisch umnummerieren. Gemeinsame AP05-Nummernkreisfunktion nutzen, wenn verfügbar; sonst minimaler sauberer Vertrag ohne parallel konkurrierende Generatoren.
2. Kunde seit, B2B/B2C (AP02.1), Rechtsform, Branche, Website, Handelsregisterdaten optional, Privatpersonen ohne Firmenpflicht. Steuer-ID/VAT-ID, Steuernummer getrennt und nicht mit bestehendem `taxId` ungeprüft gleichsetzen; Steuerkategorie/Befreiungsgrund mit vorhandenen Steuerdefinitionen und validierter Referenz. Kein harter DE-Zwang, keine pauschale externe VAT-Abfrage; Sales verwendet autorisierte Daten nur als belegte Draft-Defaults.
3. Kundengruppen (STD-001) mit stabilem Code, Name, optional Beschreibung, aktiv/archiviert, eindeutiger Gruppenzuordnung nach fachlich dokumentierter Kardinalität. Gruppierung ist keine Zugriffskontrolle. Baumfilter nach Kundengruppen, Suchbarkeit, Count und private Listenansicht. Referenzierte Gruppen nicht destruktiv löschen; keine Preisermittlung hier.
4. Vertriebsmitarbeiter als autorisierte projektlokale Member-Referenz, Vertriebsgebiet als nachvollziehbare Stammdatendefinition. Vertreter erst AP02.8/AP07. Keine implizite Objektfreigabe durch Zuweisung.
5. Sensitivprofil mit Finance-Verträgen: Kreditlimit (Betrag/Währung, null vs. 0), Kreditsperre, Mahnstopp (nicht gleich allgemeine Sperre), Bankverbindungen, SEPA-Mandate. Eigentümer, Rechte, Maskierung, Gültigkeit, Revocation und Audit festlegen. IBAN-/BIC-Validierung nach begrenztem Zweck; keine Zahlungsausführung. Ein Kreditlimit braucht definierte Exposure/Policy; wenn Finance-/Sales-Vertrag dafür fehlt, als partial dokumentieren, keine falsche Freigabe. Kein Mahnprozess/SEPA-Provider in diesem Paket.
6. Einwilligungen und Newsletterstatus mit tatsächlichem Zweck, Quelle, Zeit, Nachweis, Widerruf, Status unbekannt/erteilt/widerrufen; Marketing-Integration nur mit Owner-Vertrag, kein automatisches Opt-in, keine Newsletter-Aussendung. Optionales Geburtsdatum KUN-015 nur nach dokumentiertem Zweck/Rechtsgrundlage/Retention; sonst weglassen und Blocker benennen. Datenschutzsperre aus AP02.1 erweitern, kein automatisches Löschen historischer Belege.
7. Kundenansicht auf gemeinsamen Partnerworkspace aufbauen: Baum Kunden/Gruppen/Status; dynamische erlaubte Spalten Kundennr., Debitor, Gruppe, B2B/B2C, Ort/Land, Vertriebszuordnung, Status. Tabs Allgemein, Adressen, Ansprechpartner, Vertrieb, Steuern; sensible Finanz-/Einwilligungssektionen nur bei Recht. Vollansicht gleicher Draft bzw. klar getrennte fachliche Transaktionen mit eigenen Versionen. Kein Platzhalter für noch nicht umgesetzte Folgepakete.

## Abnahmetests
- Parallel vergebene Kundennummern, bestehender Lieferant wird Kunde ohne zweite Partner-ID; Kunde bleibt nach Lieferanten-Deaktivierung nutzbar.
- Gruppenauswahl, Filter, Referenzintegrität, archivierte Gruppen historisch sichtbar; falsche Projekt-/Member-/Steuerreferenzen abgelehnt.
- Privatperson/Firma, internationale Steuer-/Adressfälle, separate Debitorennummer und Feldmaskierung. Historische Belegwerte unverändert.
- Sales-only autorisierte Kundenauswahl/-pflege, CRM-only CRM-Management; kein unberechtigter Zugriff auf Kredit-/Bank-/SEPA-Daten. Keine Opt-ins durch Import oder Nullstatus.
- Kredit/Mahnstopp-Semantik am echten Consumer testen; wenn kein Consumer vorliegt, keine volle Verifikation behaupten.

## Abgrenzung
Preislisten, Rabatt-/Sonderpreisauflösung AP03/AP02.4; Liefer-/Zahlungsbedingungen AP02.4; kommerzielle Kundenakte AP02.8. Keine Finance-Buchung oder Payment-Integration.

## Abhängige oder sensible Requirements

- **KUN-015** (Datenschutz / Freigabe): Optionales Geburtsdatum nur mit dokumentiertem Zweck, Rechtsgrundlage und Lösch-/Zugriffsregeln; sonst nicht erheben.
- **KUN-041** (Sales / Finance): Durchsetzung nur anhand autorisierter Policy und sauberer Status-/Betragssemantik; kein erfundener Kreditentscheid.
- **KUN-042** (Sales / Finance): Durchsetzung nur anhand autorisierter Policy und sauberer Status-/Betragssemantik; kein erfundener Kreditentscheid.
- **KUN-043** (Sales / Finance): Durchsetzung nur anhand autorisierter Policy und sauberer Status-/Betragssemantik; kein erfundener Kreditentscheid.
- **KUN-044** (Finance / Datenschutz): Bank-/Mandatsdaten beim zuständigen sensitiven Eigentümer, keine Payment-Ausführung oder neue externe SEPA-Integration.
- **KUN-045** (Finance / Datenschutz): Bank-/Mandatsdaten beim zuständigen sensitiven Eigentümer, keine Payment-Ausführung oder neue externe SEPA-Integration.
- **KUN-068** (Marketing / Datenschutz): Einwilligung und Newsletterstatus mit tatsächlicher Quelle und Nachweis; kein automatisches Opt-in.
- **KUN-069** (Marketing / Datenschutz): Einwilligung und Newsletterstatus mit tatsächlicher Quelle und Nachweis; kein automatisches Opt-in.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-2-kundenverwaltung.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
