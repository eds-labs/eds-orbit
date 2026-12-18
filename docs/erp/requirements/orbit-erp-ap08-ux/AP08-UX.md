# AP08-UX — Verkauf und Auftragsbearbeitung optimieren

**EDS Orbit ERP · Version 1.0 · 16.12.2026**
**Repository:** `eds-labs/eds-orbit` · Analysebasis `main@b1bf1fe28a84e0dad4959a1dbc17744670ea2475`
**Ziel:** Aus der implementierten AP08-Fachfunktionalität einen schnellen, übersichtlichen, konsistenten ERP-Arbeitsplatz machen. Keine Neuentwicklung des Verkaufsmoduls.

## Startauftrag für Codex

> Arbeite das vorliegende AP08-UX nacheinander ab. Beginne mit AP08-UX.01 bzw. dem ersten noch nicht abgeschlossenen Teil-AP. Prüfe vorab den aktuellen Repo-Stand und die Anweisungen in AGENTS.md. Bearbeite **genau einen Teil-AP pro Durchlauf vollständig**: notwendige Fach-/API-Ergänzungen, UI, Orbit Studio, relevante Tests, echte Browserprüfung, visuelle Nachweise, Review und lokaler Commit. Aktualisiere den separaten AP08-UX-Status und beende den Durchlauf mit einem Abschlussbericht. Starte den nächsten Teil-AP erst auf einen neuen Auftrag hin. Keine Produktionseingriffe ohne separate Freigabe.

**Fortsetzungsauftrag:** „Arbeite den nächsten offenen Teil-AP aus AP08-UX vollständig ab. Beachte den Status und die bisherigen Nachweise. Danach stoppen.“

The [AP08-UX.11–.16 continuation](AP08-UX.11-16.md) extends the package after AP08-UX.10. The [AP08-UX.17–.19 continuation](AP08-UX.17-19.md) builds on the single ERP sidebar and AP08-UX.16. Both continuations use the same [status file](STATUS.json).

## Ausgangslage und Abgrenzung

AP08 v2 hat laut Status am 16.12.2026 45 DONE- und zwei BLOCKED-Tasks. AP08.38 und AP08.39 warten auf AP06 Commerce. Beides bleibt unverändert. AP08-UX ist eine eigenständige Nacharbeit, keine Wiederöffnung der 45 erledigten Tasks.

Der Repo-Abgleich ergab insbesondere:

- Die Vertriebsstartseite bindet das neue Cockpit und die ältere Sales-Bearbeitung parallel ein.
- Der Auftrag nutzt bereits `RecordWorkspace`, `MasterDetailWorkspace` und Studio. Die Standardliste hat aber nur acht fachliche Spalten und wenige operative Filter.
- Die Auftragsakte enthält zahlreiche einzelne Aktionskomponenten im Kopfbereich; der nächste sinnvolle Schritt ist nicht deutlich genug hervorgehoben.
- Der gemeinsame Positionseditor ist tastaturbedienbar, stellt Positionen jedoch als separate Formularblöcke statt als kompakte Desktop-Matrix dar.
- Logistik hat einen Versand-Pilot, aber noch keinen durchgängigen Versandarbeitsplatz. Der bestehende Lieferschein bucht Bestandsmengen. Der Carrier-Adapter ist test-only.

**Nicht in diesem Paket:** AP06-Import/Reservierungsübergabe, neue Lager-/Versandbuchung, Pick/Pack, Versandregeln, produktive Carrier, neue Prozessautomatik, neues Belegmodell, PDF-Designer, neue allgemeine Studio-Architektur. Der spätere Versandumfang gehört zu AP04 (Lager, Bestände und Versand). AP08-UX stellt verfügbare Versanddaten und zulässige Links dar; kein erfundener Versandstatus, keine vorgetäuschte Übergabe und keine zweite Bestandsbuchung.

### Verbindliche Zielstruktur

