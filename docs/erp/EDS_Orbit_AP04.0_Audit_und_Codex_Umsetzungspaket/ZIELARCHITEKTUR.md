# Zielarchitektur – AP04 Standardlager (Entwurf)
Stand 18.12.2026 · Baseline 3f4c5766a345a72d4f4e4920346fcf3c8c270694

## Architekturentscheidungen
- Inventory besitzt Menge, Bestandsposition, Bewegungen, Lagerstruktur, Charge/Serie/MHD, Reservierungs-/Verfügbarkeitsprojektion und operative Inventur. Bestehende FinanceStockItem/FinanceStockMovement trotz historischen Namens weiterverwenden. Keine zweite physische Bestandsquelle. Logistics besitzt Versandklassen/-methoden, Verpackungsdefinition, Parcel, Carrier und Tracking. Sales besitzt Bedarf, Liefer-/Rechnungsbelege; Purchasing besitzt Bestellung, Lieferanteneingang/-retoure. Finance besitzt Finanzbuchung; AP03 besitzt Preis-/Konditionsresolver. AP06 Commerce besitzt Kanalverträge, Connect technische Kanalpuffer/Mapping. WMS erhält später eigene modulare Lizenz, ruft dieselben Owner-Commands auf.
- Alle neuen Namen unten sind Vorschläge, keine bestehenden Tabellen/Endpunkte. Codex muss tatsächliche Konventionen und bereits gemergte Erweiterungen prüfen.
- Workspace + Project in allen Tabellen, zusammengesetzte FKs/Unique-Indizes und RLS FORCE entsprechend bestehenden Policies. Server scope aus authentifizierter Identität und Membership, nie aus ungeprüfter Payload. Nur zulässige Org/Projekt-IDs. Eigenständige Inventory-/Logistics-Lizenz, Module prüfen eigene Rollen und Entitlements auch in Cross-Module-Aufrufen; READ/WRITE, Buchungs-/Korrekturrechte, sensible Kosten und Secrets getrennt. Nur echte Funktionsbeiträge in Registry/Navigation. Modul deaktiviert: keine neuen Aktionen, historische Lesbarkeit nach eigenen Modulrechten und vorhandenen Regeln.
- Additive Migrationen: expand, read/write compatibility, deterministic backfill, validate, erst nach Review Constraints verschärfen. Ledger und Beleg-Snapshots unveränderlich, Korrekturen als Gegenbewegungen; kein Datenverlust und keine Umbenennung bestehender Positions-UUIDs. Reserve/Delivery/Purchase/Shipment Originalreferenzen behalten. Fehlende Zuordnung als Klärfall.
- Keine direkten externen Carrier-/Connect-Calls in Projekttransaktion. Intention + Outbox persistieren, I/O nach Commit, dann Ergebnis-/Reconciliation-Transaktion; stabile idempotencyKey + canonical payload hash + native Referenz. Exakt gleiche Wiederholung liefert original receipt, geänderter Payload Konflikt. Fremdbezüge ablehnen. Timeouts sind unbekannt, nicht fehlgeschlagen: Status/lookup statt blindem Retry.

## Logical entities / Datenmodell
| Entität (Vorschlag) | Owner und Inhalt |
|---|---|
| Warehouse | Inventory: scope, ID, number/name, address ref/snapshot, type, status, optional site, defaultLocation; WMS capability nicht aktiv |
| StockLocation | Inventory: warehouse, parent optional, code/barcode, zone, flags, capacity metadata, preferred rank |
| FinanceStockItem | Bestand beibehalten, stable position ID, article/base unit, Location-FK zusätzlich zur alten location, onHand, inspectionOnHand, reserved, version |
| FinanceStockMovement | append-only signed delta, inspection/reserved delta, reason, native source ref, request hash, timestamp; Erweiterungsbezüge Hold/Lot/Transfer/Count |
| StockHold / Reservation | ggf. additive Detail-Entitäten; generische Sperre innerhalb onHand, Besitzer/Quantity/expiry; native Sales-Zielreservierung behalten; keine Doppelzählung |
| StockTrace | Lot/serial/expiry, positionsbezogene Mengen/Status, immutable source/allocations, Summe = Position |
| Transfer / TransferLine | scope, source/dest, lot/serial, transit status/qty, movement refs |
| StockPolicy | article+warehouse, min/reorder/max/safety/multiples; effective policy version |
| InventoryCount / CountLine | cutoff, expected/version, observed, approvals, movement refs; immutable closure |
| Valuation read model | Kosten-Snapshot mit Währung/Quelle/Methode; kein zweites Hauptbuch |
| ArticleLogistics profile | AP01 Artikel/Unit/identifier/variant; Maße, Gewicht, shippingClass, preferredPackaging, separate flag; AP01.7b Compliance wiederverwenden |
| Packaging | Logistics: number/type, dimensions/tare/max load, unit/article link, eligible methods; Verbrauch Owner Inventory |
| Carrier / CarrierAccount / SenderProfile / ShippingMethod | konfigurierbare Master, Files/Connections referenzieren, keine Secrets in DTOs; status/capability/env |
| ShippingRule / Decision | Version, Gültigkeit, priority, typed predicate, Price/Eligibility, trace/snapshot |
| FinanceShipment | vorhandene Shipment-ID/Delivery-FK, Parcels/Lines, booking references, costs, tracking, PDF, ReturnCase; additive manual/adapter Semantik |

