# AP Studio 04 – ERP-Tabellenkatalog

Die Coverage zählt einzeln konfigurierbare Spalten. Sie umfasst vorhandene, fachlich verwendbare Desktop-Spalten plus zusätzliche Werte, die die bisherigen autorisierten Listenprojektionen bereits liefern. Technische Kennungen, native Bedienflächen und Geschäftsoperationen sind separat erfasst. Der Bestand an Personen-, Verkaufs- oder Einkaufskonditionen bleibt in seinem zuständigen Modul.

| Tabelle                   | Vorhandene nutzbare Spalten | Zusätzlich aus vorhandener Projektion | Registrierte aktive Spalten | Abdeckung | Filter | Sortierschlüssel |
| ------------------------- | --------------------------: | ------------------------------------: | --------------------------: | --------: | -----: | ---------------: |
| `inventory.article.list`  |                          35 |                                    22 |                          57 |     57/57 |     42 |               35 |
| `crm.partner.list`        |                           5 |                                     0 |                           5 |       5/5 |      3 |                5 |
| `inventory.article.stock` |                           4 |                                     0 |                           4 |       4/4 |      0 |                0 |

Die persönliche Migration übernimmt die kompatiblen Spalten, Reihenfolge, Breiten und Sortierung aus den bisherigen Benutzerpräferenzen. Ein verborgenes Pflichtfeld bleibt sichtbar. Auslaufende oder entfallene IDs werden im Studio-Layout verworfen. Die Altpräferenz bleibt separat gespeichert, damit sie bei deaktiviertem Flag wieder greift.

Die Artikelübersicht verwendet die bestehende serverseitige Suche, Kategorie-Navigation und Pagination. Die Geschäftspartnerübersicht ist die Referenz für eine andere Entität mit eigenem Rollenfilter, eigenem API-Adapter und eigener Studio-Publikation. Die schreibgeschützte Tabelle der Lagerpositionen verwendet ausschließlich die vom geöffneten Artikel gelieferten Zeilen. Sie bleibt im vorhandenen Studio-Fachbereich und besitzt eine eigene Layout-Historie.

## Artikelübersicht

Daten und Filter kommen aus dem [Datenvertrag](../../../apps/api/src/modules/inventory/article-list.ts) und seinem [Query-Schema](../../../apps/api/src/modules/inventory/article-schemas.ts). Die [Ansicht](../../../apps/web/src/modules/inventory/inventory.tsx) besitzt die bestehenden Abfragen und Fachaktionen.

