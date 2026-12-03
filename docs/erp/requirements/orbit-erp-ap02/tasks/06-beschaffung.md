# AP02.6 - Beschaffungsprozesse

**Abhängigkeiten:** AP02.4, AP02.5

Lies und beachte `ARCHITEKTUR-UND-GATES.md` und `START-TASK.md`. Führe alle gemeinsamen Gates aus. Prüfe abhängige Teile einzeln; bei isoliertem Blocker unabhängige Arbeit fortsetzen.

## Primäre Requirements

| ID | Priorität | Anforderung |
|---|---|---|
| BEZ-019 | P1 | Lieferantenbestellungen zum Artikel |
| LIE-043 | P1 | Offene Bestellungen |
| LIE-044 | P1 | Abgeschlossene Bestellungen |
| LIE-045 | P1 | Lieferungen |
| LIE-046 | P1 | Ausstehende Mengen |
| LIE-047 | P1 | Lieferantenretouren |
| LIE-048 | P1 | Ersatzlieferungen |

## Ziel
Grundlegender Einkauf vom Bestellentwurf bis zu kontrolliertem Wareneingang, Teillieferung, Storno, Lieferantenretoure und Ersatzlieferung. Dieser Task erfordert eine gültige Purchasing-Entscheidung und die echten Posting-Verträge; keine direkte Inventory- oder Finance-Buchung außerhalb ihrer Owner.

## Umsetzung
1. Purchasing-Modul-Grenze aus AP02.3 verifizieren. Definiere Bestellkopf/-position mit stabilen IDs, supplierId, Artikel/Variante/Einheit oder erlaubter Serviceposition, Lieferadresse, Bestellnummer, Menge, Währung, Preis/Konditions- und Beschreibungssnapshot, gewünschtem/zugesagtem Liefertermin, Versions-/Statusmodell. AP01 ART-029 Einkaufsbeschreibung über echten lokalisierten Artikelvertrag im Draft vorbefüllen; Snapshot bei Bestellung. Keine Änderung der ART-ID-Zuordnung.
2. Explizite Zustandsmaschine, z. B. Entwurf, freigegeben/bestellt, teilweise erhalten, abgeschlossen, storniert; genaue Zustände nach Repo. Übergänge, Rollen/Freigaben, unveränderliche verbindliche Revisionen, Restmengen und Stornoregeln. Keine externe Bestellung versenden. Offene/geschlossene Bestellungen, Ausstände und Lieferungen aus echten Positionen ableiten, keine manuell doppelt gepflegten Summen.
3. Wareneingang mit eigener stabiler Receipt-/Positions-ID, Bestellbezug, Mengen/Einheiten, autorisiertem Lagerbezug. Teilmengen und ggf. Überlieferung nach expliziter Policy (Default ablehnen); parallele Receipts atomar prüfen. Inventory-Vertrag idempotent mit dauerhaftem Origin-/Request-Key, Mengen- und Scope-Prüfung, kein Direktzugriff auf Stock-Tabellen. Cross-Modul-Transaktion oder durable Intent/Recovery nach Repo-Pattern; Fehler/Storno keine Doppelbuchung. Bei deaktiviertem Inventory keine lagerwirksame Aktion und kein behaupteter Eingang. Nicht-lagergeführte Bestellungen nur nach realem autorisiertem Datenvertrag.
4. Lieferantenretouren und Ersatzlieferungen: referenzieren ursprüngliche Eingangsposition, Restmengen, Rückbuchung/Korrektur via Inventory. Dokumentiere finanzielle Auswirkungen, aber keine automatische Buchung/Gutschrift ohne Finance-Freigabe/Vertrag. Falls Finance optional aktiv, begrenzter idempotenter Handoff genehmigter payable inputs, keine unfreigegebene Ledgerbuchung. Fehlende Quellen explizit pending/unavailable, Historie bleibt.
5. UI: Bestellliste mit Lieferant-/Status-/Datum-/Artikel-/Ausstandfilter, persönlichen Spalten, Quickpane und vollständigem Bestelleditor. Positionen, Belegdaten, Lieferungen, Retoure/Ersatz, Ereignis-/Auditverlauf. Lieferanten- und Artikelakte verlinken echte Bestellungen (BEZ-019), Restmengen und Lieferstatus; Rechte auf jeder Projektion prüfen. Keine scheinbaren abgeschlossenen Belege ohne Buchung.

## Abnahmetests
- Bestellung aus autorisierter Lieferantenquelle inkl. Preis-/Einheit-/Text-/Adresssnapshot; Preisänderung berührt verbindliche Revision nicht. Freigabe/Rollenwechsel und unzulässige Statusübergänge.
- Zwei Teilwareneingänge, Restmenge korrekt, Wiederholung identischer Receipt ohne Doppelbewegung, unterschiedliche Payload mit gleichem Key abgelehnt. Parallelversuch über Restmenge, Fehler/Rollback/Recovery, Storno und Retouren-/Ersatzmengen.
- Inventory nicht verfügbar, Finance aus, CRM aus, Purchasing aus, Fremdprojekt. Keine falsche Stock-/Finance-Buchung. Nur autorisierte Quellreferenzen und historische Anzeige.
- Offene/geschlossene Bestellungen je Lieferant und Artikel, Pagination/Filter, UI-Detail. Synthetische Migration/Integration; keine realen Bestellungen oder produktiven Buchungen.

## Abgrenzung
Keine Disposition/MRP, WMS-Picking, Lieferantenzahlung, EDI-Live-Order oder komplexe Lagerbewertung. AP04/AP07 und Finance bleiben zuständig. Fehlt Modul-/Posting-Freigabe, echten Blocker festhalten und unabhängige Aufgaben fortsetzen.

## Nachweise / Abschluss

Dokumentiere dieses Paket in `docs/erp/requirements/ap02-6-beschaffung.md` (bei AP02.9 zusätzlich die oben genannte Review-Datei). Aktualisiere die zugehörigen vierlagigen Status-Einträge und `ap02-progress.md`, führe gemeinsame Gates aus und committe den geprüften Diff lokal. Nicht umgesetzte oder nicht verifizierte Layer mit konkretem Blocker/Follow-up versehen.