## Bestandsinvarianten und Buchungsgrenze
Ist-Semantik: onHand = verkaufbar vor Reservierung; inspectionOnHand = physisch vorhanden aber außerhalb onHand. Physisch pro Position = onHand + inspectionOnHand. Vorschlag generische Sperren als Teilmenge onHand (oder native separate Bucket nach Review; nie beides). 0 ≤ reserved + genericBlocked ≤ onHand. Free = max(0, onHand - reserved - genericBlocked), nur für freigegebene Location und zulässige Lot-/Serial-Allokation. Nicht verkaufbare Location darf physischen Bestand anzeigen, aber Free = 0. Doppelte Sperrung (Sperrstatus, Lot, Location) per eligibility, nicht mehrmals numerisch subtrahieren. SafetyBuffer betrifft Veröffentlichung/Disposition entsprechend dokumentierter Policy, nicht zusätzlich physisch gebucht. Zulauf ist kein physischer Bestand; Transit gehört zum Projekt, nicht zum belegbaren Ziel- oder Quelllager. Physische Projektsumme = Summe Positionen + Transit. Separat freie / erwartete / reservierte / blockierte Mengen. Service und Nicht-Stock gemäß AP01 Lifecycle; Handelssets virtuelle Komponentenverfügbarkeit, niemals fiktive Setposition.
 
Sales reserve → Inventory Delta; Pickliste/Pickbestätigung reine Operation; Sales deliver → Inventory Verbrauch und dokumentierter Delivery; Logistics Shipment → kein zweiter physischer Abgang. Retoure: AP08.27 physischer Eingang in Prüfung, erst Disposition freigeben, entsorgen oder weiter halten. Purchasing: AP02.6 Eingang bis offen, Storno nur offen, Rückgabe mit Originalposition. Alle Bewegungen und Projektionen atomar mit bestehenden Locks. Konkurrierende Release/Expiry/Delivery/Count/Transfer stehen unter derselben Scope- und Revisionskontrolle. Kein Überverkauf durch negative Menge; Backorder als offene obligation.

## Schnittstellenentwurf (intern; an tatsächliche Contracts anpassen)
| Command/Query | Owner | Eingabe / Ausgabe / Schutz |
|---|---|---|
| listAvailability | Inventory | scope serverseitig, article/location/pool, asOf/revision; qty/baseUnit, eligibility, reason; keine Kosten |
| reserve / release | Inventory/Sales | native order/line/target, request key, expected rev, qty, policy; receipt, remaining; nur Owner |
| bookMovement | Inventory | position/lot/serial, signed qty, native reason/source, expected rev; receipt + balances |
| transferDispatch/Receive / approveCount | Inventory | exact source/dest/count/qty, scoped approval + retry; Movement IDs |
| getOpenInbound | Purchasing | order/line, remaining base qty, destination ref, due date or unknown, status |
| evaluateShipping | Logistics | destination country/postal, known mass/dims, actual line snapshot, authorized group/context; candidates, priceBasis/currency/ruleRevision, reasons |
| prepare/book/manualDispatch | Logistics + Sales read | deliveryRef, exact portions, method/account, parcel, expected version; state/receipt/tracking; no Stock debit |
| AP06 availability/eligibility | lokaler Owner-Read | stable article+warehouse IDs, base unit, available/blocked/backorder policy, asOf/revision; versioned, no external ID registry |

MCP: vorhandenes MCP-Tool- und Approval-Pattern ermitteln. Lesende Tools paginiert, scope-/lizenzgeprüft, keine PII/Secrets oder EK ohne Rechte. Schreibtools als native Vorschläge mit exakter Vorschau und expliziter Freigabe, Ablauf/Revision, keine freie SQL-, beliebige Tenant- oder Carrier-Ausführung. Names nicht vor Registry-Recheck festschreiben.

## AP06-Grenze
Bestehender AP06-Entwurf (18.12.) sieht Connect als unabhängigen ERP-neutralen Dienst vor, mit eigenem Worker/DB/Queue, stabile Kanal-ID und capability registry. Orbit ist verbindliche Bestands-/Reservierungsquelle; Connect verwaltet technische Puffer/Mapping und vorläufiges Overlay, Orbit später fachliche Kontingente. Kein zweiter unabhängiger Puffer und keine doppelte Overlay-Subtraktion beim Handoff. AP04 liefert ausschließlich lokalen Basiswert und Versions-/Reason-Metadaten. AP06 übernimmt externe API, Kanalregistrierung, Outage-/Stale-Policy, disjunkte Offline-Budgets, bestätigte Ownership-Handoff-, Outbox-/Ack-Semantik und Versandmappings. AP08.38/.39 nicht vorziehen. Neue Verträge als Vorschlag, keine externe API in AP04.

## WMS- und Geräte-Zielbild (keine Implementierung)
Standardlager bleibt ohne WMS nutzbar. Später WMS Task/Allocation/WorkQueue, Zonenrouting, Wellen, scanner- und station-specific attestation als separate orchestrierende Rolle, dieselbe Bestandswahrheit. Packtisch-App: unabhängige Oberfläche, kurzlebige Stations-/Useridentität, nur eigene Station und freigegebene Tasks, serverseitige Packattest-API, Offline-Konflikte explizit. Mobile Lager-App separat. Print Agent lokal zur installationabhängigen Erreichbarkeit von USB/LAN-Etikettendruckern, ausgehender authenticated channel, registrierte Geräte/Capabilities, job queue/ack/retry, keine direkten öffentlichen Ports, keine externen Secrets an Browser, PDF-/ZPL-Formate später. Phase 1 ausschließlich vorhandene PDF-Download-Funktion/manueller Druck.