| Column-ID                 | Bezeichnung                  | Darstellung  | Standardsichtbar | Sortierung | Field-ID                             |
| ------------------------- | ---------------------------- | ------------ | ---------------- | ---------- | ------------------------------------ |
| `sku`                     | Artikelnummer                | `text`       | Ja               | Server     | `erp.article.sku`                    |
| `name`                    | Bezeichnung                  | `text`       | Ja               | Server     | `erp.article.name`                   |
| `mainImage`               | Hauptbild                    | `image`      | Nein             | Server     | –                                    |
| `onHand`                  | Bestand                      | `integer`    | Ja               | Server     | –                                    |
| `reserved`                | Reserviert                   | `integer`    | Ja               | Server     | –                                    |
| `available`               | Verfügbar                    | `integer`    | Ja               | Server     | –                                    |
| `ean`                     | EAN / GTIN                   | `text`       | Nein             | Server     | `erp.article.gtin`                   |
| `unit`                    | Einheit                      | `text`       | Nein             | Server     | `erp.article.baseUnit`               |
| `primaryCategoryName`     | Hauptkategorie               | `reference`  | Nein             | Server     | –                                    |
| `manufacturerName`        | Hersteller                   | `reference`  | Nein             | Server     | `erp.article.manufacturer`           |
| `brandName`               | Marke                        | `reference`  | Nein             | Server     | `erp.article.brand`                  |
| `manufacturerPartNumber`  | Herstellerartikelnummer      | `text`       | Nein             | Server     | `erp.article.manufacturerPartNumber` |
| `itemGroupNumber`         | Warengruppennummer           | `text`       | Nein             | Server     | –                                    |
| `itemGroupName`           | Warengruppe                  | `reference`  | Nein             | Server     | –                                    |
| `tags`                    | Tags                         | `tags`       | Nein             | Server     | –                                    |
| `articleType`             | Artikeltyp                   | `status`     | Nein             | Server     | `erp.article.articleType`            |
| `lifecycle`               | Artikelstatus                | `status`     | Nein             | Server     | –                                    |
| `condition`               | Artikelzustand               | `status`     | Nein             | Server     | `erp.article.condition`              |
| `salesEnabled`            | Verkauf aktiv                | `boolean`    | Nein             | Server     | `erp.article.salesEnabled`           |
| `purchasingEnabled`       | Einkauf aktiv                | `boolean`    | Nein             | Server     | `erp.article.purchasingEnabled`      |
| `stockMode`               | Bestandsführung              | `status`     | Nein             | Server     | `erp.article.stockMode`              |
| `taxClassId`              | Steuerklasse                 | `reference`  | Nein             | Server     | `erp.article.taxClassId`             |
| `originCountry`           | Ursprungsland                | `text`       | Nein             | Server     | `erp.article.originCountry`          |
| `customsCode`             | Zolltarifnummer              | `text`       | Nein             | Server     | `erp.article.customsCode`            |
| `releaseDate`             | Erscheinungsdatum            | `date`       | Nein             | Server     | `erp.article.releaseDate`            |
| `discontinueDate`         | Auslaufdatum                 | `date`       | Nein             | Server     | `erp.article.discontinueDate`        |
| `attributeQuality`        | Merkmalsqualität             | `status`     | Nein             | Server     | –                                    |
| `bundleStatus`            | Stücklistenstatus            | `status`     | Nein             | Server     | –                                    |
| `bundleComponentCount`    | Komponentenanzahl            | `integer`    | Nein             | Server     | –                                    |
| `bundleAvailable`         | Berechneter Setbestand       | `calculated` | Nein             | Server     | –                                    |
| `bundleMissingComponents` | Fehlende Komponenten         | `integer`    | Nein             | Server     | –                                    |
| `bundleCost`              | Komponentenkosten            | `currency`   | Nein             | –          | –                                    |
| `hasShortDescription`     | Kurzbeschreibung vorhanden   | `boolean`    | Nein             | Server     | –                                    |
| `hasLongDescription`      | Langbeschreibung vorhanden   | `boolean`    | Nein             | Server     | –                                    |
| `missingTranslations`     | Fehlende Übersetzungen       | `boolean`    | Nein             | Server     | –                                    |
| `missingSeo`              | Fehlende SEO-Daten           | `boolean`    | Nein             | Server     | –                                    |
| `customsSystem`           | Zollsystem                   | `text`       | Nein             | –          | `erp.article.customsSystem`          |
| `releasedAt`              | Freigegeben am               | `dateTime`   | Nein             | –          | –                                    |
| `successor`               | Nachfolgeartikel             | `reference`  | Nein             | –          | `erp.article.successorArticleId`     |
| `imageCount`              | Anzahl Bilder                | `integer`    | Nein             | –          | –                                    |
| `documentCount`           | Anzahl Dokumente             | `integer`    | Nein             | –          | –                                    |
| `hasExpiredDocuments`     | Abgelaufene Dokumente        | `boolean`    | Nein             | –          | –                                    |
| `missingAlt`              | Fehlende Alt-Texte           | `boolean`    | Nein             | –          | –                                    |
| `hasUnreleasedDocuments`  | Nicht freigegebene Dokumente | `boolean`    | Nein             | –          | –                                    |

