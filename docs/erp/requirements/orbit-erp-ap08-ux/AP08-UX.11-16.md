# AP08-UX — Fortsetzung 11–16: Auftragsarbeitsplatz

**EDS Orbit ERP · 17.12.2026 · Ergänzung 1.0**

**Repository:** `eds-labs/eds-orbit` · Basis: `main@f15bce27b93f661aa364f8b04a616cedca58d89b` (Deployment AP08-UX.10).

## Startauftrag für Codex

> Übernimm diese Ergänzung in das bestehende AP08-UX-Paket und prüfe den aktuellen Repo-Stand sowie AGENTS.md. Beginne mit **AP08-UX.11**. Setze genau einen Teil-AP pro Auftrag vollständig um, einschließlich betroffener API, UI, Studio, Tests, echter lokaler Browserabnahme, Evidence und lokalem Commit. Danach stoppen. Starte den nächsten Teil-AP erst auf einen weiteren Auftrag. Keine automatischen Main-Pushes oder Deployments.

**Fortsetzungsauftrag:** „Arbeite den nächsten offenen Teil-AP aus AP08-UX.11–.16 vollständig ab. Danach stoppen.“

## Ausgangslage

- AP08-UX.01–.10 stehen im bestehenden `STATUS.json` auf DONE. Die ursprüngliche Artikelauswahl wurde mit `f4cd62c6` korrigiert. Live wurde bei Artikel 0001 „Test“ die Auswahl trotz fehlender Lagerposition sowie die Übernahme der Beschreibung und Einheit bestätigt; ein produktiver Auftrag wurde nicht gespeichert.
- Die Oberfläche verwendet noch getrennte Bereiche „Overview“ und „Line items“, einen nativen Kundenselect und eine separate Artikelsuche. Die Auftragsliste und Quick-Ansicht sollen erhalten bleiben.
- AP08-UX.11–.16 sind eine gezielte Fortsetzung; .01–.10 nicht erneut ausführen. Die ursprünglichen AP08.38/.39-Abhängigkeiten zu AP06 bleiben offen, sofern nicht inzwischen fachlich gelöst. Physischer Versand, Pick/Pack, Carrier und Bestandsbuchungen gehören zu AP04 bzw. den zuständigen Modulen.
- Repo-Anker sind Orientierung, keine Vorgabe für einen Parallelbau. Aktuelle Fähigkeiten und Datenverträge im jeweiligen Teil-AP prüfen.

## Verbindliches UX-Zielbild

**Auftragsübersicht (Variante 1):** Status-/Filterbaum neben der globalen Sidebar, kompakte Suche/Filter, konfigurierbare Auftragsliste, größenverstellbare Quick-Ansicht unterhalb. Ein einfacher Zeilenklick zeigt Positionen und ausgewählten Auftragskontext; Kommentare/Notizen und zulässige Aktionen sind unmittelbar erreichbar. Belegfluss, Lieferung/Versand und Zahlung sind ergänzende Ansichten. Doppelklick oder Auftragsnummer öffnen den Auftrag direkt.

**Vollansicht (Neuanlage und bestehender Auftrag):** eine Arbeitsfläche statt verpflichtender Bereichswechsel. Vorhandene Studio-Hybrid-/Formularkomponenten verwenden, mit eigenständigem Orbit-Design. Die JTL-Referenzen dienen nur dem Verständnis der Arbeitsabläufe, nicht als visuelle Kopiervorlage.

```text
┌─────────────────────────────────────────────────────────────────────┐
│ ← Aufträge    Auftrag / Belegnummer · Kunde · Status    Aktionen …  │
├─────────────────────────────────┬───────────────────────────────────┤
│ Kunde suchen / auswählen        │ Auftragsdaten & Konditionen      │
│ Rechnungsadresse                │ Datum, Referenz, Zahlung, Währung│
│ Lieferadresse / wie Rechnung    │ Versandart, Liefertermin*        │
├─────────────────────────────────┴───────────────────────────────────┤
│ Positionen     [ Artikelnummer / EAN / Name suchen … ]   + Artikel   │
│ Art.-Nr. | Artikel | Menge/ME | Verfügbar* | Netto | Rabatt | Summe │
│ …                                                                   │
│ + Freiposition                                     Zusatzdetails … │
├─────────────────────────────────┬───────────────────────────────────┤
│ Kundenkommentar / interne Notiz*│ Warenwert | Versand* | Steuer    │
│ Anhänge · Belegfluss · Historie* │ Gesamtbetrag                      │
├─────────────────────────────────┴───────────────────────────────────┤
│ Abbrechen                       Speichern     Speichern & schließen │
└─────────────────────────────────────────────────────────────────────┘
```

