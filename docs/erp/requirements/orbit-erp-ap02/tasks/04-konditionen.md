# AP02.4 - Zahlungs-, Liefer- und Konditionsstammdaten

**Abhängigkeiten:** AP02.2, AP02.3

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| KUN-033 | P1 | Preisliste |
| KUN-034 | P1 | Individueller Rabatt |
| KUN-035 | P1 | Sonderpreise |
| KUN-036 | P1 | Zahlungsart |
| KUN-037 | P1 | Zahlungsziel |
| KUN-038 | P1 | Skonto |
| KUN-039 | P1 | Währung |
| KUN-046 | P1 | Standardversandart |
| KUN-047 | P1 | Lieferbedingungen |
| KUN-048 | P1 | Versandhinweise |
| LIE-014 | P1 | Zahlungsziel |
| LIE-015 | P1 | Skonto |
| LIE-016 | P1 | Zahlungsart |
| LIE-017 | P1 | Währung |
| LIE-023 | P1 | Mindestbestellwert |
| LIE-024 | P1 | Mindermengenzuschlag |
| LIE-025 | P1 | Frachtkosten |
| LIE-026 | P1 | Versandkostenfreie Bestellgrenze |
| LIE-027 | P1 | Standardlieferzeit |
| LIE-028 | P1 | Liefertage |
| LIE-029 | P1 | Lieferbedingungen |
| LIE-030 | P2 | Dropshipping aktiv |
| LIE-031 | P2 | Dropshipping-Gebühren |
| LIE-032 | P2 | Erlaubte Lieferländer |
| LIE-051 | P1 | Konditionsvereinbarungen |
| STD-006 | P1 | Zahlungsarten |
| STD-007 | P1 | Zahlungsbedingungen |
| STD-016 | P2 | Incoterms |

## Ziel
Wiederverwendbare Zahlungs- und Lieferbedingungen, Kunden-/Lieferantenvorgaben und eindeutige Konditionsverträge. AP03 bleibt die Autorität für Verkaufspreisermittlung.

## Umsetzung
1. Bestehende Finance-/Sales-/Contracts-Zahlungs-, Währungs- und Steuerdaten inventarisieren. Wähle einen eindeutigen Eigentümer pro Definition, keine doppelten Tabellen. Zahlungsarten (STD-006), Zahlungsbedingungen (STD-007) mit Bezeichnung/Code, Gültigkeit/Status, Zahlungsziel, ggf. Skontofrist(en) und Prozentsatz; klare kalendarische Semantik, Dezimalwerte und Eingabegrenzen. Verwendete Definitionen nicht destruktiv löschen; Version bzw. Snapshot für Belege. Zahlungsart ist Stammdatum, kein Provider/Payment-Trigger.
2. Kunden: Zahlungsart/-ziel/Skonto/Währung, Standardversandart (nur echter Logistics-/AP04-Vertrag), Lieferbedingungen/Versandhinweise. Lieferant: Zahlungsziel, Skonto, Zahlungsart, Währung, Mindestbestellwert, Mindermengenzuschlag, Frachtkosten, frachtfreie Grenze, Lieferzeit/Arbeitstage mit definierter Einheit, Liefertage, Lieferbedingungen, Dropshipping-Flag/Gebühr/Länder. Incoterms (STD-016) mit Version/Code/benanntem Ort, keine erfundenen Pflichtwerte. Beträge in eindeutiger Währung; null vs. 0 und Gültigkeitsregeln. Konditionsvereinbarung (LIE-051) mit Herkunft, Datum/Gültigkeit, Dokumentreferenz nur bei echtem Contracts-/File-Vertrag. Keine eigenständige Einkaufsstaffelengine hier.
3. KUN-033..035 (Preisliste, individueller Rabatt, Sonderpreise): autorisierte Referenzen und Inputvertrag mit AP03 abstimmen. Wenn AP03 noch fehlt, konkrete Schnittstellenspezifikation/zulässige Vorbereitung dokumentieren; keine Dummy-FK, keine parallele Preisauflösung, keine unkontrollierten Freitext-Preislisten. Nur bei echter Owner-Implementierung als funktional zählen.
4. Explizite Priorität bei Standardwerten und autorisierten Beleg-Overrides. Sales-Entwurf kann Kunden-Zahlung/Lieferdaten über begrenzten Contract übernehmen, Purchase-Entwurf analog in AP02.6. Speicher angewandte Belegwerte mit Referenz/Version; historische Belege nicht aus Live-Stammdaten rendern. Kein stilles Umrechnen von Währungen oder Ersetzen manueller Werte.
5. Stammdaten-UI für Definitionen und Kunden-/Lieferanten-Konditionstab; vorhandene ERP-Patterns. Gültige Defaults auswählbar, archivierte historische Referenz lesbar, Feldrechte und Audit. Bei fehlender Integration klarer Zustand statt inaktiver Attrappen.

## Abnahmetests
- Mehrere Zahlungsbedingungen, Fristen/Skonto-Grenzen, Geld/Währung, null/0, ungültige Codes/Länder, Incoterms-Version und Archivierung.
- Kunde/Lieferant mit abweichenden Konditionen derselben Firma; kein Vermischen. Referenz-/Feld-/Lizenzschutz und Cross-Tenant-Tests.
- Angebot/Bestellentwurf übernimmt korrekte erlaubte Defaults; autorisierter Override bleibt; historische Belege unverändert nach Definitionänderung. Fehlende Source-Module fail closed.
- Test AP03- und AP04-Abgrenzung: keine Scheinpreisermittlung oder erfundene Versandart; Statusmatrix benennt fehlende Verträge.

## Abhängige oder sensible Requirements

- **KUN-033** (AP03): Nur autorisierte Referenz/Integration; keine zweite Verkaufspreislogik. Ohne echten Preisvertrag als blockiert/partial dokumentieren.
- **KUN-034** (AP03): Nur autorisierte Referenz/Integration; keine zweite Verkaufspreislogik. Ohne echten Preisvertrag als blockiert/partial dokumentieren.
- **KUN-035** (AP03): Nur autorisierte Referenz/Integration; keine zweite Verkaufspreislogik. Ohne echten Preisvertrag als blockiert/partial dokumentieren.
- **KUN-046** (Logistics / AP04): Nur tatsächlich verfügbare Versandarten referenzieren; keine eigene Carrier-Stammdatenquelle.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-4-konditionen.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