| Filter-ID                 | Bezeichnung                  | Native Gruppe | Standardwert             |
| ------------------------- | ---------------------------- | ------------- | ------------------------ |
| `q`                       | Artikelsuche                 | `search`      | `contains`               |
| `location`                | Lagerort                     | `location`    | `equals`                 |
| `category`                | Kategorie                    | `category`    | `equals`                 |
| `descendants`             | Unterkategorien einschließen | `category`    | `equals`                 |
| `manufacturerId`          | Hersteller                   | `identity`    | `equals`                 |
| `brandId`                 | Marke                        | `identity`    | `equals`                 |
| `mpn`                     | Herstellerartikelnummer      | `identity`    | `equals`                 |
| `itemGroupId`             | Warengruppe                  | `taxonomy`    | `equals`                 |
| `tagIds`                  | Tags                         | `taxonomy`    | `in`                     |
| `withoutItemGroup`        | Ohne Warengruppe             | `taxonomy`    | `equals`                 |
| `withoutTags`             | Ohne Tags                    | `taxonomy`    | `equals`                 |
| `attributeFilters`        | Kategorieabhängige Merkmale  | `attributes`  | Nur nativer Filtereditor |
| `articleType`             | Artikeltyp                   | `master`      | `equals`                 |
| `lifecycle`               | Artikelstatus                | `master`      | `equals`                 |
| `condition`               | Artikelzustand               | `master`      | `equals`                 |
| `salesEnabled`            | Verkauf aktiv                | `master`      | `equals`                 |
| `purchasingEnabled`       | Einkauf aktiv                | `master`      | `equals`                 |
| `stockMode`               | Bestandsführung              | `master`      | `equals`                 |
| `taxClassId`              | Steuerklasse                 | `master`      | `equals`                 |
| `originCountry`           | Ursprungsland                | `master`      | `equals`                 |
| `customsCode`             | Zolltarifnummer              | `master`      | `equals`                 |
| `releaseDate`             | Erscheinungsdatum            | `master`      | `equals`                 |
| `discontinueDate`         | Auslaufdatum                 | `master`      | `equals`                 |
| `quality`                 | Merkmalsqualität             | `master`      | `equals`                 |
| `bundleStatus`            | Stücklistenstatus            | `bundle`      | `equals`                 |
| `bundleMissingComponents` | Fehlende Komponenten         | `bundle`      | `equals`                 |
| `contentLocale`           | Inhaltssprache               | `content`     | `equals`                 |
| `hasShortDescription`     | Kurzbeschreibung vorhanden   | `content`     | `equals`                 |
| `hasLongDescription`      | Langbeschreibung vorhanden   | `content`     | `equals`                 |
| `missingTranslations`     | Fehlende Übersetzungen       | `content`     | `equals`                 |
| `missingSeo`              | Fehlende SEO-Daten           | `content`     | `equals`                 |
| `hasImages`               | Bilder vorhanden             | `media`       | `equals`                 |
| `hasMainImage`            | Hauptbild vorhanden          | `media`       | `equals`                 |
| `hasExpiredDocuments`     | Abgelaufene Dokumente        | `media`       | `equals`                 |
| `missingAlt`              | Fehlende Alt-Texte           | `media`       | `equals`                 |
| `hasUnreleasedDocuments`  | Nicht freigegebene Dokumente | `media`       | `equals`                 |
| `mediaDocumentType`       | Dokumenttyp                  | `media`       | `equals`                 |
| `mediaDocumentMissing`    | Dokument vorhanden           | `media`       | `equals`                 |


### PR06 article pricing columns

| Permission | Column IDs |
| --- | --- |
| `sales.pricing.read` | `saleNet`, `saleGross`, `retailNet`, `floorNet`, `priceStatus`, `priceSource`, `selectedListNet` |
| `purchasing.prices.read` | `purchasePreferredNet`, `purchaseLastNet`, `purchaseAverageNet` |
| `sales.calculation.read` plus both price-read permissions | `calculationCostNet`, `grossProfitNet`, `marginPercent`, `contributionNet` |