- Bestehende globale Orbit-Shell → links gemeinsamer Verkaufs-Kontextbaum → rechts kompakte Tabelle → darunter resizable Quick-Bereich mit Tabs. Die Vollakte hat links einen Detailbaum an gleicher Stelle.
- Eine primäre, fachlich zulässige Aktion je Arbeitszustand; weitere Aktionen nach Zweck gruppieren. Keine redundanten Schaltflächen, verschachtelten Kartenketten oder unnötigen Pflichtdialoge.
- Aufträge/Angebote im Alltag direkt in Tabellen bearbeiten; Zusatzinformationen in Sektionen oder auf Anforderung. Desktop dicht, mobil adaptiv, ohne abgeschnittene Inhalte.
- Freigabe, Verfügbarkeit, Reservierung, Lieferung, Transport, Rechnung und Zahlung getrennt darstellen. Mengen verschiedener Einheiten niemals addieren; Status immer aus autoritativen Daten. Unbekannt oder nicht berechtigt ist nicht null und nicht „erledigt“.
- Standardlayout funktioniert ohne individuelle Konfiguration und ohne Designer-Lizenz. Persönliche Studio-Layouts und fachliche Prozessprofile bleiben getrennt.

### Quellen gezielt pro Task lesen

Alle folgenden Pfade sind relativ zum Repo-Root:

- `AGENTS.md`, vorhandene Repo-Skills `orbit-ui-ux` und `orbit-erp-ui` (tatsächliche Skill-Pfade ermitteln).
- `docs/DESIGN_SYSTEM.md`, `docs/ORBIT_STUDIO.md`, `docs/erp/requirements/navigation-dashboard-favorites.md`.
- Unter `docs/erp/requirements/orbit-erp-ap08/`: `STATUS.json`, `REGELN.md`, `REFERENZEN.md`, `contracts/01-ui.md`, `contracts/05-modules.md`, `contracts/07-studio.md` sowie die betroffene Evidence/Task-Datei.
- Bildreferenzen unter diesem Verzeichnis: **nur bestätigte Variante 1** aus `references/primary/` und die jeweils passende Collage aus `references/supplementary/`. Nicht die archivierten Alternativentwürfe. Fachvertrag vor Designsystem vor Konzeptbild; Bildzahlen sind keine fachlichen Testwerte.

## Bearbeitungsregeln für alle Teil-APs

1. **Preflight:** HEAD, Arbeitsbaum, aktuelles AP08-UX-Protokoll und betroffene Repo-Anker prüfen. Keine fremden Änderungen überschreiben. Abweichungen zur Analysebasis kurz dokumentieren; aktueller Code hat Vorrang. Nur relevante Referenzen und Tests laden.
2. **Klein bleiben:** Einen Teil-AP vollständig implementieren und prüfen, nicht den Rest vorsorglich mitbauen. Bestehende native Komponenten, Fachaktionen, Autorisierung, Transaktionen, Versionierung, Idempotenz und Tests wiederverwenden. Fehlende Fachvoraussetzung sichtbar markieren; keine Attrappen. Größere Scope-Erweiterung vorab zur Entscheidung melden.
3. **Studio pro Task:** Betroffene stabile View-/Table-/Field-/Component-/Filter-/Sort-IDs erhalten; Registrierungen, Runtime, Standardlayout, bestehende Profile und Coverage im selben Durchlauf nachführen. Keine parallelen Preferences. Alte Publikationen und persönliche Varianten respektieren; keine ungefragte Rücksetzung. Native Pflichtaktionen und Validierung dürfen durch Layouts nicht umgangen werden. Teste betroffene Standard-, Custom-/Publish-, Restore- und Fallback-Pfade; Rechte/Module/Projektgrenzen sowie Dirty-Drafts bei betroffenen Schreibansichten. Keine neue globale Feature-Flag ohne Bedarf.
4. **Visuelle Abnahme pro Task:** Vorher und nachher in derselben lokal laufenden App mit identischem synthetischem Datensatz und Viewport aufnehmen. Desktop mindestens 1440 × 900; für betroffene responsive Pfade mindestens 390 px, für gemeinsame Layoutänderungen zusätzlich 320, 760 und breite Desktopansicht. Hell/Dunkel bei betroffenen Tokens prüfen. Screenshots öffnen und beurteilen: Hierarchie, Tabellenlesbarkeit, Platzbedarf, Fokus, Scrollen, abgeschnittene Texte, verständliche Zustände und reale Bedienfolge. Keine Screenshots aus Mockups als Nachweis verwenden.
5. **Technische Abnahme:** Betroffene Unit-/Integrations-/Browser-Regressionen, Lint, Typecheck und vorgeschriebene Repo-Gates ausführen; Build bei relevantem Web-/API-Change. Fehler beheben, Tests erneut ausführen. Echte API-Antworten und Persistenz kontrollieren statt UI-Erfolg zu simulieren. Kein Dummy-Erfolg und kein DONE bei fehlendem Pflichtnachweis.
6. **Abschluss:** Eigener Status/Evidence, Reviewbefunde, Commit, Screenshots und offene Grenzen dokumentieren. Lokaler Commit nach Repo-Regeln. Kein automatischer Main-Push oder Deploy. Eine mögliche Produktionsfreigabe gesondert einholen.