\* Nur echte, berechtigte Daten/Funktionen bzw. nachvollziehbar „nicht verfügbar“; keine Attrappen. Details, Historie, Anhänge oder eigene Felder dürfen sekundäre Tabs/Drawer nutzen. Keine Pflicht-Tabs für Kunde, Adressen, Konditionen, Positionen, Summen und Speichern. Der vorhandene ERP-Kontext bleibt erreichbar, nimmt aber im Editor nicht unnötig Platz weg.

**Desktop-Ziel:** Bei 1440 × 900 und 1366 × 768 sind Kunde, Positionskopf/erste wichtige Zeilen und Summen/Aktionen gleichzeitig sichtbar; kompakte Adresszusammenfassung, bei Bedarf aufklappbar. Bei 20/50 Positionen skalierender Grid-Scroll mit erreichbaren Summen und Aktionen; keine horizontale Seitenüberbreite. Breiter Desktop und mobile Ansicht adaptiv. Globale Shell nicht neu entwickeln.

## Durchführung und Abschluss (gilt für alle sechs Aufgaben)

1. Vor dem Start: Repo-HEAD, Arbeitsbaum, AGENTS.md, bestehende UI-/ERP-Skills, betroffene Fachverträge, `docs/DESIGN_SYSTEM.md`, `docs/ORBIT_STUDIO.md` und aktuelle AP08-UX-Evidence prüfen. Nur die für den Teil-AP notwendigen Dateien laden.
2. Erweitere das vorhandene `docs/erp/requirements/orbit-erp-ap08-ux/STATUS.json` einmalig um .11–.16 als TODO (bestehendes Schema). .01–.10 und ihre Evidence unverändert lassen. Ergänzung als separate Datei im selben Paket ablegen. Bearbeitungszustände: TODO → IN_PROGRESS → DONE oder BLOCKED; einen laufenden Auftrag zuerst abschließen, Abhängigkeit jeweils vorheriger DONE-Task.
3. Bestehende fachliche Aktionen/Autorisierung, Mandanten-/Projektgrenzen, Lizenz-/Modulgrenzen, Versionierung, Dirty-Guard, Idempotenz und Servervalidierung erhalten. Keine Mockdaten im Produkt, kein paralleles Draft-, Layout- oder Preference-System. Keine neue Gesamtarchitektur.
4. Bei betroffenen Studio-Views stabile IDs, Registry, Coverage, Standardfallback, veröffentlichte und persönliche Layouts sowie Profile erhalten. Der neue Standard funktioniert ohne Designer-Lizenz oder manuelle Konfiguration. Native Pflichtaktionen bleiben geschützt; alte Layouts nicht ungefragt zurücksetzen.
5. Betroffene Tests und Repo-Gates (Lint, Typecheck, bei relevanten Änderungen Build, Unit-/API-/Browser-Regressionen) ausführen. Echte lokale App mit synthetischen Testdaten und Persistenz prüfen. Screenshots vorher/nachher bei gleichem Datensatz: 1440 × 900, bei Layoutänderungen zusätzlich 1366 × 768, 1920 × 1080 und 390 px (ggf. 320/760 px); Hell/Dunkel bei betroffenen Tokens. Screenshots tatsächlich ansehen. Fehler beheben, Tests wiederholen.
6. Evidence unter [Evidence-Verzeichnis](evidence/) als `AP08-UX.XX.md`: Start-HEAD, Änderungspfade, Commit, Tests mit Ergebnissen, Screenshots, fachliche/visuelle Abnahme, Studio (oder begründetes N/A), Grenzen, nächste ID. DONE erst bei vollständiger lokaler Abnahme; Blocker mit Ursache dokumentieren. Lokaler Commit, danach stoppen. Deployment/Produktivabnahme sind separate Freigaben.

## Teil-APs

