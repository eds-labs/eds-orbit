# AP08-UX — Fortsetzung 17–19: Feinschliff des Verkaufsarbeitsplatzes

**EDS Orbit ERP · Ergänzung 1.0 · 18.12.2026**

**Repository:** `eds-labs/eds-orbit`\
**Geprüfte Basis:** `main@699d98bac4268510332d270cea42b14162073fdd` (Deployment der neuen ERP-Sidebar).\
AP08-UX.01–.16 sind DONE. Die neue responsive ERP-Shell ist mit `549bca0b` implementiert und live sichtbar. Sie bleibt erhalten.

## Startauftrag für Codex

> Übernimm diese Ergänzung in das bestehende AP08-UX-Paket. Prüfe AGENTS.md, den aktuellen Repo-Stand und die bisherigen Nachweise. Beginne mit **AP08-UX.17** und bearbeite ausschließlich diesen Teil-AP vollständig: Implementierung, betroffene Studio-Definitionen, Tests, echte lokale Browserabnahme, Evidence, Status und lokaler Commit. Danach stoppen. Erst auf einen weiteren Auftrag den nächsten Teil-AP beginnen. Kein automatischer Main-Push oder Deploy.

**Fortsetzungsauftrag:** „Arbeite den nächsten offenen Teil-AP aus AP08-UX.17–.19 vollständig ab. Danach stoppen.“

## Ausgangslage und verbindliche Entscheidung

Live-Prüfung bei ca. 1350 px Breite:
- ERP-Fachnavigation mit Favoriten und ausklappbaren Bereichen ersetzt die dauerhaft sichtbare globale Orbit-Navigation. Der globale Bereichswechsel erfolgt über die Kopfzeile. Der zusätzliche Arbeitskontext lässt sich einklappen. Das schafft bei ausgeblendetem Kontext rund 39 % mehr nutzbare Breite gegenüber der früheren doppelten Sidebar.
- Die Auftragsliste hat weiterhin eine funktionsfähige Schnellansicht mit Positionen als Standard. Die Auftragsfilter stehen jedoch unterhalb der gesamten ERP-Navigation und erfordern gegebenenfalls Scrollen. **Alle auftragsbezogenen Filter gehören künftig oberhalb der Tabelle, nicht in die Sidebar.**
- Der integrierte Auftragseditor öffnet Entwürfe direkt zur Bearbeitung. Belegkopf, Studio-Werkzeuge, Konditionen und Summen beanspruchen noch zu viel Platz. Das Öffnen der Konditionen kann die Positionstabelle aus dem Viewport schieben.
- Entwürfe zeigen heute technische Referenzen `DRAFT-<UUID>`. Eine kurze verständliche Referenz soll deren sichtbare Darstellung ersetzen.

**Nicht im Scope:** neue globale Shell oder zweites Navigationssystem, Neuentwicklung des gemeinsamen Sales-Editors, neue Versand-/Lagerbuchungen, physische Versandabwicklung (AP04) oder AP06-Commerce-Import. Fachliche Daten- und Buchungsgrenzen bleiben unverändert.

## Zielbild

```text
Kopfzeile: [Orbit ▾]   ERP / Verkauf / Aufträge
┌───────────────────┬──────────────────────────────────────────────────────────┐
│ ERP-Navigation    │ Aufträge                                  + Neuer Auftrag │
│ Dashboard         │ [ Suche nach Auftrag, Kunde, Position … ]  [Ansicht ▾]  │
│ Favoriten         │ Status: [Alle] [Entwürfe] [Offen] [Abgeschlossen]        │
│ Verkauf           │ Arbeitsgruppe: [Alle] [Lieferfähig] [Fehlbestand] […]    │
│   Angebote        │ ────────────── Auftragsliste ─────────────────────────── │
│   Aufträge        │                                                          │
│   Lieferscheine   │ ────────────── Größenverstellbare Schnellansicht ─────── │
│ Einkauf / Lager … │ Positionen | Übersicht | Belegfluss | weitere …          │
└───────────────────┴──────────────────────────────────────────────────────────┘
```