## Task-Übersicht

| ID | Teil-AP | Voraussetzung |
| --- | --- | --- |
| AP08-UX.01 | Verkaufsnavigation | AP08-Kern |
| AP08-UX.02 | Auftragsübersicht Variante 1 | .01 |
| AP08-UX.03 | Einheitlicher Belegkopf und nächste Aktion | .02 |
| AP08-UX.04 | Kompakter Positionseditor | .03 |
| AP08-UX.05 | Einheitliche Schnellansichten | .04 |
| AP08-UX.06 | Folgebeleg-Assistenten | .05 |
| AP08-UX.07 | Verkaufscockpit | .06 |
| AP08-UX.08 | Studio-Standardlayouts und Arbeitsprofile | .07 |
| AP08-UX.09 | Integrierte UX-Abnahme | .08 |
| AP08-UX.10 | Article selection independent of stock positions | .09 |

---

## AP08-UX.01 — Einheitliche Verkaufsnavigation

**Ergebnis:** Ein eindeutiger Einstieg in Verkauf; alle Belegarten im selben Kontextbaum.

**Umsetzen**
- Verkaufsbaum mit Cockpit, Angeboten, Aufträgen, Lieferscheinen, Rechnungen und Rückständen/Klärung. Retouren und Versand als rechte-/modulabhängige Links zur zuständigen Logistik, ohne parallelen Datenbestand. Bestehende ERP- und Favoriten-Navigation nutzen.
- Die neue Übersicht ist der reguläre Einstieg. Legacy-Verkaufsoperationen nicht mehr pauschal darunter rendern; vorhandene, noch benötigte Aktionen über den jeweils passenden Datensatz oder einen klaren nativen Einstieg erhalten. Bestehende Deep Links und Entwurfsrouten kompatibel halten.
- Kontextnavigation bleibt neben der globalen Sidebar beim Wechsel der Listen konsistent; aktiver Bereich eindeutig, keine zweite redundante Linkleiste.

**Abnahme:** Verkauf → Angebote → Aufträge → Lieferscheine → Rechnung, Zurück, bestehende Entwurfslinks und Favoriten prüfen. Keine bisher erreichbare Fachaktion verschwindet. Modul-off-/Rollenvariante prüfen.

**Anker:** `apps/web/src/modules/sales/manifest.tsx`, `sales.tsx`, `sales-record.tsx`; bestehender ERP-Shell. Referenz `primary/01-order-workspace.png`.

## AP08-UX.02 — Auftragsübersicht nach Variante 1

**Ergebnis:** Operative Priorisierung aus der Liste ohne Öffnen jedes Auftrags.

