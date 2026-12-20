# EDS Orbit ERP · AP04.0
**18.12.2026** · Audit- und Codex-Planungspaket · main 3f4c5766a345a72d4f4e4920346fcf3c8c270694.

120 Kataloganforderungen (BST 26, LOG 16, VSD 10, VSA 16, VSR 13, VER 11, LAG 27, STD 1) aus dem gepinnten Repository. 111 dem Standardlager zugeordnet (inkl. markierter Teil-/Freigabeblocker), 3 AP06-Vertragsgrenzen, 6 WMS/Pack/Mobile zurückgestellt. Vollständigkeit der Katalogzuordnung ≠ vollständige Abnahme des Repositories. Statischer Profilabgleich über verifizierte Einzeldateien und historische AP00/AP01/AP02/AP08-Evidenz; keine Testausführung, kein vollständiger Checkout. Keine Repository-Änderungen.

## Wichtigste Ergebnisse
- Bestand, signed Ledger, scoped Locks, Sales-Reservierungen/Delivery, native AP02.6-Wareneingänge sowie AP08.27-Prüf-/Retourenbestand sind echte wiederverwendbare Grundlagen. Kein neues paralleles WMS.
- AP01.1 Einheiten/GTIN und AP01.7b Gefahrgut/Länderrestriktionen sind gegenüber alten AP00-Missing-Status weiter; separate physische Verpackungs-/Methodenregeln bleiben erforderlich.
- Lageridentität und strukturierte Plätze, allgemeine Sperren, Disposition, Transfer, Charge/Serie/MHD, Inventur sowie eigener Versandstamm/Regeln im geprüften Scope überwiegend offen.
- FinanceShipment ist bereits vorhanden, mit Tracking, Label/Reconcile und tatsächlichen Kosten; Carrier-Adapter ist Fixture-only. Einfacher Versand manuell/extern gebucht plus sichere Adaptergrenze; reale Carrier-Anbindung erst nach Provider-/Freigabeentscheidung.
- Standardlager ohne WMS, Packtisch-App, Mobile Lager-App, Print Agent. AP03 laufend; AP06 geplant. Keine konkurrierenden Änderungen. Bewertungskosten/Tax-/Preisvertrag nicht erfinden.

## Dateien
- STARTAUFTRAG.md – Codex Einstieg, Recheck und Reihenfolge
- soll-ist-matrix.csv (UTF-8 BOM, semikolon), .json (vollständige Einzeldaten), .md – 120 Zeilen inkl. alter Status, aktuelle Einschätzung, Lücken, Belege und Owner
- EVIDENZREGISTER.md – Fundstellen und ausdrücklich nicht verifizierte Bereiche
- ZIELARCHITEKTUR.md – Ownership, Schemaentwurf, Invarianten, Schnittstellen, WMS-Grenze
- ABNAHME.md – Querschnittstests und Abschlussgates
- status.json – alle IDs und Task-DAG, initiale Status
- arbeitspakete/ – 15 eigenständige Aufträge, davon F nur Zukunfts-ADR
- validieren.py – strukturelle Paketvalidierung (kein Orbit-Test)

**Start:** ZIP entpacken, STARTAUFTRAG.md an Codex übergeben. Erster Implementierungs-PR AP04.01. Vor Umsetzung Main-Recheck, laufende PRs respektieren. Bei nicht verifizierbaren Annahmen BLOCKED melden und keine Erfüllung fingieren.

## Implementation record

- [AP04.01 · Warehouses and stable stock positions](AP04.01_IMPLEMENTATION.md)
- [AP04.02 · Stock, holds, reservations and movement history](AP04.02_IMPLEMENTATION.md)
- [AP04.06 · Lots, serial numbers, expiry and FIFO/FEFO](AP04.06_IMPLEMENTATION.md)
- [AP04.04 · Manual stock movements and pick lists](AP04.04_IMPLEMENTATION.md)
- [AP04.05 · Stock transfers and corrections](AP04.05_IMPLEMENTATION.md)
- [AP04.03 · Replenishment and stock coverage](AP04.03_IMPLEMENTATION.md)
- [AP04.07 · Stock counts and valuation readiness](AP04.07_IMPLEMENTATION.md)
- [AP04.08a · Article logistics and shipping classes](AP04.08a_IMPLEMENTATION.md)
- [AP04.08b · Packaging master and material](AP04.08b_IMPLEMENTATION.md)
- [AP04.08c · Shipping providers, accounts and methods](AP04.08c_IMPLEMENTATION.md)
- [AP04.09 · Shipping rules and tariff decision](AP04.09_IMPLEMENTATION.md)
- [AP04.10 · Shipments, tracking and return labels](AP04.10_IMPLEMENTATION.md)
- [AP04.11 · Orbit Studio, ERP navigation and end-to-end acceptance](AP04.11_IMPLEMENTATION.md)
- [AP04.12 · Local Commerce boundary and MCP contracts](AP04.12_IMPLEMENTATION.md)
- [AP04.F · Warehouse execution and device boundary review](AP04.F_IMPLEMENTATION.md)