| ID | Aufgabe | Abhängigkeit |
|---|---|---|
| AP08-UX.11 | Artikel- und Kundensuche | .10 |
| AP08-UX.12 | Integrierte Auftragsmaske und direktes Bearbeiten | .11 |
| AP08-UX.13 | Stammdaten, Konditionen, Adressen und Preise | .12 |
| AP08-UX.14 | Tastaturbedienung und schnelle Positionserfassung | .13 |
| AP08-UX.15 | Einheitlicher Angebots- und Auftragseditor | .14 |
| AP08-UX.16 | Praxisnahe Gesamtabnahme | .15 |

---

## AP08-UX.11 — Artikel- und Kundensuche

**Ergebnis:** Kunde und Artikel lassen sich schnell finden, ohne lange native Dropdowns.

**Umsetzen**
- Wiederverwendbare Suchauswahl für Artikel in Auftrag/Angebot: direkte Texteingabe nach SKU, Name, EAN/GTIN, HAN und Alternativcode, soweit vorhanden. Bestehende AP01-Suche und AP08-UX.10-Referenzen nutzen; serverseitig begrenzte/paginierte Ergebnisse statt vollständiger Stammdatenladung. Relevante Treffer mit SKU, Bezeichnung, Einheit, Varianten-/Setkennzeichen und verfügbarer Menge, wenn autoritativ; Standortwahl bei Bedarf separat.
- Kundensuche nach Kundennummer, Name/Firma und Ort über bestehenden AP02/CRM-Reader. Auswahl und bestehende Anlageaktion mit Rückkehr in denselben Entwurf.
- Tastatur: Pfeile/Enter/Escape, F2-Artikelsuche; Auswahl übernimmt native ID, Beschreibung und Einheit. Freiposition ist separate bewusste Aktion. Lade-, Leer-, Fehler- und Berechtigungszustände unterscheiden. Keine Preislogik-Änderung.

**Abnahme:** Exakte/partielle SKU/EAN, 1.000+ Artikel/Kunden als skalierbarer Testdatensatz, Varianten/Set/Dienstleistung, Artikel ohne Lagerposition und mit Nullbestand, gesperrter Artikel, Fremdprojekt und Fehler/Retry. Auswahl, Speichern und Wiederöffnen in Angebot/Auftrag mit echten IDs; .10 unverändert.

**Anker:** `sales-position-editor.tsx`, `offer-draft.ts`, `order-draft-fields.tsx`, `order-draft.tsx` unter `apps/web/src/modules/sales/`; Inventory/CRM-Reader, Sales line-catalog und Schemas.

## AP08-UX.12 — Integrierte Auftragsmaske und direktes Bearbeiten

**Ergebnis:** Auftrag öffnen und sofort arbeiten; Hauptinformationen und Positionen auf einer Seite.

**Umsetzen**
- Einzelklick in der Liste = Quick-Ansicht (Positionen als Standard, Kontext/Notizen und erlaubte Aktionen); Doppelklick, Auftragsnummer und Öffnen = direkt zur passenden Vollmaske. Neue und bestehende Entwürfe im gleichen kompakten Workspace (Zielbild oben). Kein vorgeschalteter „Bearbeiten“-Klick.
- Zustands-/rechteabhängig editierbare Felder direkt aktiv. Bestehende offene/teilgelieferte Aufträge nur über bereits fachlich zulässige Änderungswege; gesperrte Werte im selben Layout lesbar mit Grund. Nicht editierbare Aufträge niemals an die nur für Entwürfe zulässige Edit-Route schicken. Keine neue allgemeine Schreibberechtigung auf freigegebene Belege.
- Kunde, Adresszusammenfassungen, vorhandene Konditionen/Versandinformationen, Positionen und Echt-Summen gleichzeitig zeigen. Zusatzdetails nach Bedarf; Top-Bereich kompakt/einklappbar. Bestehende Studio-Standardlayouts kompatibel weiterentwickeln.
- Speichern bleibt im Auftrag; Speichern & schließen kehrt nach erfolgreichem Save zum ursprünglichen Listenzustand zurück; Abbrechen mit Dirty-Guard. Freigabe/Buchung getrennte native Aktionen.