Die Status- und Arbeitsgruppenfilter bleiben getrennte fachliche Dimensionen. Das Beispiel zeigt die Anordnung, nicht neue Status oder neue fachliche Filterregeln. Auf kleineren Bildschirmen sind kompakte, beschriftete Auswahlfelder zulässig. Keine horizontale Seitenüberbreite.

```text
Vollmaske: [← Aufträge]   Auftrag / ENT-2026-00015  [Entwurf]  [Speichern] [⋯]
                         Arbeitstabs bei mehreren Belegen
┌───────────────────────────────┬─────────────────────────────────┐
│ Kunde + Adressen (kompakt)     │ Zahlung, Zahlungsziel, Währung │
│ Rechnungs-/Lieferanschrift    │ Liefertermin, weitere Details ▾ │
├───────────────────────────────┴─────────────────────────────────┤
│ [ Artikelnummer / EAN / Name … ] [+ Freiposition]               │
│ Art.-Nr. | Artikel | Menge/ME | Netto | Rabatt | Steuer | Summe │
│ Positionstabelle mit möglichst viel Höhe                        │
│ …                                                               │
├─────────────────────────────────────────────────────────────────┤
│ Rabatt | Netto | Steuer | Gesamtbetrag       Speichern & schließen │
└─────────────────────────────────────────────────────────────────┘
```

Schematisches Zielbild, keine exakten Pixelvorgaben. Verfügbarkeit/Lagerinformationen und weitere Konditionen nur aus den bestehenden autoritativen Daten. Kein doppelter Save-Button nur zur optischen Nachbildung; eine gut erreichbare Aktionsgruppe genügt.

## Bearbeitungsregeln für alle drei Teil-APs

1. Einen Teil-AP je Durchlauf vollständig abarbeiten. Aktuellem Code, AGENTS.md, ERP-/UI-Skills, `docs/DESIGN_SYSTEM.md`, `docs/ORBIT_STUDIO.md`, Navigationsvertrag und Fachverträgen folgen. Keine fremden Änderungen überschreiben.
2. Bestehende Statusdatei `docs/erp/requirements/orbit-erp-ap08-ux/STATUS.json` um .17–.19 als TODO erweitern (gleiches Schema). .01–.16 und deren Evidence unverändert lassen. Ergänzung separat als `AP08-UX.17-19.md` ablegen. TODO → IN_PROGRESS → DONE oder BLOCKED; nur nach Vorgänger-DONE fortfahren.
3. Bestehende Rechte, Modul-/Lizenzgrenzen, fachliche Locks, Versionierung, Dirty-Guard, Idempotenz, Studio-IDs und gespeicherte Layouts/Filterprofile erhalten. Keine ungefragte Rücksetzung. Standard ohne Studio-Designer-Lizenz nutzbar; bei betroffenen Ansichten Registry/Coverage nachführen.
4. Betroffene Unit-/Integrations-/Browser-Regressionen, Lint, Typecheck, relevante Builds und Repo-Gates ausführen. Echte lokale App, synthetische Daten, Vorher-/Nachher-Screenshots bei 1366 × 768, 1440 × 900 und 1920 × 1080; responsive Prüfung bei 390 px, betroffene Hell-/Dunkel- und native/Studio-Pfade. Screenshots ansehen. Keine Produktionsdaten verändern.
5. Je Task `evidence/AP08-UX.XX.md` mit Start-HEAD, Implementierungscommit, Tests/Ergebnissen, visueller Abnahme, Studio-Coverage, Grenzen und nächster ID. DONE erst nach vollständiger lokaler Abnahme. Lokaler Commit, danach stoppen. Deployment sowie produktive Abnahme nur gesondert.

## Übersicht

| Teil-AP | Aufgabe | Voraussetzung |
| --- | --- | --- |
| AP08-UX.17 | Tabellenfilter und Arbeitskontext | .16 + neue ERP-Shell |
| AP08-UX.18 | Kompakter Belegkopf und Positionsarbeitsplatz | .17 |
| AP08-UX.19 | Anwenderfreundliche Entwurfsreferenzen | .18 |

---

## AP08-UX.17 — Tabellenfilter und Arbeitskontext

**Ergebnis:** Reine ERP-Navigation in der Sidebar, direkt erreichbare Auftragsfilter über der Tabelle.

