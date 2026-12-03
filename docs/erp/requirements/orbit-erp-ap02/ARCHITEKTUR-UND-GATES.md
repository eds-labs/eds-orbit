# AP02 - Gemeinsame Architektur, Entscheidungen und Quality Gates

Gilt für alle Tasks. Repo-Regeln/ADRs haben Vorrang. Die hier beschriebene Zielarchitektur ist ein Umsetzungsvorschlag auf Basis der geprüften Main-Revision, keine Behauptung vorhandener Funktionen oder eine Produktionsfreigabe.

## 1. Datenhoheit und Lizenzierung

| Bereich | Autoritativer Eigentümer / Grenze |
|---|---|
| Gemeinsame Identität | CRM als aktueller technischer Eigentümer, `FinanceCounterparty.id` erhalten; keine neue Partner-ID je Modul. |
| Gemeinsame Adressen und Kontakte | Bestehende `BusinessPartnerAddress`/`BusinessPartnerContact` verwenden; eine eindeutig verantwortliche gemeinsame Service-/Manifest-Grenze, schmale autorisierte Projektionen. Bestehende Herstellerdaten migrieren/erhalten. |
| CRM-Akten | CRM, inklusive `CrmCompany`, `CrmContact`, Dokumente und Objektfreigaben. Keine implizite Sichtbarkeit aus anderen Modulen. |
| Kundenprofil | Fachliche Kundenstammdaten mit stabiler Partnerreferenz und begrenztem Sales-Zugriff; keine volle CRM-Lizenz erzwingen. Eigentümer gemäß ADR und Repo-Manifest eindeutig festlegen. |
| Lieferantenprofil, Quellen, Einkauf | Vorgeschlagenes separates Purchasing-Modul, s. Abschnitt 2; keine Artikel-, Finanz- oder CRM-Kopie. |
| Artikel/Varianten/Einheiten/Bestand | Inventory; Purchasing konsumiert Referenzen und autorisierte Bestandsbuchungen. |
| Verkaufsangebote/-aufträge/-belege | Sales; historische Werte und Versionen unveränderlich. |
| Kontierung, offene Posten, Zahlungen, Finanzdaten | Finance; keine Buchung durch bloßen Partnerprofil-Edit. |
| Zahlungskonditionen | Ein eindeutig benannter Owner für wiederverwendbare Definitionen; fachlich autorisierte Referenzen und Beleg-Snapshots. AP03 besitzt Verkaufspreisresolver. |
| Versand, Retouren, Tracking | Logistics / Inventory je bestehendem Vertrag. |
| Verträge, Support, Service, Marketing, Work, Commerce, Representatives | Je fachlichem Source-Modul; Partnerakte liest begrenzte Projektionen, keine zweite Schreibwahrheit. |
| Dateien, Audit, UI-Grundlagen | Bestehende Platform-Funktionen; Objekt-Owner prüft Zugriff. |

Bestehende projektbezogene Partneridentität darf nicht stillschweigend in organisationsweiten Stammdatentopf verschoben werden. Jede FK und Suche ist mandanten- UND projektbezogen; Scope wird serverseitig aus autorisierter Mitgliedschaft abgeleitet. Filter, Paging, Sortierung, Counts, Export, Dateien, Cache, Hintergrundjobs und MCP dürfen diese Grenze nicht unterlaufen.

Minimaler Partnerzugriff ohne CRM bedeutet: eine ausdrücklich autorisierte Operation eines vorhandenen Business-Moduls darf die dazu erforderliche minimale Identität und explizit freigegebene Stammdaten verwenden. Nicht: CRM-Management, alle Partnerdaten oder Vollzugriff ohne Lizenz. UI, API und Jobs prüfen Installation, Entitlement, Organisations-/Projektaktivierung, Benutzerrolle und Objekt-/Feldrechte separat. Keine Änderung des zentralen Lizenzsystems oder kommerziellen Preisangebots.

## 2. Vorgeschlagene Purchasing-Entscheidung (AP02.3/6)

Das geprüfte Repo beschreibt Purchasing als noch offene Domänengrenze (`module-ownership.md`). Empfehlung: unabhängiges Business-Modul `purchasing` im bestehenden modularen Monolithen, sofern dieser Key beim aktuellen Repo-Abgleich frei bzw. bereits passend vorgesehen ist. Separates Entitlement gemäß vorhandenem Modul-Lifecycle; keine harte CRM-, Finance-, WMS- oder Logistics-Aktivierung. Artikel- und Lagerfunktionen nur mit erforderlichem autorisiertem Inventory-Vertrag. Nicht-lagergeführte Beschaffung nur, wenn der Datenvertrag tatsächlich korrekt funktioniert; sonst explizit nicht verfügbar. Keine automatische Aktivierung für vorhandene Projekte, keine produktive Lizenzänderung.