**Abnahme:** Neu, Entwurf öffnen ohne Extra-Klick, offener/teilgelieferter/festgeschriebener/stornierter Auftrag, nur Leserecht, Versionskonflikt, zwei Entwürfe und Listenrückkehr mit Filter/Sortierung/Scroll/Auswahl. Desktop-Zielbild nachweisen, 50 Zeilen, Studio-Standard/Custom/Fallback. Fehlende Fachfelder aus .13 nicht vortäuschen.

**Anker:** `order-workspace.tsx`, `sales-record.tsx`, `order-record.tsx`, `order-draft.tsx`, `work-tabs.tsx`, `apps/api/src/modules/sales/order-drafts.ts`; registrierte Studio-Auftragslayouts und Shell.

## AP08-UX.13 — Stammdaten, Adressen, Preise und Konditionen

**Ergebnis:** Standardauftrag benötigt nur Kundenauswahl, Artikelauswahl, Menge und Speichern.

**Umsetzen**
- Kunde übernimmt verfügbare Rechnungs-/Lieferadresse (getrennt, „wie Rechnung“), Sprache, Währung, Zahlungskonditionen sowie vorhandene Versandvorgaben. Kompakte Zusammenfassung, gezieltes Ändern im Auftrag statt Stammdatenüberschreibung.
- Artikel/Menge übernimmt native AP03-Preisermittlung einschließlich gültiger Kundengruppe, Menge, Einheit, Währung, Steuer/Rabatt. Preisquelle und autorisierte manuelle Abweichung erkennbar. Fehlender Preis ist nicht 0 und braucht eine klare Aktion/Validierung.
- Kunden-/Artikel-/Mengenwechsel berechnet nur betroffene Vorgaben neu; manuelle Werte nicht still überschreiben. Gespeicherte Konditionen/Snapshots respektieren, Änderungen explizit übernehmen.
- Versandart/-kosten nur an vorhandene native Verträge binden. Fehlende Versandfunktion als AP04-Abhängigkeit dokumentieren, keine künstliche Versandposition oder Transportstatus. Netto, Steuer und Brutto über bestehende Berechnung.

**Abnahme:** Kunde mit abweichender Lieferadresse, Kunde ohne Vorgaben, kundenspezifischer/Staffelpreis, Mengen-/Einheitenwechsel, manueller Rabatt, fehlender Preis, Wiederöffnen nach Stammdatenänderung sowie Rechte und Betragsvergleich mit API. Keine unbeabsichtigte Änderung an Kundenstamm oder Altbeleg.

**Anker:** `order-draft.tsx`, `order-draft-fields.tsx`, `sales-position-values.ts`, native AP02/AP03-Reader, Sales-Preis-/Adressverträge und Studio-Felder.

## AP08-UX.14 — Schnelle Positionserfassung und Tastatur

**Ergebnis:** Auch 50 Positionen schnell erfassen und korrigieren, ohne Mauspflicht.

**Umsetzen**
- Direktes Suchfeld oberhalb der Tabelle; Artikel wählen → Fokus Menge → Enter/Tab zur nächsten sinnvollen Zelle/Zeile. Nach Ergänzung nächste Suche jederzeit erreichbar; Mehrfachauswahl mit bewusstem Einfügen. Native Freiposition, Duplikat und Löschen weiterhin möglich.
- Editierbare Spalten für Menge/ME, zulässigen Preis, Rabatt; Summe, Steuer und verfügbare Menge klar zugeordnet. Zusatzdetails nur auf Anforderung. Tabellenkopf, Summen und Save-Aktionen erreichbar während des Scrollens.
- Cmd/Ctrl+S: reguläres Speichern mit Validierung, niemals Freigabe. Escape schließt zuerst Picker/Drawer; Entwurf nicht versehentlich verwerfen. Fokus, Fehlermeldungen, ARIA, Scrollposition und Cursor bei Zeilenwechsel erhalten. Keine Tastenkollision mit Orbit-Shell oder Ressourcenwechsel.

**Abnahme:** 10 Artikel nacheinander ohne Maus nach Kundenauswahl, 20/50 Positionen, Suche ohne Treffer, Dezimalmenge, Set/Einheitenwechsel, Löschen, Duplizieren und Validierungsfokus. Kein doppeltes Hinzufügen, unbeabsichtigter Save/Release oder Verlust von Entwurfsdaten. Tatsächliche Klick-/Tastensequenz dokumentieren.

