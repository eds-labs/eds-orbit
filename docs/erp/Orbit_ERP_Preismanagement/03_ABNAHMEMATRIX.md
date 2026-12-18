# Gemeinsame Abnahmematrix (ergänzend zu den PR-Dokumenten)

Synthetische Daten, EUR netto soweit nicht anders angegeben, Preise je Stück, Projekt P1 und fremdes P2. Erwartungswerte auf exakter Geldarithmetik, nativem Beleg-Rounding und dokumentiertem gültigen Datum. Alle Fälle mit tatsächlicher Ausführung und Nachweis verknüpfen. Bei älterem Datenvertrag vorhandene Legacy-Regressions separat belegen. Keine produktiven Daten erfinden oder überschreiben.

| Test-ID | PR zuständig | Eingabe / Aktion | Erwartung |
|---|---|---|---|
| T01 | PR01/03 | Standard 100, Händler-Festpreis 75, Partner -15 % | 100 / 75 / 85, Herkunft und Revision nachvollziehbar |
| T02 | PR01/03 | Standard 100, dynamische Liste +10 %, fester Abschlag 5 | Jeweils 110 bzw. 95; per-Artikel-Festwert ersetzt Formel; keine Währungsumrechnung |
| T03 | PR01/03 | A verweist auf B, B auf A; A auf A | Publikation/Resolver verweigert Zyklus; kein Timeout |
| T04 | PR01/03 | Kundenpreis 80, Kundenliste 90, Gruppenpreis 85, Standard 100 | 80; ohne Kundenpreis Kundenliste 90; exklusive Liste ohne Wert = kein Preis |
| T05 | PR01/03 | Kunde Händler, zusätzlich Premium; Zubehör-Rabatt 5 % auf kombinierbar 75 | 71,25; nicht kombinierbar = 75 |
| T06 | PR01/03 | Individueller Rabatt 8 %, Matrix 5 %; individuelle 0 % | genau individueller Rabatt; 0 % ausdrückliches Ergebnis statt Fallback |
| T07 | PR03 | 100 mit 10 % Kundenrabatt + 5 % Mengenrabatt, Kombi freigegeben | 85,50; ohne Freigabe nur erste passende Regel |
| T08 | PR03 | Staffel Kunde 80, >=10 Stück 65; 9,999999 und 10 | 80 bzw. 65; exakte Einheit-/Schwellenlogik |
| T09 | PR01/03 | Sommeraktion, Tage vor/bei/nach Start und Ende | nur im gültigen Zeitraum; gleichrangig konflikt; kein rückwirkender Beleg |
| T10 | PR03 | Kundenpreis kanalneutral 80, Gruppen-Webpreis 70, kundenbezogener Webpreis 78 | Kundenpreis 78 im gültigen Kanal, sonst 80; fremder Kanal verweigert |
| T11 | PR02 | A EK 38,50 MOQ 10, bevorzugt; B EK 36,80 MOQ 50; C 41 MOQ 1 | Vergleich Menge 20 zeigt A und C; Menge 50 zeigt B günstiger, A bevorzugt |
| T12 | PR02 | 1 Karton = 10 Stück; EK 380/Karton, Vergleich Stück; CHF Quelle | 38 €/Stück bei zulässiger Einheit; CHF separat, keine implizite EUR-Konvertierung |
| T13 | PR02 | EK-Preisrevision vs. tatsächlich akzeptierter Wareneingang; Retouren/Korrektur | letzter tatsächlicher EK separat, gewichtete Projektion nach dokumentierter Methode, fehlende Historie unavailable |
| T14 | PR02 | Warennetto 61,725000 und Frachtgrenze 61,725001, 7,000009 Betrag | Fracht einmal gemäß nativem Vertrag, keine Zeilenduplikation; Darstellung separat |
| T15 | PR03/04 | Preisquote ohne Steuerkontext / unterstützte Steuer | brutto nicht verfügbar bzw. nach autorisierter Steuer-/Rundungslogik |
| T16 | PR04 | EK 40, VK 100 mit Rabatt 15 % | VK 85, Rohertrag 45, Marge 52,94 %, Aufschlag 112,50 % |
| T17 | PR04 | EK 40, Zielmarge 20 % vs. Aufschlag 20 % | Vorschlag 50 vs. 48; keine sofortige Publikation |
| T18 | PR04 | EK unbekannt / 0, VK >0; VK unzulässig; gemischte Währungen | unbekannt nicht 0, Aufschlag bei 0 undefiniert, positive VK-Regel, Währungskonflikt |
| T19 | PR03/04 | Floor 70, Rabatt ergäbe 65 | blockieren/autorisiert begründeter Override gemäß nativer Policy; keine stille Anpassung |
| T20 | PR04 | Parent-VK 100, Variantenerbe, Override 80, Reset, Parent 110 | 100 → 80 → 100 → 110 bei neuen Entscheidungen; ältere Dokumente unverändert; expliziter Ausschluss = kein Preis |
| T21 | PR04 | Set A 2×12, B 1×16, Zusatz 5, VK 75 | EK 45, Rohertrag 30; fehlt B, kein vollständiger EK; BOM-Snapshot unverändert |
| T22 | PR03/05 | Gespeichertes Angebot/Auftrag 80; Publikation auf 90 | historische gespeicherte Entscheidung 80, neue gültige Vorschau 90; explizite Neubepreisung im Entwurf möglich |
| T23 | PR05 | Bulk +10 %; Preisrevision während Preview verändert | korrekte Werte in Vorschau, stale Preview verweigert, keine unbewusste Überschreibung |
| T24 | PR05 | CSV mit Preis/Einheit/Staffel/Währung, UTF-8, gültigen/ungültigen Zeilen | sichere validierte Vorschau, klare Fehler/Dedupe, Export-Roundtrip, keine CSV-Injection |
| T25 | PR05 | EK 40 → 50, Zielmarge 20 %, mehrfaches Ereignis | einzigartiger Vorschlag 62,50 vor Rundung, aktive VK unverändert bis Publikation |
| T26 | alle | Request gleich zweimal, konkurrierende Writes, unterschiedliche Payload bei gleicher ID | idempotent gleiches Ergebnis; stale/anderer Request klarer Konflikt |
| T27 | alle | P2-ID in P1, fehlende Lizenz/Modul aus, EK-Rechte fehlen | keine Daten/Side-effects über API, UI, Filter, Listen, Historie, CSV, MCP |
| T28 | PR04/06 | Artikel-Editor vs. zentrale Preisverwaltung, Quick-Edit vs. Vollansicht | gleiche native Revision, Shared-State und Dirty-Konflikt korrekt |
| T29 | PR06 | Studio-Tabelle mit Preis-/Kosten-Spalten; Profilwechsel und Archivierung | sichere Limits/Rechte, fehlende Spalten ohne Crash, Präferenzen erhalten |
| T30 | PR06 | MCP Lesen und Proposal, danach Freigabe bzw. stale | Lesen ohne Änderung; Proposal ohne Publikation; native autorisierte Entscheidung exakt an Revision gebunden |
| T31 | alle | Upgrade befüllter DB, historische Preis-/Artikel-/Bestell-/Belegdaten | keine Duplikatmigration, unveränderte Historie und Checksums, erweiterte RLS, kompatible Reader |
| T32 | PR01–06 | Browser Desktop/Phone, de/en, Light/Dark, Keyboard | lesbar, keine Überlagerung, Fokus/Errors/Navigation korrekt |
| T33 | PR03/06 | Händler-Artikel Angebot → Auftrag → Lieferung/Rechnung; Einkauf zur Quelle | Belegkette mit tatsächlich gepinnter Entscheidung; weder spätere Preis- noch Lieferantenänderung setzt historische Werte um |

## Pflicht bei Abschluss
Je Test-ID die tatsächlich geprüfte Variante und die Zuordnung zum fachlichen Katalog protokollieren (Datei/Testsuite und Ausgabe). Nicht relevante Folgepaketfälle sind noch nicht bestanden, sondern im jeweiligen späteren Paket zu prüfen. Ein nicht ausgeführter Test kann nicht als „bestanden“ markiert werden.