Vor Implementierung: echte Catalog-/Registry-/Manifest-/Dependency-/Navigation-/Permission-/Entitlement-Konventionen prüfen, ADR-Entwurf mit Scope, Alternativen (Inventory-integriert; eigenständiger Dienst), Vor-/Nachteilen, Modulgrenzen, Deaktivierung und Migration vorlegen. Wähle keine neue Architektur aus Bequemlichkeit. Falls Freigabe nach Projektregeln erforderlich: markiere Purchasing-Modulschreibpfade als blockiert, bereite reine Verträge, Tests und vorhandene autorisierte Teile vor. Bei erteilter lokaler Freigabe oder zulässiger lokaler Entscheidung: vollständig integrieren, insbesondere keine stillschweigende Entitlement-Erweiterung. Diese Planung genehmigt keine Produktionswirkung.

## 3. API, Daten und Historie

- Verwende existierende scoped Transaktionen, Validierung (Zod o. ä. nach Repo), DomainErrors, Versionierung, Audit und Providerports. Enge Response-DTOs statt pauschaler Tabellen-Exports. Kompatible Routen erhalten.
- Gemeinsame Partnerdaten: genau ein Schreibweg je Entität, atomare Rollen-/Default-Änderungen, optimistic locking, explizite Löschsemantik. Konflikte mit HTTP 409 bzw. bestehenden Codes, niemals last-write-wins bei konkurrierenden Entwürfen. Bei teilweiser Sichtbarkeit nur explizite Operationen an sichtbaren, erlaubten Objekten.
- Dokumente frieren Adresse, Name, Steuerdaten, Einheit, Währung, Preis/Kondition, Herkunft und Freigabestand bei der verbindlichen Belegstufe ein. Stammdatenänderungen wirken nicht rückwirkend. Vor dem Einfrieren dürfen autorisierte Entwürfe gezielt aktualisiert werden.
- Nummernkreise projektspezifisch und konkurrenzsicher, keine `max+1`-Rennen, keine Wiederverwendung referenzierter Nummern. Kundennummer und Debitor, Lieferantennummer und Kreditor sind fachlich unterschiedliche Identifikatoren.
- Geld/Quanten in existierenden exakten Dezimal-/Minor-Unit-Konventionen. Währung, Rundung, Einheit und Gültigkeit explizit. Keine implizite FX-Konvertierung, keine Addition unterschiedlicher Währungen oder nicht konvertierbarer Einheiten.
- Additive Migrationen; Bestand identifizierbar erhalten; neue Constraints erst nach sicherer Backfill-/Konfliktstrategie. Keine irreversible Bereinigung. Migrationsproben an synthetischen Daten und alten Fixtures; Forward-Recovery/Rollback dokumentieren.
- Wiederholte Imports, Freigaben, Receipts und Ereignisse idempotent mit dauerhaftem Origin-/Request-Key; Payload-Konflikte erkennen. Externe Events und Worker fail closed, wenn Rechte/Entitlements oder Zuordnung entfallen.

## 4. Einheitliches ERP-UI

Repo-Skills `orbit-ui-ux` und `orbit-erp-ui` beachten. Hauptsidebar beibehalten, links lokaler Kontextbaum, zentral paginierte konfigurierbare Liste, unten resizable Detail-/Schnellbearbeitung mit Tabs. Vollansicht mit lokalem Baummenü links neben der Sidebar. Schnell-/Vollansicht teilen denselben versionierten Entwurf, inklusive Dirty-State, Validierung, Versionskonflikt, Navigation und Abbruch. Keine konkurrierenden Editoren. Persistiere erlaubte Spalten, Reihenfolge, Sortierung und weitere vorhandene Listenpräferenzen pro Benutzer/Projekt/Liste. Keine sensiblen Spalten für unberechtigte Benutzer; Backend bleibt Autorität. Baumfilter, Suche, Paging und Sortierung konsistent. Keine funktionslosen Tabs, keine fiktiven Daten; erkläre deaktivierte Integrationen eindeutig. Responsive und Tastaturbedienung gemäß Skills, DE/EN bzw. vorhandener i18n-Mechanik; keine hardcodierten UI-Texte außer nach Repo-Konvention.