**Umsetzen**
- Bestehende serverpaginierte Liste und Quick-Bereich erhalten. Eine kompakte Such-/Filterleiste, kontextabhängige Auswahlaktionen und dichte, konfigurierbare Spalten.
- Ergänze aus autoritativen Quellen: Auftragswert mit Währung und klarer Basis, Liefertermin, Quelle soweit bekannt, Verfügbarkeit/Erfüllungsfortschritt und Klärungsgrund. Versandstatus nur bei vorhandener autorisierter Transportprojektion; andernfalls explizit nicht verfügbar. Keine Commerce-Implementierung.
- Operative Filter/Counts für Klärung, fehlende Ware, Teillieferung und lieferfähige Aufträge mit nachvollziehbarer Semantik; „versandbereit“ erst bei belastbarer Versandfreigabe. Daten, Filter und gegebenenfalls Sortierung vor Pagination. Sinnvolle Standards, optionale Spalten über Studio.

**Abnahme:** >100 Aufträge, Suche/Seitenwechsel, gemischte Einheiten/Währungen, Teillieferung, fehlende Daten, Finance/Inventory/Logistik-off. Auswahl und Rückkehr samt Scroll/Fokus bleiben erhalten; Desktop erlaubt Liste und Quick gleichzeitig.

**Anker:** `apps/web/src/modules/sales/order-workspace.tsx`, `apps/api/src/modules/sales/order-list.ts`, `packages/schemas/src/sales-order-list.ts`, `packages/studio/src/sales-order-list.ts`.

## AP08-UX.03 — Einheitlicher Belegkopf und nächste Aktion

**Ergebnis:** Benutzer erkennt Status, Hindernis und nächsten sinnvollen Schritt unmittelbar.

**Umsetzen**
- Wiederverwendbaren kompakten Belegkopf für Angebot, Auftrag, Lieferschein und Rechnung etablieren. Belegnummer, Kunde, relevante Termine, Betrag/Währung und unabhängige Statusinformationen klar priorisieren.
- Eine zustandsabhängige Hauptaktion aus bereits zulässigen Fachaktionen ableiten; z. B. Entwurf bearbeiten/freigeben, Freigabe anfordern, Rückstand klären, Lieferung bearbeiten, Rechnung erstellen. Blocker mit Ursache und zuständiger Aktion zeigen. Keine neue Versandübergabe behaupten, solange AP04 sie nicht liefert.
- Weitere Aktionen in nachvollziehbaren Gruppen bündeln (Bearbeiten, Folgebelege, Ausgabe, weitere Aktionen). Rabatte, Anzahlungen, Reservierungen, Lieferantenversand und Sonderfälle vollständig erreichbar halten. Native geschützte Assistenten und Serverprüfungen unverändert nutzen; Studio-Werkzeuge optisch sekundär.

**Abnahme:** Entwurf, Freigabesperre, Vorkasse, Teil-/Vollbelieferung, Dienstleistung, Direktverkauf, fehlende Berechtigung und unveränderlicher Altbeleg. Keine falsche Hauptaktion oder fehlende Spezialaktion; Quick/Voll konsistent.

**Anker:** `apps/web/src/modules/sales/order-record.tsx`, `offer-record.tsx`, `delivery-record.tsx`, `invoice-record.tsx`. Referenz `primary/02-order-record.png`.

## AP08-UX.04 — Kompakter Positionseditor

**Ergebnis:** Auch ein Auftrag mit vielen Positionen lässt sich schnell erfassen und ändern.

**Umsetzen**
- Bestehenden gemeinsamen `SalesPositionEditor` auf Desktop als kompakte editierbare Positionsmatrix gestalten: Artikel/Bezeichnung, Menge/Einheit, Einzelpreis, Rabatt und Summe. Einheitliche Spaltenköpfe, sinnvolle Breiten, dauerhaft erreichbare Summen und Hinzufügen-Aktion.
- Zusatztexte, individuelle Faktoren, Konditionen und Verfügbarkeitsdetails zur ausgewählten Position ein-/ausklappbar anbieten. Mobil vorhandenes kompaktes Formularmuster verwenden. F2-Artikelsuche, Enter/Tab, Zeilenwechsel, Duplizieren, Löschen, Freitext-/Dienstleistungspositionen und Validierungsfokus erhalten.
- Angebot und Direktauftrag verwenden denselben Editor. Bei Rechnungsentwürfen vorhandene native quellgebundene Mengen-/Positionseditoren nur dort optisch angleichen, wo die gemeinsame Komponente ohne fachliche Änderung passt. Keine Änderung der Preis-/Mengenberechnung oder an festgeschriebenen Belegen.

