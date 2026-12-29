# Evidenzregister

Baseline: [Main-Commit](https://github.com/eds-labs/eds-orbit/commit/3f4c5766a345a72d4f4e4920346fcf3c8c270694). Alle genannten GitHub-Dateien wurden am fixierten Ref gelesen, sofern nicht als historische/indirekte Evidenz markiert. Matrix bezieht sich auf den geprüften Ausschnitt; keine vollständige Checkout-/CI-/DB-Abnahme, kein lebender Produktionsnachweis.

## Katalog und historische Quelle
- docs/erp/requirements/requirements.json (621 Gesamteinträge, AP04 genau 120)
- docs/erp/requirements/implementation-status.json (historische Status pro ID unverändert übernommen)
- docs/erp/requirements/audit/ap00/stock-logistics.md (AP00 b8697c3d; historische Findings/Remaining)
- docs/erp/requirements/audit/ap00/shared-platform.md (STD-012)

## Aktuelle Quellprofile
API-Kurzpfade relativ zu apps/api/src/modules, UI relativ zu apps/web/src/modules, Tests relativ zu apps/api/tests bzw. apps/web/tests. Testdatei gelesen ≠ ausgeführt; Profiltest kann nur einen Teil der Anforderung prüfen.

### stock-basic
- DB: packages/db/prisma/schema.prisma, Modelle FinanceStockItem / FinanceStockMovement
- API: inventory/service.ts:60,196,265,542; inventory/articles.ts:93,176,281; inventory/article-list.ts
- UI: inventory/article-details.tsx:520,1251,1818; inventory/inventory.tsx:151
- Testquellen: inventory-articles.integration.test.ts:237,402,585; sales-operations.integration.test.ts:1275; inventory-articles.spec.ts:167

### stock-policy
- DB: packages/db/prisma/schema.prisma, Modelle FinanceStockItem / FinanceStockMovement / FinanceDelivery
- API: inventory/service.ts:60,196,265,542; sales/service.ts:1673,1809; inventory/article-list.ts
- UI: inventory/article-details.tsx:520,1251; sales/sales.tsx
- Testquellen: inventory-articles.integration.test.ts:237,585; sales-operations.integration.test.ts:1275

### stock-wms
- DB: packages/db/prisma/schema.prisma, Modelle FinanceStockItem / FinanceStockMovement
- API: inventory/articles.ts:176,281; inventory/service.ts:196,542; logistics/service.ts:114
- UI: inventory/article-details.tsx:520,1251; logistics/shipping.tsx:72
- Testquellen: inventory-articles.integration.test.ts:402,585; inventory-articles.spec.ts:167,278

### article-logistics
- DB: packages/db/prisma/schema.prisma, Modelle InventoryArticle / InventoryArticleUnit / InventoryArticleIdentifier / FinanceShipment
- API: inventory/articles.ts:420,424; logistics/service.ts:114; packages/schemas/src/customer-shipping.ts
- UI: inventory/article-details.tsx:1251; logistics/shipping.tsx:72
- Testquellen: inventory-articles.integration.test.ts:765,937; customer-shipping.integration.test.ts:132,977

### carrier-master
- DB: packages/db/prisma/schema.prisma, Modelle FinanceShipment
- API: logistics/carrier.ts; logistics/service.ts:114,280,643; logistics/routes.ts
- UI: logistics/shipping.tsx:72,87
- Testquellen: customer-shipping.integration.test.ts:132,224,863; customer-shipping.spec.ts:8

### shipping-parcel
- DB: packages/db/prisma/schema.prisma, Modelle FinanceShipment / FinanceReturnCase / FinanceDelivery
- API: logistics/service.ts:114,245,280,407,460,643; logistics/routes.ts; packages/schemas/src/customer-shipping.ts
- UI: logistics/shipping.tsx:72,87
- Testquellen: customer-shipping.integration.test.ts:132,224,977,1335; customer-shipping.spec.ts:8

### shipping-rules
- DB: packages/db/prisma/schema.prisma, Modelle FinanceShipment / FinanceDelivery / InventoryArticle
- API: logistics/service.ts:114,280; packages/schemas/src/customer-shipping.ts; sales/service.ts:1809
- UI: logistics/shipping.tsx:72,87
- Testquellen: customer-shipping.integration.test.ts:132,224,977

### packaging
- DB: packages/db/prisma/schema.prisma, Modelle FinanceShipment / InventoryArticle / FinanceStockItem
- API: inventory/service.ts:196; logistics/service.ts:114; packages/schemas/src/customer-shipping.ts
- UI: inventory/article-details.tsx:1251; logistics/shipping.tsx:72
- Testquellen: customer-shipping.integration.test.ts:132,977; inventory-articles.integration.test.ts:937

## Querbezüge (Dokumente am Main-Commit)
- docs/erp/requirements/ap01-1-identity-units.md (Einheiten und Identifier, Projekt-Namespace)
- docs/erp/requirements/ap01-4b-article-master-lifecycle.md (Bestandsführung, Verpackungsartikel, Service)
- docs/erp/requirements/ap01-6a-bundles-bom.md (virtuelle Handelssets, eingefrorene BOM, Komponentenbestand)
- docs/erp/requirements/ap01-7b-registrations-restrictions-recalls.md (Zeilen 11–36 Gefahrgut/Länderregeln und fail-closed, 78 fehlende produktive Freigabe)
- docs/erp/requirements/ap02-6-beschaffung.md (9 Empfang, 16–21 Storno/Rückgabe/Ersatz, 43 Migration, 51–52 historische Tests; Testdateien zusätzlich direkt gelesen: purchasing-order-receipts.integration.test.ts:1081,1289,1396,1840,2135; ap02-purchase-order-receipts.spec.ts:576,713)
- docs/erp/requirements/ap02-progress.md (historischer Fortschritt)
- docs/erp/requirements/orbit-erp-ap08/evidence/AP08.11.md, AP08.12.md, AP08.16.md, AP08.27.md, AP08.45.md (historische lokale Reviews, letztere enthält Szenarien A2–A14 und Studio-Schutz)
- packages/db/src/index.ts:87,135 (scoped transaction/scopedRead); packages/module-contracts/src/catalog.ts und erp-navigation.ts (Owner/Navigation).
- AP06 Library: EDS_Orbit_AP06_Planung_und_API_Vertrag_v0.1.md, 18.12.2026, Kapitel 1–7 (Leseausschnitt); API-Vertrag v0.1 OpenAPI Leseausschnitt. Entwurf, nicht aktuelle Implementierung.

## Explizite Grenzen
Kein vollständiger Git-Checkout (direkter Abruf schlug fehl); GitHub-Connector lieferte fest gepinnte Einzeldateien. Kein lokaler Orbit Build/Tests, keine DB-Migration, kein deployment, kein Live-Carrier. Purchasing service.ts existierte nicht an vermutetem Pfad (404); Purchasing Routes, order-receipts.ts und inventory/purchase-receipts.ts sowie AP02 Testquellen/Evidence gelesen. AP08-UX Einzeldatei unter vermutetem Pfad nicht abrufbar; tatsächliche Studio-Panel-Einbindung in article-details.tsx und AP08.45 belegt. Keine vollständige Studio-/MCP-Registry- oder Migration-Inventur; diese sind zwingender Recheck im Startauftrag. Kein Beweis der Nicht-Existenz außerhalb der gelesenen Dateien. Strengere Bestätigung pro PR erfordert Checkout und Tests. Keine Produktiv-Aussagen aus Fixture ableiten.

## Main recheck and AP04.01

The ["mainRecheck" entries](soll-ist-matrix.json) pin the checked source and
test anchors for all 120 catalog IDs to Main
`88bf18374515e0c4ad9ce48ccc84c6019d9d6826`. The CSV carries the same Main
fields. A pass of an existing slice by itself does not complete the catalog
requirement. [AP04.01 implementation and acceptance](AP04.01_IMPLEMENTATION.md)
records the upgraded fixture, executed checks and AP04.01 residual scope.

## AP04.04 local evidence

The [AP04.04 acceptance record](AP04.04_IMPLEMENTATION.md) links the tested owner commands,
migration and standard warehouse flows for LAG-015, LAG-016 and LAG-021.
The baseline is the local AP04.06 stack and the Main recheck is recorded
separately. The tests used synthetic data.

## AP04.05 local evidence

The [AP04.05 acceptance record](AP04.05_IMPLEMENTATION.md) links the tested owner commands,
migration and standard warehouse flows for BST-006, LAG-017 and LAG-018.
The baseline is the local AP04.04 stack and the Main recheck is recorded
separately. The tests used synthetic data.

## AP04.03 local evidence

The [AP04.03 acceptance record](AP04.03_IMPLEMENTATION.md) links the tested owner commands,
migration and standard warehouse flows for BST-005, BST-007–011, BST-015 and BST-024.
The baseline is the local AP04.05 stack and the Main recheck is recorded
separately. The tests used synthetic data.

## AP04.07 local evidence

The [AP04.07 acceptance record](AP04.07_IMPLEMENTATION.md) links the tested owner commands,
migration and standard warehouse flows for BST-021, BST-023, LAG-019 and LAG-020.
The baseline is the local AP04.03 stack and the Main recheck is recorded
separately. The tests used synthetic data.

## AP04.08a local evidence

The [AP04.08a acceptance record](AP04.08a_IMPLEMENTATION.md) links the tested owner commands,
migration and Standardlager workflows for the 16 assigned requirements.
The baseline is the local AP04.07 stack. The tests used synthetic data.

## AP04.08b local evidence

The [AP04.08b acceptance record](AP04.08b_IMPLEMENTATION.md) links the tested owner commands,
migration and Standardlager workflows for the 12 assigned requirements.
The baseline is the local AP04.08a stack. The tests used synthetic data.

## AP04.08c local evidence

The [AP04.08c acceptance record](AP04.08c_IMPLEMENTATION.md) links the tested owner commands,
migration and Standardlager workflows for the 22 assigned requirements.
The baseline is the local AP04.08b stack. The tests used synthetic data.

## AP04.09 local evidence

The [AP04.09 acceptance record](AP04.09_IMPLEMENTATION.md) links the tested owner commands,
migration and Standardlager workflows for the 12 assigned requirements.
The baseline is the local AP04.08c stack. The tests used synthetic data.

## AP04.10 local evidence

The [AP04.10 acceptance record](AP04.10_IMPLEMENTATION.md) links the tested owner commands,
migration and Standardlager workflows for the three assigned requirements and LOG-014 from AP04.08a.
The baseline is the local AP04.09 stack. The tests used synthetic data.

## AP04.11 local evidence

The [AP04.11 acceptance record](AP04.11_IMPLEMENTATION.md) links the native
warehouse and shipping lifecycle, Studio and authorization checks, and
the mainline migration replay. AP04.11 carries no catalog IDs.

## AP04.12 local evidence

The [AP04.12 acceptance record](AP04.12_IMPLEMENTATION.md) links the local
Commerce read snapshots, OAuth and MCP authorization, owner-reviewed
stock block and migration rehearsal. The
[Commerce closeout](AP04.12_IMPLEMENTATION.md#commerce-integration-closeout-on-main-67897477)
records the AP06 channel integration for BST-017, BST-025, BST-026, VSA-014
and VSR-010. The five IDs retain explicit acceptance status in [status.json](status.json).

## AP04.F architecture evidence

[ADR 0032](../../adr/0032-warehouse-execution-boundary.md) and the
[AP04.F source recheck](AP04.F_IMPLEMENTATION.md) record the owner
interfaces and the future acceptance tests for LAG-022 through LAG-027.
The review establishes the architecture boundary. Runtime acceptance
for the six requirements remains deferred.