## 5. Datenschutz und sichere Integrationen

Bankdaten, personenbezogene Daten, Steuerdaten, Einwilligungen und vertrauliche Notizen sind getrennt zu autorisieren und zu minimieren. Keine Secrets oder vollständigen Bankdaten in Audit, Logs, Screenshots, Listen, Exports oder MCP. Verschlüsselung und File-Store nach Repo-Standard. Keine neu erhobenen optionalen Daten ohne geklärten Zweck. Opt-in nie aus fehlendem Status ableiten; Widerruf und Aufbewahrung berücksichtigen. Keine automatischen Dublettenmerges. Lösch-/Sperrstatus getrennt von gesetzlich erforderlicher Aufbewahrung; keine automatische personenbezogene Datenlöschung.

Externe Importadapter: isolierte Fixtures/Mocks; URL-Allowlist/SSRF-Schutz, sichere Secret-Referenzen, XML ohne externe Entitäten, begrenzte Datei-/Zeilen-/Antwortgrößen, CSV-Formula-Injection-Schutz bei Export, Pfad-/Archivgrenzen, Rate Limits und Backoff. Keine Live-Credentials. Keine ausgehenden Requests zu unfreigegebenen Zielen. Unbekannte Formate als nicht unterstützt kennzeichnen.

## 6. Verbindliche gemeinsame Testmatrix

| Testbereich | Mindestnachweis |
|---|---|
| Projekt-/Mandanten-Isolation | Fremde IDs in Lesen, Listen/Count, Writes, Files, Links und Import negativ testen. |
| Lizenz / Rolle | CRM aus bei erlaubter Minimaloperation; Sales-only, Inventory-only, Finance-only und Purchasing-only (sobald vorhanden); fehlendes Entitlement, deaktiviertes Projekt/Org, Leser vs. Writer; CRM/Finance-Sensitivdaten verweigert; UI und API konsistent. |
| Nebenläufigkeit | Veraltete Version, parallele Hersteller-/Partnerwrites, konkurrierende Standardadresse/Nummer/Preferred-Quelle; keine still verlorenen Daten. |
| Migration | Vorhandene Partner-, Hersteller-, CRM-, Sales-, Finance-, Portal-Referenzen und historische Snapshots bleiben erhalten; AP01-Regression. |
| Bedienung | Echte Such-/Filter-/Paging-Ergebnisse, persönliche Spalten, Schnell-/Volleditor, Konfliktanzeige, Tastatur, DE/EN, leere/fehlerhafte/gesperrte Zustände. |
| Fehlerpfade | Transaktionsrollback, unzulässiger Zustand, ungültige Werte, fehlender Provider, Archivierung, wiederholte Requests. |
| Sicherheit | Rechteprüfung auf jedem Schreibweg, kein Feld-/Objektleak, keine sensitiven Logs, Import/Export- und Datei-Prüfung. |
| Regressionschecks | Bestehende Architektur-/Modulgrenzen, relevante API-/DB-/UI-Tests, Typecheck, Lint, Build und Repo-Quality-Gates. |

Die echten Befehle aus `package.json`, Projektprofil und Repo-Workflows ableiten. Ausführung/Exit-Code belegen. Ein nicht ausgeführter Test ist kein bestandener Test. Browser-Screenshots mit synthetischen Daten; keine produktiven Kundendaten. Bei fehlerhafter oder fehlender Testumgebung Ursache und Auswirkung dokumentieren.

## 7. Definition of Done je Task

- Primäre Requirements und berührte Querschnitts-IDs nachvollziehbar abgebildet; konkrete DB-/API-/UI-/Test-Evidenz im Repo. `verified` nur nach tatsächlich passenden Nachweisen je Layer; bestehende zulässige Statuswerte verwenden.
- Keine neuen unautorisierten Abhängigkeiten, keine aus Versehen erweiterte Lizenz, keine Änderung von historischen IDs/Snapshots.
- Zugehörige Migration/Tests, API-Vertrag, UI, Fehlerfälle, Audit und Security-Review erledigt oder der offene Teil explizit blockiert.
- Nachweis der relevanten Quality Gates und ein Review des eigenen Diffs; lokale Commits und Fortschrittsdatei. AP02.9 fasst offene Querschnittsabhängigkeiten zusammen.