**Abnahme:** 1, 20 und mindestens 50 Positionen, Tastaturerfassung, Artikelwechsel, Dezimalmengen, Setartikel, Rabatt/Steuer, Konflikt und erneutes Öffnen. Beträge/Persistenz unverändert. Kein verstecktes Pflichtfeld.

**Anker:** `apps/web/src/modules/sales/sales-position-editor.tsx`, `sales-position-editor.module.css`, `offer-line-editor.tsx`, `order-draft.tsx`; Referenz `supplementary/03-editor-assistant-board.png`.

## AP08-UX.05 — Einheitliche Schnellansichten

**Ergebnis:** Häufige Prüfungen und zulässige Änderungen bleiben innerhalb der aktuellen Liste.

**Umsetzen**
- Listen für Angebote, Aufträge, Lieferscheine und Rechnungen an gemeinsame Master/Detail-Interaktion angleichen: ausgewählte Referenz/Kunde, relevante Hauptaktion, einheitliche Tab-Namen für gleiche Sachverhalte, größenverstellbare und einklappbare Quick-Ansicht.
- Für Aufträge Positionen, Belege, Lieferung/Versand (nur echte Daten), Zahlung (berechtigt) und ggf. Kommunikation aus vorhandenen Quellen erreichbar machen. In anderen Belegarten nur fachlich passende Tabs; keine leeren Dummy-Bereiche.
- Bestehende Vollakten, Quick-Edit, Work-Tabs und `useRecordTransition` nutzen. Bei abgespeichertem Layout oder Dirty-Draft keine stillen Änderungen. Kunden-Verkaufsakte an die gleichen Rückkehr-/Selektionsregeln anbinden, soweit im gemeinsamen Pfad betroffen.

**Abnahme:** Mehrfachauswahl vs. aktiver Datensatz, Bearbeiten/Speichern/Verwerfen, Tab-/Belegwechsel, Splitter, Vollakte öffnen und Zurück. Alte Studio-Layouts und zwei unabhängige Entwürfe erhalten.

**Anker:** `apps/web/src/modules/sales/{offer,order,delivery,invoice}-workspace.tsx`, `work-tabs.tsx`, `customer-workspace.tsx`; gemeinsame Record-/Studio-Runtime.

## AP08-UX.06 — Folgebelege und Belegfluss vereinfachen

**Ergebnis:** Die normale Lieferung oder Rechnung ist schnell erreichbar; Ausnahmen bleiben kontrollierbar.

**Umsetzen**
- Bestehende Liefer- und Rechnungsassistenten auf gemeinsamen Interaktionsablauf bringen: geeignete Positionen und Mengen vorausfüllen, kompakte Kontrolle, explizite Buchungsbestätigung, Ergebnis mit Direktlink. Bei Teil-/Sammelfällen erweiterte Auswahl statt unnötiger Pflichtschritte.
- Fehler, Sperren, geänderte Preview, konkurrierende Buchung und unbekanntes Ergebnis verständlich behandeln; vorhandene Retry-/Receipt-Pfade verwenden.
- Belegfluss aus vorhandenen echten Beziehungen erreichbar machen. Angebot, Auftrag, Lieferungen, Rechnung/Korrektur und Zahlungen eindeutig unterscheiden; Verzweigungen und Sammelbezüge erhalten. Falls bereits echte verknüpfte Sendungsreferenzen verfügbar sind, im Kontext verlinken; keine fiktiven Kanten.

**Abnahme:** Standardlieferung, Teillieferung/Rest, Stapel/Sammellieferung, Teil-/Sammelrechnung, Leistungsrechnung, stale Preview und Wiederholung ohne doppelte Buchung. Beleggraph/Quellenliste öffnen den korrekten Datensatz.