All price columns are optional and hidden by default. Studio offers the new
capabilities in existing layouts without changing saved placements. Role,
project, module activation and entitlement govern the Studio metadata and
the Inventory page projection. EK and calculation values are omitted from
the response when the user lacks their permissions. A valid zero remains a
value, and an unavailable amount displays as a dash.

The saved price context uses `priceOn`, `priceCurrency`,
`priceTaxBasisPoints` and `priceListId`. It defaults to the project date,
EUR and one base unit per article. The authorized user can configure one Sales
list. An unknown, archived or currently inapplicable list is surfaced as an
empty state. Gross amounts require an explicit preview tax rate. The
calculation cost uses the confirmed manual basis, including dated BOM component
costs for sets. Contribution requires an explicit variable cost in the native
calculation workspace and stays empty in the table projection.

The native article query continues to own global filters, page order, category
counts and pagination. The separate comparison control filters or orders only
the loaded page using visible, authorized price columns. Missing values are
kept separate from zero, and numeric comparisons use exact decimal amounts in
the selected currency. The list adapter registers no CSV export. Native Sales
price exports have their own permissions and do not read this projection.

The [article projection](../../../apps/api/src/modules/inventory/article-table-pricing.ts)
requests only selected columns on the current page (100 article IDs maximum).
Sales and Purchasing supply native batch results through module contributions.
Queries reuse Sales revision and variant-policy indexes, Purchasing source and
receipt indexes, the manual-cost version index, and Inventory set version and
component indexes. There is no pricing request per table row.

## Geschäftspartnerübersicht

Daten und Filter kommen aus dem [Datenvertrag](../../../apps/api/src/modules/crm/partner-master.ts) und seinem [Query-Schema](../../../apps/api/src/modules/crm/routes.ts). Die [Ansicht](../../../apps/web/src/modules/crm/partner-workspace.tsx) besitzt die bestehenden Abfragen und Fachaktionen.

| Column-ID   | Bezeichnung | Darstellung | Standardsichtbar | Sortierung | Field-ID |
| ----------- | ----------- | ----------- | ---------------- | ---------- | -------- |
| `name`      | Name        | `text`      | Ja               | Server     | –        |
| `kind`      | Typ         | `status`    | Ja               | Server     | –        |
| `roles`     | Rollen      | `tags`      | Ja               | Server     | –        |
| `blockedAt` | Status      | `status`    | Ja               | Server     | –        |
| `updatedAt` | Geändert am | `dateTime`  | Ja               | Server     | –        |

| Filter-ID | Bezeichnung   | Native Gruppe | Standardwert |
| --------- | ------------- | ------------- | ------------ |
| `q`       | Partnersuche  | `search`      | `contains`   |
| `role`    | Partnerrolle  | `directory`   | `equals`     |
| `status`  | Partnerstatus | `directory`   | `equals`     |

## Lagerpositionen

Daten und Filter kommen aus dem [Datenvertrag](../../../apps/api/src/modules/inventory/articles.ts) und seinem [Query-Schema](../../../apps/api/src/modules/inventory/article-schemas.ts). Die [Ansicht](../../../apps/web/src/modules/inventory/article-details.tsx) besitzt die bestehenden Abfragen und Fachaktionen.

| Column-ID   | Bezeichnung | Darstellung | Standardsichtbar | Sortierung | Field-ID |
| ----------- | ----------- | ----------- | ---------------- | ---------- | -------- |
| `location`  | Lagerort    | `text`      | Ja               | –          | –        |
| `onHand`    | Bestand     | `quantity`  | Ja               | –          | –        |
| `reserved`  | Reserviert  | `quantity`  | Ja               | –          | –        |
| `available` | Verfügbar   | `quantity`  | Ja               | –          | –        |

## Ausnahmen und geschützte Funktionen