**Anker:** `sales-position-editor.tsx`, `sales-position-editor.module.css`, `sales-position-unit.tsx`, `order-draft-fields.tsx`, bestehende Work-Tabs und Draft-Save-Logik.

## AP08-UX.15 — Einheitlicher Angebots- und Auftragseditor

**Ergebnis:** Angebote bedienen sich wie Aufträge, ohne fachliche Unterschiede zu verlieren.

**Umsetzen**
- Die in .11–.14 bewährten Picker, kompakte Workspace-Struktur, Positionserfassung, Konditionsdarstellung, Summen und Dirty-/Speicherinteraktion im Angebot wiederverwenden. Keine zweite Implementierung eines identischen Editors und keine Vermischung der fachlichen API-/Draft-Verträge.
- Angebot aus Liste direkt in editierbarem Zustand öffnen, soweit Revision/Status/Rechte es erlauben. Festgeschriebene Version sichtbar, neue Revision nur über bestehende Fachaktion. Angebotsgültigkeit und Angebots-spezifische Aktionen bleiben erhalten.
- Native Überführung Angebot → Auftrag mit bestehendem Belegfluss und eingefrorenen Konditionen. Keine automatische neue Preisermittlung/Buchung. Studio-Standard und veröffentlichte Angebotslayouts kompatibel halten.

**Abnahme:** Angebot erstellen, speichern, erneut öffnen und bearbeiten, Revision/Annahme, Überführung in Auftrag; dieselben IDs, Preise, Texte, Mengen und Belegbezüge. Leserecht, unzulässige Revision, Dirty-Wechsel, Standard/Custom/Fallback, Desktop und Mobil. Direktverkauf und bestehende .10-Auswahl nicht regressieren.

**Anker:** `offer-record.tsx`, `offer-draft.ts`, `offer-line-editor.tsx`, `sales-record.tsx`, gemeinsame Positionskomponenten und Studio-Angebotslayouts.

## AP08-UX.16 — Praxisnahe Gesamtabnahme

**Ergebnis:** Nachweis, dass der neue Arbeitsfluss im täglichen Vertrieb schneller und vollständig nutzbar ist.

**Durchführen**
- Lokal im echten Browser mit denselben synthetischen Daten: (A) Auftrag mit Bestandsartikel und ohne Bestand, (B) 20/50 Positionen, (C) vorhandenen Auftrag direkt öffnen, zulässig bearbeiten und zur Liste zurück, (D) Angebot → Auftrag → Freigabe → Teil-/Restlieferung → Rechnung → Zahlung soweit native Module verfügbar, (E) Dienstleistung, (F) zwei Entwürfe, Dirty-Guard, Konflikt, fehlende Rechte/Module, Studio-Profil/Fallback.
- Reale API, persistierte IDs, Beträge, Bestands-/Belegbezüge und explizite Buchungsgrenzen prüfen. Kunden-/Artikelsuche und niemals künstliche Freigabe oder falscher Versandstatus.
- Vorher/Nachher Klicks, Pflicht-Tabs, Dialoge und Zeit für identische Schritte dokumentieren. Ziel: **0 Pflicht-Tabs, 0 zusätzlicher Bearbeiten-Klick und 0 vermeidbare Pflichtdialoge** für einen neuen bzw. editierbaren Entwurfsauftrag mit gepflegten Stammdaten. Standardlayout bei den Referenz-Viewports evaluieren. Regressionsbefunde im Scope beheben, neue Fachlücken als Folgeauftrag.

**Abnahme:** Alle anwendbaren Fälle bestanden, fachliche Locks und Studio korrekt, alle relevanten Gates grün. AP06/AP04-Grenzen separat belegen, nicht als abgenommen markieren. Die produktive Prüfung wird nach gesondertem Deployment durchgeführt.

**Anker:** bisherige AP08-UX.09/.10-Evidence, AP08-Abnahmekatalog, bestehende Sales-/Inventory-/Studio-Tests und Browser-Suites.

---

**Priorität:** Weniger Klicks, mehr tatsächliche Arbeitsfläche. Der Orbit-Standard muss ohne Konfiguration gut funktionieren. Pro Durchlauf genau ein vollständig abgenommenes Teil-AP.