**Anker:** `apps/web/src/modules/sales/delivery-assistant.tsx`, `delivery-batch.tsx`, `consolidated-delivery.tsx`, `invoice-draft.tsx`, `invoice-issue.tsx`, `order-document-flow.tsx`. Referenz `primary/05-document-flow.png` und Folgebeleg-Collage.

## AP08-UX.07 — Verkaufscockpit als Arbeitsvorrat

**Ergebnis:** Innendienst und Verkaufsleitung erkennen sofort, was zu bearbeiten ist.

**Umsetzen**
- Bestehendes SalesCockpit als klaren Einstieg nutzen: reduzierte relevante Kennzahlen mit direkter Filterwirkung, darunter priorisierte Aufgabenliste mit Beleg/Kunde, Ursache, Termin, Zuständigkeit und nächster Aktion.
- Vorhandene Aufgabenquellen für Angebote, Freigaben, Klärung, Rückstände, lieferbare Aufträge und offene Abrechnung nutzen. Kein dekorativer KPI ohne belastbare Quelle oder Aktion. Aufgaben aus autorisierter Projektion zählen und filtern.
- Rückstand/Beschaffung aus dem Aufgaben-Kontext mit dem passenden Datensatz und ggf. Position öffnen. Bestehenden Orbit Dashboard Designer bzw. registrierte Widgets nur bei passendem vorhandenem Vertrag nutzen; denselben fachlichen Reader wiederverwenden, kein zweites Dashboard-System.

**Abnahme:** Aufgabenzahl und Liste stimmen überein; Klick führt zur konkreten Aufgabe und nach Abschluss verschwindet sie nach Refresh. Rechte, Raum-/Projektwechsel und fehlende Module. Auf Desktop ohne übermäßige Kartenfläche.

**Anker:** `apps/web/src/modules/sales/cockpit.tsx`, `backlog-workspace.tsx`, `apps/api/src/modules/sales/cockpit.ts`, `packages/studio/src/sales-cockpit.ts`. Referenz `supplementary/08-cockpit-backlog-board.png`.

## AP08-UX.08 — Studio-Standardlayouts und Arbeitsprofile

**Ergebnis:** Ohne Konfiguration guter Standard; mit Studio rollenbezogen anpassbar.

**Umsetzen**
- Die in .01–.07 jeweils bereits aktualisierten Standardansichten im Zusammenhang abstimmen. Stimmige Tabellenbreiten/Spaltenreihenfolge, Quick-Tabs, Detailbaum, Pflichtinfos und Action-Hierarchie. Bestehende Profilbasis für Vertrieb, Lager/Versand und Buchhaltung weiterentwickeln; nur verfügbare und berechtigte Felder/Views verwenden.
- Studio-Werkzeuge auf angemessener Ebene platzieren. Veröffentlichte Projekt-/Organisationslayouts, persönliche Anpassungen, Rollenzuweisung und Restore respektieren. Kein stiller Massentransfer auf neue Standards; bestehende IDs erhalten oder notwendige kompatible Migration begründen.
- Neue oder veränderte Definitionen in bestehender Registry und Coverage vollständig abbilden. Vorhandene Designer-/Lizenz-/Feature-Gates nicht ausweiten; Prozessprofile weiterhin nur fachliche Regeln.

**Abnahme:** Standard, veröffentlichte Anpassung, persönliche Variante, Profilwechsel mit Dirty-Draft, Restore, altes Layout, unberechtigter Benutzer, Designer-unlizenziert und Flag-off. Kein Datenverlust oder fachlicher Write durch Layoutänderung.

**Anker:** `packages/studio/src/sales-*.ts`, `table-references.ts`, `profile-references.ts`; `apps/web/src/platform/studio/`; `docs/ORBIT_STUDIO.md` und AP08-Studio-Coverage.

## AP08-UX.09 — Integrierte UX-Abnahme

**Ergebnis:** Belegübergreifender Arbeitsablauf ist verständlich und tatsächlich nutzbar.