**Umsetzen**
- Bestehende Suche, Status- und Arbeitsgruppenfilter in einer kompakten, beschrifteten Toolbar oberhalb der Auftragsliste zusammenführen. Häufige Filter als Buttons/Chips mit Counts, übrige in kompakter Auswahl. Beide Dimensionen kombinierbar wie bisher, aktive Auswahl und Reset eindeutig. Keine Filterduplikate in Sidebar/Kontext, unabhängig von Favoritenstatus.
- Vorhandene `OrderFacet`, `StudioNativeFilters`, serverseitige Filter-/Count-Semantik und URL-/Listenzustand wiederverwenden. Unbekannte/nicht berechtigte Counts nicht als 0 darstellen. Such-, Filter-, Sortier- und Paginationlogik nicht neu schreiben.
- Neue ERP-Shell, Bereichswechsel, Favoriten, Kategorien und Quick-Pane erhalten. Bei integrierten einseitigen Auftrags-/Angebotseditoren Arbeitskontext standardmäßig geschlossen; optional einblendbar über vorhandenen Mechanismus. Bei komplexen Detailbäumen (Artikel, Kategorie, Partner) bestehendes Verhalten erhalten; veröffentlichte Layouts mit notwendiger Navigation berücksichtigen.

**Abnahme:** Liste mit >100 synthetischen Aufträgen, Status + Arbeitsgruppe + Suche, Counts/Reset, Studio-Saved-View und Rechtevariante; Favorit und Nicht-Favorit zeigen Filter an gleicher Stelle. Quick-Ansicht und Rückkehr mit Selektion/Scroll/Sortierung unverändert. Editor startet kompakt; Wechsel bleibt möglich, kein doppeltes Navigationspanel. Filter auch mobil ohne Sidebar-Scroll erreichbar.

**Repo-Anker:** `apps/web/src/modules/sales/order-workspace.tsx` / CSS (bisherige `navigation`-Facets im `RecordWorkspace`), `apps/web/src/platform/erp/workspace.tsx` (`ErpRouteWorkspace`, Filter-Host und Kontextdefault), `apps/api/src/modules/sales/order-list.ts`, registrierte Studio-Auftragsliste. Vorhandene ERP-Navigations-, Favoriten- und Auftragslisten-Tests, keine pauschale Änderung anderer Listenfilter.

## AP08-UX.18 — Kompakter Belegkopf und Positionsarbeitsplatz

**Ergebnis:** Deutlich mehr vertikaler Platz für Positionen, wichtige Konditionen auf einen Blick.

**Umsetzen**
- Bestehenden integrierten Auftrags-/Angebotseditor verdichten: eine eindeutige Belegüberschrift mit Status/Kunde, kompakte Arbeitstabs bei Bedarf, eine primäre Speicheraktion und „Speichern & schließen“. Abbrechen erreichbar; Verwerfen, Layout bearbeiten/Profil und seltene Aktionen in klar gruppiertem Sekundärmenü. Freigabe/Buchung getrennt, sichtbar wenn fachlich relevant; Berechtigungen und Pflichtaktionen unverändert.
- Kunde, Rechnungs-/Lieferadresse, Zahlungsart, Zahlungsziel, Währung und Liefertermin kompakt zusammenfassen. Häufige Werte direkt sichtbar/editierbar; erweiterte Konditionen in ergänzendem Popover/Drawer oder kompakter Detailfläche, ohne das Positionsgrid vollständig aus dem Viewport zu drücken.
- Positionsgrid visuell priorisieren: kompakte Such-/Hinzufügezeile, lesbare Spalten, bestehende Artikel-/Mengen-/Preisfunktionen, Verfügbarkeit aus vorhandenem Reader. Steuerstatus erkennbar. Eine zentrale Netto-/Steuer-/Bruttosumme mit Rabatt, stets erreichbar; keine redundante zweite Summenanzeige im Standard. Vorhandene Scroll-/Fokus-Semantik erhalten.
- Native Studio-Komponenten weiterverwenden; veröffentlichte Layouts respektieren, Standard ohne Konfiguration verbessern.

