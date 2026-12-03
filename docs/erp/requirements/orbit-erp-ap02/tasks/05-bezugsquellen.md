# AP02.5 - Bezugsquellen und Lieferantenartikel

**Abhängigkeiten:** AP02.3, AP02.4

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| BEZ-001 | P1 | Mehrere Lieferanten pro Artikel |
| BEZ-002 | P1 | Bevorzugter Lieferant |
| BEZ-003 | P1 | Lieferantenartikelnummer |
| BEZ-004 | P1 | Artikelbezeichnung beim Lieferanten |
| BEZ-005 | P1 | Einkaufspreis je Lieferant |
| BEZ-006 | P1 | Einkaufswährung |
| BEZ-007 | P1 | Einkaufsstaffelpreise |
| BEZ-008 | P1 | Mindestbestellmenge |
| BEZ-009 | P1 | Bestellintervall / Bestellvielfaches |
| BEZ-010 | P1 | Verpackungseinheit |
| BEZ-011 | P1 | Lieferzeit |
| BEZ-012 | P2 | Lieferantenbestand |
| BEZ-013 | P2 | Letzte Bestandsaktualisierung |
| BEZ-014 | P2 | Dropshipping möglich |
| BEZ-015 | P2 | Lieferanten-Produktlink |
| BEZ-016 | P2 | Gültigkeitszeitraum der Konditionen |
| BEZ-017 | P1 | Historie der Einkaufspreise |
| BEZ-018 | P2 | Automatischer Lieferantenpreisvergleich |
| LIE-021 | P1 | Einkaufspreisliste |
| LIE-022 | P1 | Rabattstaffeln |
| LIE-033 | P1 | Zugeordnete Artikel |
| LIE-050 | P1 | Preislisten |

## Ziel
Artikel und Lieferanten über reale, versionierte Bezugsquellen verknüpfen. Einkaufspreise und Einkaufsstaffeln bleiben im Purchasing-Owner; Verkaufspreise in AP03, Bestände in Inventory. Dieser Task hat die AP01-Artikel-/Einheitenverträge als echte Voraussetzung.

## Umsetzung
1. Bestandsanalyse Artikel/Variante/Einheit/GTIN, Partnerrolle, Lieferant. Modelliere project-scoped Supplier-Source mit stabiler ID, Supplier-ID, Article-ID (Variantenstrategie explizit, kein Verwechseln mit Stock-Position), Lieferantenartikelnummer/Bezeichnung, Bestell-/Verpackungseinheit und konvertierbare Menge. Mehrere Lieferanten pro Artikel, mehrere zulässige Quellen je Lieferant nur nach begründeter eindeutiger Business-Key-Regel. Normalisiere Suchwerte ohne führende Nullen/Punktuation unzulässig zu verlieren. Bevorzugte Quelle atomar und eindeutig für den definierten Artikel/Variant-Kontext; inaktive Quellen historisch erhalten.
2. Einkaufswährung, Einkaufspreis, Staffel (exakte Menge/Grenzen, Preiseinheit, Gültigkeit von/bis), Mindestbestellmenge, Bestellvielfaches, Lieferzeit, Produktlink (validiertes HTTP(S)), Dropshipping möglich, ggf. Lieferantenbestand als separat timestamped Fremddatum mit Source/Unit. Niemals Supplier-Stock als internen onHand buchen. Preislisten (LIE-021/050) und Rabattstaffeln (LIE-022) im selben autoritativen Einkaufsmodell, nachvollziehbare Historie; keine zweite Verkaufspreisliste.
3. Resolver für Einkaufskonditionen: definierte Mengen-/Einheit-/Datum-/Währungs-/Staffelpriorität, Gültigkeitsintervalle, Geldpräzision, eindeutiges Verhalten bei Konflikten. Vergleich nur normierter, wirklich vergleichbarer Angebote; bei unterschiedlicher Währung ohne autorisierte FX-Quelle nicht direkt ranken. Fracht/Minimum/Skonto separat bzw. als klar definierte Vergleichsbasis, Herkunft und Stand anzeigen. Bei stale/unbekannter Lieferantenmenge als solche markieren. Versionswechsel statt historische Preise zu überschreiben.
4. API: paginierte Artikelquellen, Lieferantenartikel, erlaubte Preisstaffeln/Historie, geeignete Vergleichsprojektion; Supplier/Article/Unit-Referenzen in derselben Scope, aktive Rolle/Artikel prüfen. Schreiben nur Purchasing-Berechtigte; Inventory-Artikelansicht darf bei erlaubter optionaler Integration Quellen anzeigen, ohne implizite Einkaufsrechte zu verleihen. Keine direkte Cross-Modul-Tabellenmanipulation.
5. UI: Lieferantenakte Tab Artikel/Preislisten; Artikelverwaltung Tab Lieferanten (AP01 gemeinsame Draft-/RecordWorkspace-Patterns beachten). Beide Ansichten dieselbe Quelle und derselbe autorisierte Schreibweg. Lieferant-/Artikelpicker, Vergleich, Preis-/Staffel-Editor, Historie, Default-Quelle. Konfigurierbare Spalten (Lieferantenartikelnummer, Verpackung, Preis/Währung, Staffel, Lieferzeit, letzter Datenstand); keine Einkaufspreise an nicht berechtigte Benutzer.

## Abnahmetests
- Mehrere Lieferanten/Quellen, führende Nullen, bevorzugte Quelle konkurrierend wechseln; keine doppelte Default-Quelle. Fremde Artikel-/Varianten-/Einheiten-/Lieferanten-ID verweigern.
- Staffelgrenzen, ungültige MOQ/Vielfache, Mengen-Konvertierung, konkurrierende Preisrevisionen, Zeitintervall, null vs. 0, Inaktivierung und alte Belegreferenzen. Unterschiedliche Währungen ohne FX nicht fälsch vergleichen.
- Aktualisierter/stale Fremdbestand verändert internen Bestand nicht. Fehlende Daten nicht als 0 behandeln.
- UI beide Richtungen derselbe Datensatz, Rollen-/Lizenzmatrix mit Inventory und Purchasing unabhängig; Regression AP01. Artikel-/Variant-/Einheitenvertrag fehlt: blockierten Teil dokumentieren, nicht erfinden.

## Abgrenzung
BEZ-019 (Bestellungen je Artikel) gehört AP02.6. Externe Feeds AP02.7. Kein eigener Stock-/Pricing-AP03-Dienst und keine Commerce-Publikation.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-5-bezugsquellen.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