**Durchführen**
- Synthetische Fälle im echten Browser als berechtigte Testbenutzer abarbeiten: (A) Angebot → Auftrag → Freigabe → Teil-/Restlieferung → Rechnung → Zahlung; (B) Direktauftrag mit vielen Positionen und Kontextwechsel; (C) Rückstand/Klärung und Zuteilung; (D) Dienstleistungsrechnung ohne Inventory; (E) Retoure/Korrektur und Belegfluss; (F) Studio-Profil/Standardfallback.
- Pro Fall Klicks, unnötige Modals, Kontextwechsel, Scrollwege und Fehlerreparatur festhalten. Vergleichbare Vorher-/Nachher-Screenshots der Kernansichten gegenüber Variante 1 bewerten. Auffällige Reibung im bestehenden Scope beheben und betroffene Tests erneut ausführen; neue Funktionen nur als Folgeauftrag dokumentieren.
- Unvollständigen Versand und AP06 sichtbar abgrenzen. Keine künstliche End-to-End-Abnahme des späteren physischen Versands.

**Abnahme:** Alle Fälle mit echten gespeicherten Zuständen, korrekten Buchungsmengen/Beträgen und stabiler Navigation nachvollziehbar; kein unberechtigter Zugriff. Prüfe die bestehenden AP08-Kernregressionen sowie betroffene Studio-, Browser- und Build-Gates. Abschlussbericht mit offenen UX-Befunden und Folgeabhängigkeiten; keine fingierte Produktionsabnahme.

**Anker:** `docs/erp/requirements/orbit-erp-ap08/ABNAHME.md`, `evidence/AP08.45.md`, vorhandene AP08-Playwright- und API-Tests, `fixtures/reference-cases.json`.

---

## AP08-UX.10 — Article selection in offers and order drafts

A shared catalogue must support sellable article masters regardless of stock
availability. Draft and offer references persist independently of warehouse
positions. The existing operational checks govern reservation, delivery and
direct sale. Acceptance covers the article matrix, historical references,
project scope and the distinct catalogue states.

See the [local acceptance record](evidence/AP08-UX.10.md).

---

## Status- und Abschlussprotokoll

Codex legt beim ersten Durchlauf im Repo ein **separates** Statusprotokoll an, empfohlen unter `docs/erp/requirements/orbit-erp-ap08-ux/STATUS.json`. Evidence je Task unter `evidence/AP08-UX.XX.md` desselben Verzeichnisses. Die AP08-v2-Statusdatei nicht überschreiben. Diese Markdown-Datei kann als `AP08-UX.md` dort abgelegt werden. Status-IDs beginnen mit `AP08-UX`.

Tasks start in `TODO`. Zulässige Übergänge: `TODO → IN_PROGRESS → DONE` oder `BLOCKED`. Bei einem begonnenen Durchlauf diesen zuerst fortsetzen; Blocker nicht durch einen stillen Wechsel umgehen. Abhängigkeiten erst nach DONE. Ohne notwendige Freigabe keine Produktionsaktion.

**Abschlussnachweis (pro Task):**

- Task-ID, Start-HEAD, Implementierungscommit, Status und geprüfter Scope
- Umgesetzte Pfade, fachliches Beispiel, betroffene Studio-Definitionen/Coverage (oder begründetes N/A)
- Tests mit tatsächlichen Kommandos, Ergebnissen und ggf. reproduzierbaren Blockern
- Vorher-/Nachher-Screenshots als lokale Artefaktpfade, Viewports und kurze visuelle Bewertung; keine personenbezogenen Daten
- Reviewbefunde und Behebung, verbleibende Grenzen, nächster Teil-AP

**DONE** bedeutet vollständige lokale Umsetzung einschließlich sämtlicher Abnahmekriterien. Implementiert, lokal abgenommen, gemergt, deployed und produktiv abgenommen sind getrennte Aussagen. AP08-UX.09 ersetzt keine separate Produktivfreigabe.

**Priorität:** Bedienbarkeit vor zusätzlichen Funktionen. Nicht mehr UI, sondern weniger Reibung bei der täglichen Arbeit.