**Abnahme:** Bei 1366 × 768/1440 × 900 sind Kunde, Zahlungsart/-ziel, erste Positionszeilen, Summe und Speicheraktion im Standard gleichzeitig sichtbar, ohne Pflichtscrollen oder Pflicht-Tabwechsel; Details öffnen/verlassen ohne Positionsverlust. Gegenüber dem unmittelbar vorherigen .17-Stand visuell mehr Platz für Zeilen messen (Ziel +2 sichtbare Zeilen bei ausreichend Positionen und identischem Viewport, ohne gedrängte unlesbare Controls). 20/50 Positionen, Angebot/Auftrag, native Freigabe, Quick, Dirty-/Versionskonflikt, Tastatur und Studio-Standard/Custom/Fallback regressionsfrei prüfen.

**Repo-Anker:** `apps/web/src/modules/sales/{sales-record,order-draft,offer-record,sales-position-editor,sales-position-totals,order-draft-commercial}.tsx` sowie zugehörige CSS, `work-tabs.tsx`, `packages/studio/src/sales-order-record.ts` und vorhandene Angebotsregistry. Keine neue Geschäftslogik, keine Versandattrappe.

## AP08-UX.19 — Anwenderfreundliche Entwurfsreferenzen

**Ergebnis:** Entwürfe sind für Anwender eindeutig und leicht lesbar, ohne technische UUID als Belegtitel.

**Umsetzen**
- Kurze persistente fachlich neutrale Entwurfsanzeigereferenz, z. B. `ENT-2026-00015` (Formatvorschlag), bei erstem erfolgreichen Speichern vergeben. Bestehende Nummern-/Referenzinfrastruktur prüfen und nutzen, falls passend; eigener Entwurfsbereich, kein Verbrauch der offiziellen Auftrags-/Rechnungsnummern. Vor Speichern „Neuer Auftragsentwurf“.
- Stabile projektbezogen eindeutige Referenz, kein rein abgeschnittener UUID-String. Vergabe transaktional, nebenläufigkeits- und Retry-sicher. Bestehende persistierte Entwürfe kompatibel mit eindeutiger Referenz versorgen; technische ID und heutiges `externalKey` (`DRAFT-<UUID>`) nicht umschreiben. Kein Verlust bestehender Links, Versionen oder Snapshots. Falls Migration nötig: additive RLS-/Scope-konforme Änderung mit Upgrade-/Rollback-Nachweis.
- Dieselbe Referenz in Liste, Vollakte, Quick-Ansicht, Work-Tabs und Auftrags-Suche anzeigen/nutzbar machen; technische ID weiterhin gezielt in Details/Kopieraktion verfügbar. Alte Suchreferenzen/Deep-Links erhalten. Bei Freigabe echte Auftragsnummer anzeigen, Historie und Zuordnung erhalten. Direktverkauf berücksichtigen, falls derselbe Draft-Vertrag betroffen; vorhandene Angebotsnummern nicht ändern.

**Abnahme:** Neuer und alter Entwurf, Reload, Suche nach kurzer und bisheriger Referenz, parallele Anlage, Retry, zwei Projekte, Rechte und Freigabe zu regulärem Auftrag. Keine doppelten Referenzen, kein zusätzlicher Verbrauch offizieller Belegnummern, keine Änderung an gebuchten Belegen. Gleiches Verhalten in Standard/Studio; Upgrade mit vorhandenen Daten und visuelle Titel in der Liste/in Work-Tabs prüfen.

**Repo-Anker:** `apps/api/src/modules/sales/order-drafts.ts` (`reference: row.externalKey`, heutige Draft-Erzeugung), `order-list.ts`, `record.ts`, `release-order.ts`, `packages/schemas/src/sales-order-draft.ts`, `sales-order-list.ts`, Frontend-Auftrags- und Work-Tab-Referenzen sowie vorhandene Nummernkreislogik. Einen langlebigen Anzeigenamen wählen, keine zweite Auftragsidentität.

---

**Priorität:** Die neue Sidebar bleibt. Filter gehören zur Liste, der Editor zur Arbeit. Nur Feinschliff am funktionierenden AP08-UX-Stand; jede Teilaufgabe vollständig prüfen, bevor die nächste beginnt.