| Bereich                             | Begründung                                                                                                                                                                                                                                                                                                    | Nachweis                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `bundleCost`                        | Die bisherige Spalte zeigt unvollständige Komponentenkosten an. Die SQL-Projektion liefert NULL. Ein tatsächlicher Betrag steht für Anzeige, Sortierung und Export nicht zur Verfügung.                                                                                                                       | [Quelle](../../../apps/api/src/modules/inventory/article-list.ts)              |
| `commercialValues`                  | Einkaufspreise und Lieferantenangebote haben eigene Berechtigungen und einen eigenen Purchasing-Vertrag. Verkaufspreise, Währungsbeträge und Margen fehlen der Listenprojektion. Steuerklasse und vorhandene Freigabestatus sind registriert.                                                                 | [Quelle](../../../apps/web/src/modules/inventory/article-price-comparison.tsx) |
| `weightAndDimensions`               | Die Listenprojektion enthält keine physischen Maße oder Gewichte. Technische Nachweise und konfigurierbare Merkmale bleiben in ihren fachlichen Workflows.                                                                                                                                                    | [Quelle](../../../apps/api/src/modules/inventory/article-schemas.ts)           |
| `variantsSuppliersAndChannels`      | Varianten- und Lieferantendaten haben getrennte Fachverträge. Ein E-Commerce-Veröffentlichungsstatus fehlt in der Liste. SEO und Medienstatus sind über die vorhandenen Merkmale verfügbar.                                                                                                                   | [Quelle](../../../apps/web/src/modules/inventory/article-details.tsx)          |
| `articleTimestampsAndDerivedValues` | Die Liste liefert keine Erstellungs- und Änderungszeit. Die Freigabezeit ist registriert. Eligibility und Projektstichtag sind Berechnungskontext, Revision und UUID technische Kennungen.                                                                                                                    | [Quelle](../../../apps/api/src/modules/inventory/article-schemas.ts)           |
| `attributes`                        | Der bestehende Query-Vertrag validiert die typisierten Merkmalsfilter. Studio steuert die Sichtbarkeit. Kategorieabhängige Werte werden im nativen Filter erfasst und bleiben außerhalb der gespeicherten Tabellenlayouts.                                                                                    | [Quelle](../../../apps/web/src/modules/inventory/article-attribute-filter.tsx) |
| `bundleAndInternalQuerySwitches`    | bundleComponent und includeQuality gehören zum Fachadapter. Sie steuern Komponentenauswahl und bedingte Projektion außerhalb der Benutzerfilter.                                                                                                                                                              | [Quelle](../../../apps/web/src/modules/inventory/api.ts)                       |
| `rowSelectionAndExport`             | Die Liste bietet Einzelauswahl, Artikelnavigation und berechtigte Artikel- und Kategorieaktionen. Ein Listenexport und Mehrfachauswahl stehen im bestehenden Arbeitsbereich nicht zur Verfügung.                                                                                                              | [Quelle](../../../apps/web/src/modules/inventory/inventory.tsx)                |
| `partnerConfidentialData`           | Kontaktdaten, Steuerkennungen, Notizen und Finanzverläufe sind geschützte Detaildaten. Die Übersicht verwendet ihre fünf bestehenden Anzeige- und Sortiermöglichkeiten.                                                                                                                                       | [Quelle](../../../apps/api/src/modules/crm/partner-master.ts)                  |
| `stockMutations`                    | Die eingebettete Tabelle verwendet die autorisierten Lagermengen aus dem Artikeldetail und verbirgt technische Positions-IDs. Lagerposition anlegen und Bestandsbuchungen behalten eigene Fachaktionen. Der Datensatzvertrag enthält keine Pagination, Sortierung, Filter oder Exporte für diese Teiltabelle. | [Quelle](../../../apps/web/src/modules/inventory/article-details.tsx)          |

Die [maschinenlesbare Coverage-Matrix](orbit-studio-04-coverage.json) wird im Registry-Test mit den registrierten IDs abgeglichen. Der Designer kann keine Query-Parameter-Namen oder Datenzugriffe hinzufügen.
