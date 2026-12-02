# AP00 evidence — Inventory catalog

Source `b8697c3d`. This frozen review is part of the [AP00 gap analysis](../../gap-analysis.md). The [status JSON](../../implementation-status.json) owns current status. Shared profiles appear after the individual findings. A passing profile test applies only to the scoped property identified in a row.

## ART

### ART-001

**Artikelnummer / SKU** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `verified` · Tests `partial`.
- **Observed** SKU persists at creation and reads into the table, editor and position key. The migration deliberately retains equal SKUs on distinct masters.
- **Remaining** Decide workspace versus project uniqueness and case normalization before any constraint. Reconcile scoped conflicts by UUID and keep position and document links.
- **Persistence** `persisted_field`.
- **Dependencies** [MER-013](#mer-013), [BST-001](stock-logistics.md#bst-001), [ARC-002](shared-platform.md#arc-002)
- **Evidence profile** [Article identity and versioned master-data edit](#inv-identity).

### ART-002

**Artikelname** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `verified` · Tests `verified`.
- **Observed** The API test patches and rereads the name; the Chromium shared-draft test saves the new name and restores the edited row. Legacy position labels follow the update.
- **Remaining** Preserve optimistic edit semantics and the linked label when extending the record.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-001](#art-001)
- **Evidence profile** [Article identity and versioned master-data edit](#inv-identity).

### ART-003

**GTIN / EAN / UPC** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `verified` · Tests `partial`.
- **Observed** Nullable text, digit lengths 8/12/13/14, leading zero, clear and list sort are covered. Browser exposes an editable shared EAN/GTIN field.
- **Remaining** Define uniqueness, GTIN checksum policy, explicit UPC representation and identifier scope. Existing tests use valid-length examples and prove formatting, not full standards validation.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-004](#art-004), [MER-013](#mer-013)
- **Evidence profile** [Article identity and versioned master-data edit](#inv-identity).

### ART-004

**Weitere Barcodes und Alternativnummern** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Only one free-standing ean is stored; SKU is a separate master field.
- **Remaining** Add explicitly typed alternate identifiers with collision policy and lookup across aliases.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [ART-003](#art-003), [MER-013](#mer-013)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-005

**Hersteller** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Role-qualified CRM parties have names, but Inventory has no manufacturer reference.
- **Remaining** Define a scoped maker role/entity. Allow optional shared party linkage without requiring CRM management to read an item.
- **Persistence** `relation`.
- **Dependencies** [HER-002](#her-002), crm
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### ART-006

**Herstellerartikelnummer (HAN / MPN)** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SKU and EAN do not encode a manufacturer-specific part number.
- **Remaining** Add MPN scoped to the maker or brand after duplicate and normalization policy is agreed.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [ART-005](#art-005), [HER-002](#her-002)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-007

**Marke** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory has no brand field or brand FK. Editorial Marketing branding is not an Inventory brand record.
- **Remaining** Create a stable brand identity with explicit maker relationship and assignment rules.
- **Persistence** `relation`.
- **Dependencies** [HER-017](#her-017)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### ART-008

**Warengruppe** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Internal category membership exists; no independent merchandise classification is referenced.
- **Remaining** Agree a distinct stable group and scoped relation while retaining current category IDs.
- **Persistence** `relation`.
- **Dependencies** [KAT-031](#kat-031), [STD-003](shared-platform.md#std-003)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-009

**Mehrere Kategoriezuordnungen** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `verified` · Tests `verified`.
- **Observed** The API and Chromium integration exercise creating and retaining multiple UUID assignments, with distinct recursive result counts.
- **Remaining** Retain one scoped row per assignment; the separate primary role is still open.
- **Persistence** `relation`.
- **Dependencies** [ART-010](#art-010), [KAT-001](#kat-001)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### ART-010

**Hauptkategorie** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The junction has only articleId/categoryId. Alphabetical or UUID order carries no primary designation.
- **Remaining** Add an explicit primary invariant against the existing assigned set and decide fallback without guessing from order.
- **Persistence** `relation`.
- **Dependencies** [ART-009](#art-009)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### ART-011

**Artikeltyp** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The position variant is a copied label. Sales can handle a service line without an item, but the article has no type discriminator.
- **Remaining** Define item, service, variant and set semantics and stock applicability before introducing a discriminant.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [REL-001](#rel-001), [MER-011](#mer-011)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-012

**Artikelstatus** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Only the optimistic version exists. Project/module deactivation changes access for the entire project.
- **Remaining** Define lifecycle states, soft archival, search/sale policy and history retention with existing references.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [ARC-010](shared-platform.md#arc-010), [UX-016](shared-platform.md#ux-016)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-013

**Verkauf aktiv** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales has order status and role gates; there is no sellable state for an article.
- **Remaining** Enforce explicit sellability at the Sales boundary and preserve issued lines.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [ART-012](#art-012), sales
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-014

**Einkauf aktiv** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No master-data purchase flag or registered purchasing module is present.
- **Remaining** Agree item buyability and sourcing eligibility without deriving it from the Sales toggle.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [BEZ-001](partners-pricing.md#bez-001), purchasing
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-015

**Bestandsführung aktiv** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `missing`.
- **Observed** An item may be created without any stock position, and positions can be added later. This does not persist an explicit tracking choice.
- **Remaining** Define the tracked/untracked rule, downstream reservation behavior and safeguards against switching with balances.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [ART-011](#art-011), [BST-001](stock-logistics.md#bst-001)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-016

**Steuerklasse** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Sales takes a tax basis-point value on a line. The tax number is captured in the issued snapshot and is independent of item master.
- **Remaining** Add optional tax-class reference and jurisdiction resolution. Retain the supplied historical rate on old documents.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [STD-009](shared-platform.md#std-009), finance, sales
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-017

**Mengeneinheit** · AP01 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `partial`.
- **Observed** The unit is required on create and copied into the composite position FK. Both editors render the stored unit read-only.
- **Remaining** Preserve historical unit and stock. Decide separate unit catalog, accepted codes, conversions and any controlled unit correction.
- **Persistence** `persisted_field`.
- **Dependencies** [STD-004](shared-platform.md#std-004), [STD-005](shared-platform.md#std-005)
- **Evidence profile** [Article identity and versioned master-data edit](#inv-identity).

### ART-018

**Interne Bemerkungen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Movement reasons describe a specific booking. No internal remark attaches to the item record.
- **Remaining** Add access-scoped remark behavior distinct from public descriptions and booking history.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-031](#art-031)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-019

**Tags und farbige Labels** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS term/tag models and other modules' labels are isolated from Inventory. Internal categories are a hierarchy only.
- **Remaining** Introduce an Inventory taxonomy for labels/tags or bind a shared owned contract. Keep their meaning separate from categories.
- **Persistence** `relation`.
- **Dependencies** [KAT-031](#kat-031)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-020

**Erscheinungsdatum** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory has no scheduled market-release date or start window.
- **Remaining** Decide publication semantics, time zone and ERP versus channel ownership before adding the date.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-013](#art-013), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-021

**Auslaufdatum** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory does not store discontinuation dates or derive a sell-by lifecycle.
- **Remaining** Separate item phase-out from soft archival and channel availability.
- **Persistence** `persisted_field`, `configuration`.
- **Dependencies** [ART-012](#art-012), [ART-022](#art-022)
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-022

**Nachfolgeartikel** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** An item may be versioned, but has no successor relationship.
- **Remaining** Use a typed successor edge with lifecycle validity and cycle policy.
- **Persistence** `relation`.
- **Dependencies** [ART-021](#art-021), [REL-009](#rel-009)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### ART-023

**Ursprungsland** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no product country-of-origin link. An organization address or sale document country is a separate fact.
- **Remaining** Record explicit origin per trade item with validation and historical shipment use where required.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** logistics
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-024

**Zolltarifnummer** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No tariff code on article master appears in either Inventory DTO. Shipping records only the current fulfillment fields.
- **Remaining** Choose classification, format and validity rules and a handoff to shipment snapshots.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-023](#art-023), logistics
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-025

**Artikelzustand (neu, gebraucht, B-Ware)** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Position on-hand/reserved values do not encode item condition.
- **Remaining** Decide whether condition is a sellable variant or scoped stock quality dimension. Retain existing references and balance meaning.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [MER-011](#mer-011), wms
- **Evidence profile** [Other article fields and lifecycle](#inv-fields).

### ART-026

**Kurzbeschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current Inventory name is the only item text. It is not a separate short description.
- **Remaining** Add a typed summary separate from editorial content and locale defaults.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-032](#art-032)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-027

**Langbeschreibung mit Rich-Text-Editor** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS provides a rich editorial body; the Inventory master and editor have no long body contract.
- **Remaining** Choose shared sanitized document format, then bind product content and editor with Inventory authorization.
- **Persistence** `persisted_field`, `process_ui`.
- **Dependencies** [ART-032](#art-032)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-028

**Beschreibung für Angebote und Rechnungen** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** A supplied line description is snapshotted for offers and invoices. There is no article-owned document description or automatic default handoff.
- **Remaining** Resolve Inventory default and locale at drafting time and preserve old issued descriptions.
- **Persistence** `historical_snapshot`, `persisted_field`.
- **Dependencies** [ART-032](#art-032), sales
- **Evidence profile** [Sales line descriptions and snapshots](#inv-sales-text).

### ART-029

**Beschreibung für Lieferantenbestellungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No registered purchasing route or item default text used for supplier orders.
- **Remaining** Define procurement document snapshot and its reference to current article copy.
- **Persistence** `historical_snapshot`, `relation`.
- **Dependencies** purchasing, [ART-032](#art-032)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-030

**Technische Beschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Technical product data does not exist in current Inventory text payload.
- **Remaining** Distinguish free-form technical description from structured measurements and downloadable sheets.
- **Persistence** `persisted_field`.
- **Dependencies** [MER-004](#mer-004), [MED-005](#med-005)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-031

**Interne Artikelbeschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no dedicated internal article description apart from the shared name.
- **Remaining** Specify restricted text visibility separate from public copy, and test that publishing excludes it.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-018](#art-018), [MED-011](#med-011)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-032

**Mehrsprachige Texte** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS has locale-specific drafts; there are no Inventory locale rows or fallback reads.
- **Remaining** Decide canonical locale and fallback per field, including creation, search and snapshot consumers.
- **Persistence** `relation`.
- **Dependencies** [ART-026](#art-026), [ART-027](#art-027)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-033

**Abweichende Texte je Verkaufskanal** · AP06 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No item channel model or localized override exists. CMS sites target editorial pages.
- **Remaining** Add optional channel overrides only after stable item/locale contract and connection ownership.
- **Persistence** `external_mapping`, `relation`.
- **Dependencies** [ART-032](#art-032), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-034

**Suchbegriffe / Keywords** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Search indexes SKU, name and EAN only; CMS/SEO keywords target another aggregate.
- **Remaining** Provide scoped searchable item keywords with language and deduplication semantics.
- **Persistence** `relation`.
- **Dependencies** [ART-032](#art-032)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-035

**SEO-Titel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** SEO title is available for CMS content, with no InventoryArticle binding.
- **Remaining** Put Product/Commerce SEO metadata in the correct locale/channel read model and decide what persists.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-032](#art-032), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-036

**SEO-Beschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current SEO meta descriptions are editorial; Inventory has no channel-ready metadata projection.
- **Remaining** Define editable product meta description, length policy and fallback separately from internal text.
- **Persistence** `persisted_field`.
- **Dependencies** [ART-032](#art-032), [ART-035](#art-035)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-037

**URL-Slug** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The editor deep-links through an item UUID, with no public product slug.
- **Remaining** Keep internal UUID routes. Agree channel/locale slug uniqueness, redirect behavior and release ownership.
- **Persistence** `persisted_field`, `external_mapping`.
- **Dependencies** [ART-032](#art-032), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-038

**KI-gestützte Übersetzungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Localized CMS assistance exists but no Inventory agent capability or product locale destination exists.
- **Remaining** Contribute an Inventory-specific approval-bound translation workflow after localized fields exist.
- **Persistence** `process_ui`, `relation`.
- **Dependencies** [ART-032](#art-032), [UX-017](shared-platform.md#ux-017)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

### ART-039

**KI-gestützte Produktbeschreibungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS proposals prepare editorial drafts, while Inventory has no product-description draft/tool.
- **Remaining** Use permitted product facts and human review before storing channel-ready item text.
- **Persistence** `process_ui`, `persisted_field`.
- **Dependencies** [ART-027](#art-027), [UX-017](shared-platform.md#ux-017)
- **Evidence profile** [Inventory descriptions and semantic ownership](#inv-text).

## MER

### MER-001

**Frei definierbare Merkmale** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory fields are statically defined. No article attribute definition or value entity exists.
- **Remaining** Add typed reusable definition/value relationships scoped to article domain and align ownership with AP05.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CF-001](shared-platform.md#cf-001)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-002

**Merkmalgruppen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No independent attribute grouping model or edit registry exists.
- **Remaining** Allow the owning Inventory schema to group definitions for ordering without coupling groups to category identity.
- **Persistence** `relation`.
- **Dependencies** [MER-001](#mer-001)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-003

**Text-, Zahlen- und Auswahlwerte** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Static item text and numeric stock are typed fields, but there are no configurable attribute values or choice lists.
- **Remaining** Define discriminated data and validation for text, number and allowed option IDs.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [MER-001](#mer-001), [CF-002](shared-platform.md#cf-002), [CF-004](shared-platform.md#cf-004), [CF-010](shared-platform.md#cf-010)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-004

**Technische Daten mit Maßeinheiten** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current unit applies to item stocking only. There are no typed dimensions/technical measures.
- **Remaining** Model unit-aware quantities with precision and conversions rather than free-text values.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [MER-003](#mer-003), [STD-004](shared-platform.md#std-004), [STD-005](shared-platform.md#std-005)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-005

**Mehrfachauswahl** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Multiple category assignments do not provide multiple selected attribute options.
- **Remaining** Store independent option associations and validate allowed scope/cardinality.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [MER-003](#mer-003), [CF-011](shared-platform.md#cf-011)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-006

**Mehrsprachige Merkmale** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inputs and sections are localized but attributes have no label or value translation storage.
- **Remaining** Define localized definition and option labels with fallback.
- **Persistence** `relation`.
- **Dependencies** [MER-003](#mer-003), [ART-032](#art-032)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-007

**Kategoriespezifische Merkmale** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The category junction does not link to attributes or apply them.
- **Remaining** Specify which categories contribute definitions and how multiple matches combine.
- **Persistence** `relation`.
- **Dependencies** [MER-001](#mer-001), [KAT-013](#kat-013)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-008

**Pflichtmerkmale je Kategorie** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current strict DTO validation is independent of category assignments.
- **Remaining** Resolve required attributes server-side on category and value transactions with clear conflict behavior.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [MER-007](#mer-007), [KAT-014](#kat-014), [CF-017](shared-platform.md#cf-017)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-009

**Filterbare Merkmale für Shops** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory listing filters EAN/SKU/name/categories, with no public product attribute projection.
- **Remaining** Assign filterability metadata to eligible attributes and expose authorized channel-specific projections.
- **Persistence** `configuration`, `external_mapping`.
- **Dependencies** [MER-007](#mer-007), [EC-012](shared-platform.md#ec-012)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-010

**Variantengruppen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No parent group or variation axis is distinct from article and warehouse position.
- **Remaining** Model grouping and axes before accepting or generating sellable children.
- **Persistence** `relation`.
- **Dependencies** [MER-001](#mer-001), [MER-011](#mer-011)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-011

**Vater- und Kindartikel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no parent/child article FK. Same SKU does not merge old position-backed masters.
- **Remaining** Add explicit scoped parent links with cycle/combination uniqueness and archival rules.
- **Persistence** `relation`.
- **Dependencies** [ART-011](#art-011), [MER-010](#mer-010)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-012

**Automatischer Variantengenerator** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CreateArticle makes one flat master; no combination preview, deduplication or generator is registered.
- **Remaining** Generate selected combinations idempotently after SKU and option rules are settled.
- **Persistence** `process_ui`.
- **Dependencies** [MER-010](#mer-010), [MER-011](#mer-011), [MER-013](#mer-013)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-013

**Individuelle SKU und EAN je Variante** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** SKU and text EAN exist on each article with baseline identity tests, but no variant grouping or per-variant uniqueness validation.
- **Remaining** Make child identity explicit and agree separate SKU/GTIN policy during legacy reconciliation.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [ART-001](#art-001), [ART-003](#art-003), [MER-011](#mer-011)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-014

**Individueller Bestand je Variante** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** Article-scoped positions and ledgers work for independent articles. The variant dimension is unmodeled, and tests cover ordinary stock only.
- **Remaining** Use the child UUID as the stockable identity, with no parent/child duplicate availability.
- **Persistence** `relation`.
- **Dependencies** [MER-011](#mer-011), [BST-001](stock-logistics.md#bst-001)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-015

**Individuelle Variantenpreise** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** A Sales line can carry supplied prices for a stock position, with no article- or variant-owned price rules.
- **Remaining** Resolve variant prices through AP03 before snapshotting into documents.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [MER-011](#mer-011), [PRE-023](partners-pricing.md#pre-023)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-016

**Individuelle Variantenbilder** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no Inventory product attachment registry or child-specific image role.
- **Remaining** Reuse article media relation for child overrides with defined fallback.
- **Persistence** `relation`.
- **Dependencies** [MER-011](#mer-011), [MED-001](#med-001)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-017

**Vererbung vom Vaterartikel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No parent link, override markers or effective-value reads are present.
- **Remaining** Specify inherited, explicit-empty, overridden and frozen snapshot semantics per field.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [MER-011](#mer-011), [ART-032](#art-032)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

### MER-018

**Verkaufskanalbezogene Attributzuordnung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Current Inventory paths have no channel connection or attribute mapping.
- **Remaining** Bind typed options to external per-channel attributes with conflict reconciliation.
- **Persistence** `external_mapping`, `relation`.
- **Dependencies** [MER-003](#mer-003), [EC-012](shared-platform.md#ec-012)
- **Evidence profile** [Item attributes and sellable variants](#inv-variants).

## REL

### REL-001

**Artikelsets und Bundles** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** A single sellable item occupies one line; Sales never expands it into tracked child components.
- **Remaining** Introduce the scoped trade-set type and ordered member quantities under Inventory.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [ART-011](#art-011), [REL-003](#rel-003)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-002

**Stücklisten** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No versioned article/component list exists, irrespective of label or location.
- **Remaining** Differentiate trade kit composition from a released manufacturing BOM, and decide versioning.
- **Persistence** `relation`.
- **Dependencies** [REL-001](#rel-001), [REL-014](#rel-014)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-003

**Komponenten und Mengen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Line quantities reference a sold position, not a component associated with a parent.
- **Remaining** Store positive scoped component quantity and unit with FK and prohibit cycles.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [REL-001](#rel-001), [STD-004](shared-platform.md#std-004)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-004

**Automatisch berechneter Setbestand** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Ordinary available stock is onHand minus reserved per scope; no component aggregation exists.
- **Remaining** Derive floor(min(available/component quantity)) from eligible locations and units, including reservations and lock semantics.
- **Persistence** `computed`.
- **Dependencies** [REL-003](#rel-003), [BST-003](stock-logistics.md#bst-003)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-005

**Automatische Kostenberechnung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales and Finance preserve supplied amounts; no cost source or BOM traversal computes a set cost.
- **Remaining** Pick cost basis with currency/unit conversion, precision and snapshot rules for downstream documents.
- **Persistence** `computed`.
- **Dependencies** [REL-003](#rel-003), [PRE-003](partners-pricing.md#pre-003), [ARC-011](shared-platform.md#arc-011)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-006

**Zubehörartikel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No option or relation ID connects an article to accessory items.
- **Remaining** Add an ordered typed link and keep it out of stock consumption.
- **Persistence** `relation`.
- **Dependencies** [REL-001](#rel-001)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-007

**Ersatzteile** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Logistics returns have origin records but no item-to-spare-part relationship.
- **Remaining** Add typed replacement component/reference distinct from production consumption and warranty claim.
- **Persistence** `relation`.
- **Dependencies** [HER-015](#her-015), [ARTX-001](#artx-001)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-008

**Alternativartikel** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Position identity is explicit and has no substitute resolution.
- **Remaining** Define directional or symmetric alternative edge and when Sales may propose it.
- **Persistence** `relation`.
- **Dependencies** [ART-001](#art-001)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-009

**Nachfolgeartikel** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Article links contain category assignments only. No replacement chain or effective date exists.
- **Remaining** Use the shared successor edge for ART-022 and define precedence over archival.
- **Persistence** `relation`.
- **Dependencies** [ART-022](#art-022), [ART-012](#art-012)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-010

**Cross-Selling** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No product-to-product commercial recommendation path uses Inventory IDs.
- **Remaining** Add an optional curated cross-sell relation with independent storefront projection.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-011

**Up-Selling** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No item-upgrade recommendation link or role is present in item coordinates.
- **Remaining** Define explicit upgrade direction and visibility separate from cross-sell.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [REL-010](#rel-010)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-012

**Kompatible Artikel** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No typed compatibility predicate or relation is applied to items.
- **Remaining** Decide explicit paired compatibility versus a typed attribute rule.
- **Persistence** `relation`.
- **Dependencies** [MER-003](#mer-003)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-013

**Konfigurierbare Produkte** · AP07 · P3

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No billable configuration, choices or compatible combinations are registered.
- **Remaining** Choose configuration rule version, fulfillment constraints and historical option snapshot in AP07.
- **Persistence** `relation`, `configuration`, `process_ui`.
- **Dependencies** [MER-010](#mer-010), [REL-003](#rel-003)
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

### REL-014

**Mehrstufige Produktionsstücklisten** · AP07 · P3

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No production module, released multilevel BOM or planning workflow appears in the module registry/schema.
- **Remaining** Keep manufacturing BOM revision and release separate from an Inventory trade set; add cycle/quantity validation in Production.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [REL-002](#rel-002), production
- **Evidence profile** [Item-to-item relations, trade sets and production](#inv-relations).

## MED

### MED-001

**Mehrere Artikelbilder** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Platform files and CMS media exist; no ordered Inventory image attachment points to multiple files.
- **Remaining** Create scoped item-to-file association with image roles and consumption rights.
- **Persistence** `relation`.
- **Dependencies** [MED-011](#med-011)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-002

**Hauptbild und Sortierreihenfolge** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS asset fields have own metadata, with no item-specific primary designation or order.
- **Remaining** Add stable ordering and at-most-one primary per appropriate locale/channel policy.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [MED-001](#med-001)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-003

**Bild-Alt-Texte** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CmsAsset.alt is localized editorial media metadata. It has no item/modality authorization link.
- **Remaining** Provide alt metadata with item asset or release policy; decide reuse without CMS requirement.
- **Persistence** `persisted_field`.
- **Dependencies** [MED-001](#med-001), [ART-032](#art-032)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-004

**Bilder je Verkaufskanal** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS owns site media, while Inventory has no item/channel-specific image set.
- **Remaining** Project scoped approved file associations to Commerce to avoid hidden media copies.
- **Persistence** `external_mapping`, `relation`.
- **Dependencies** [MED-001](#med-001), [EC-009](shared-platform.md#ec-009)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-005

**Technische Datenblätter** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Generic files and CRM client attachments exist without a technical sheet on InventoryArticle.
- **Remaining** Attach a typed document and determine revision and read authorization.
- **Persistence** `relation`.
- **Dependencies** [MED-011](#med-011), [MED-013](#med-013)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-006

**Bedienungsanleitungen** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Docs can be stored, but no product instruction role or locale exists in the item editor.
- **Remaining** Attach typed manuals by locale with update and visibility semantics.
- **Persistence** `relation`.
- **Dependencies** [MED-011](#med-011), [ART-032](#art-032)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-007

**Sicherheitsdatenblätter** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No product safety document relation or effective-version applicability is persisted.
- **Remaining** Explicitly store validity/revision and release permissions without assuming regulatory classifications.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [MED-013](#med-013), [MED-011](#med-011)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-008

**Zertifikate** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** There is no registry of item certificates or which version applies to a release.
- **Remaining** Bind certificate type and validity to the article and trace versions externally where allowed.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [MED-013](#med-013), [ART-023](#art-023)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-009

**Garantiebedingungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** File storage exists without an Inventory warranty attachment or policy reference.
- **Remaining** Bind a released policy document to maker/item and choose how claims freeze the applicable version.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [ARTX-002](#artx-002), [HER-011](#her-011)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-010

**Produktvideos** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Other modules have media metadata, but Inventory has no video association or allowed source policy.
- **Remaining** Choose stored asset versus vetted external URL, rights and public access.
- **Persistence** `relation`.
- **Dependencies** [MED-011](#med-011), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-011

**Interne und öffentliche Dateien** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Platform has scoped/private file access and CMS has a different release surface. No qualifying private/public release policy binds InventoryArticle to those files.
- **Remaining** Design item attachment and explicit release separate from raw Platform file IDs. Test revocation and no disclosure of private drafts.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [ARC-005](shared-platform.md#arc-005), [MED-001](#med-001)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-012

**Automatisch generierte Artikeldatenblätter** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The Platform can store generated PDFs and Sales renders issued documents. No Inventory data sheet builder exists.
- **Remaining** Render from approved typed fields, locale and template, then label/release derived output.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [MER-004](#mer-004), [STD-020](shared-platform.md#std-020), [MED-005](#med-005)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

### MED-013

**Dateiversionierung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM ClientDocumentVersion records versions; File records one encrypted object, with no item attachment revision chain.
- **Remaining** Version the logical item document binding over immutable blobs while retaining access and prior references.
- **Persistence** `relation`, `historical_snapshot`.
- **Dependencies** [MED-005](#med-005), [ARC-012](shared-platform.md#arc-012)
- **Evidence profile** [Item attachments and reusable file capabilities](#inv-files).

## ARTX

### ARTX-001

**Verknüpfte Service- und Garantievorgänge** · AP07 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `partial`.
- **Observed** Origin-linked Logistics returns can be traced through a position to the article but do not represent a service or warranty case.
- **Remaining** Add an explicit optional Service case to article/serial reference and preserve the return as a separate domain.
- **Persistence** `relation`.
- **Dependencies** [REL-007](#rel-007), service
- **Evidence profile** [Article links to Finance, Service and declared extension points](#inv-adjacent).

### ARTX-002

**Artikelbezogene Garantiefrist / Garantieart** · AP07 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No guarantee type or duration lives on the article or an applicable warranty policy.
- **Remaining** Define dates and policy inheritance and capture effective coverage snapshots when a claim is opened.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [HER-011](#her-011), [STD-019](shared-platform.md#std-019), service
- **Evidence profile** [Article links to Finance, Service and declared extension points](#inv-adjacent).

### ARTX-003

**Artikelbezogene Buchhaltungsvorgaben / Kontenzuordnung** · AP07 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Sales/Finance can carry accounting document classification independently. The item master has no account/default association.
- **Remaining** Expose governed optional account mapping, resolve at posting and keep existing historical documents immutable.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [ARC-006](shared-platform.md#arc-006), finance
- **Evidence profile** [Article links to Finance, Service and declared extension points](#inv-adjacent).

### ARTX-004

**Eigene Felder am Artikel** · AP07 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No shared typed custom field registry is bound to the Inventory record.
- **Remaining** Use the AP05 definition/value contract with permissions, validation and filtering extension points.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CF-001](shared-platform.md#cf-001), [CF-016](shared-platform.md#cf-016)
- **Evidence profile** [Article links to Finance, Service and declared extension points](#inv-adjacent).

### ARTX-005

**Änderungshistorie der Artikelstammdaten** · AP07 · P1

- Database `partial` · Backend / API `partial` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory emits an audit action with actor, time, field names and changed assignment metadata. It exposes no reconstructable item revision series.
- **Remaining** Choose required granularity, redaction and retention; present authorized history distinct from stock movements.
- **Persistence** `historical_snapshot`, `process_ui`.
- **Dependencies** [ARC-012](shared-platform.md#arc-012), [UX-013](shared-platform.md#ux-013)
- **Evidence profile** [Article edit history](#inv-audit).

## KAT

### KAT-001

**Kategorie-ID** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** A scoped stable UUID is returned and used for parent, filter, selection and assignment. Integration confirms persistence and valid UUID-based routes.
- **Remaining** Keep historical category IDs when adding human-facing numbering and external keys.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [KAT-002](#kat-002), [KAT-025](#kat-025)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-002

**Kategorienummer** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The generated UUID is the only persistent category identifier.
- **Remaining** Add human numbering and scope/uniqueness rules without replacing existing UUIDs.
- **Persistence** `persisted_field`.
- **Dependencies** [KAT-001](#kat-001)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-003

**Kategoriename** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** Create, rename and list expose the same saved category name with nonblank bounded input.
- **Remaining** Agree display-name collisions and localization separately from UUID identity.
- **Persistence** `persisted_field`.
- **Dependencies** [KAT-011](#kat-011)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-004

**Übergeordnete Kategorie** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `verified` · Tests `verified`.
- **Observed** A composite project/workspace parent FK and server ancestor check back the category dialog. API/browser fixtures create parent-child categories and verify operations.
- **Remaining** Retain the no-cycle rule and project-serialized transitions when adding duplication.
- **Persistence** `relation`.
- **Dependencies** [KAT-005](#kat-005), [KAT-029](#kat-029)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-005

**Beliebig tiefe Unterkategorien** · AP01 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `implemented` · Tests `partial`.
- **Observed** Recursive backend and tree UI have no hard-coded hierarchy depth. Fixture results cover root-child and reparenting, not deep operational limits.
- **Remaining** Agree practical bounds for depth, breadth, filtering performance and small-screen navigation.
- **Persistence** `relation`.
- **Dependencies** [KAT-004](#kat-004)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-006

**Sortierreihenfolge** · AP01 · P1

- Database `verified` · Backend / API `verified` · Frontend `implemented` · Tests `verified`.
- **Observed** The API test changes sortOrder and rereads value 5; tree orders siblings by sortOrder. The editor bounds the value.
- **Remaining** Add an explicit acceptance assertion for equal-key tie and visible sibling order if required.
- **Persistence** `persisted_field`.
- **Dependencies** [KAT-004](#kat-004)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-007

**Aktiv / Inaktiv** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Trees and counts include scoped categories with no active flag.
- **Remaining** Define effect on descendants, existing items, filters and external release.
- **Persistence** `configuration`, `persisted_field`.
- **Dependencies** [KAT-004](#kat-004), [KAT-016](#kat-016)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-008

**Kurzbeschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Category DTO contains name, parent and order only, so no short description is stored or editable.
- **Remaining** Add category summary with localization rules and chosen visibility.
- **Persistence** `persisted_field`.
- **Dependencies** [KAT-011](#kat-011)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-009

**Langbeschreibung** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CategoryDialog supports no long body or rich-text validation.
- **Remaining** Reuse a sanitization/format contract with Inventory ownership of long body text.
- **Persistence** `persisted_field`.
- **Dependencies** [KAT-011](#kat-011), [ART-027](#art-027)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-010

**Kategoriebilder** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Inventory category-file link or image ordering is present.
- **Remaining** Add a scoped attachment role over Platform files, including public-release policy.
- **Persistence** `relation`.
- **Dependencies** [MED-011](#med-011)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-011

**Mehrsprachigkeit** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Single language-agnostic name is persisted, with localized UI labels only.
- **Remaining** Choose category locale records and default/fallback behavior without changing tree IDs.
- **Persistence** `relation`.
- **Dependencies** [ART-032](#art-032)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-012

**SEO-Daten (Titel, Beschreibung, Slug)** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS localized slugs/SEO belong to CMS entries, not InventoryCategory.
- **Remaining** Define channel-specific SEO ownership, canonical path rules and translation consistency.
- **Persistence** `persisted_field`, `relation`.
- **Dependencies** [KAT-011](#kat-011), [KAT-026](#kat-026)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-013

**Standardmerkmale** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Category assignment persists only a relation; there is no typed attribute definition or default link.
- **Remaining** Bind attribute definitions to eligible categories and define precedence.
- **Persistence** `relation`.
- **Dependencies** [MER-001](#mer-001), [MER-007](#mer-007)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-014

**Pflichtfelder für Artikel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Global schema constraints exist for standard saved fields only. Categories do not contribute required checks.
- **Remaining** Use category applicability policy and server-side validation with defined multi-category precedence.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [MER-008](#mer-008), [CF-016](shared-platform.md#cf-016)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-015

**Eigene Felder** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No extension metadata attaches to category records in Inventory.
- **Remaining** Reuse a scoped AP05 custom-field schema with category target and governance.
- **Persistence** `relation`, `configuration`.
- **Dependencies** [CF-001](shared-platform.md#cf-001)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-016

**Sichtbarkeit je Verkaufskanal** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Internal category membership never connects to channel IDs or publication state.
- **Remaining** Store a destination-specific visibility rule and public consumer projection.
- **Persistence** `configuration`, `external_mapping`.
- **Dependencies** [KAT-025](#kat-025), [EC-001](shared-platform.md#ec-001)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-017

**Sichtbarkeit je Kundengruppe** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM and Sales have parties and roles, not a category-to-buyer-group visibility permission.
- **Remaining** Define buyer dimension, policy enforcement and cache invalidation explicitly.
- **Persistence** `configuration`, `relation`.
- **Dependencies** crm, ecommerce
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-018

**Kategorienrabatte** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Sales line prices are caller-supplied; Finance categories classify accounting. No category price rule exists.
- **Remaining** Delegate discount evaluation and precedence to AP03 without modifying historical snapshots.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [PRE-023](partners-pricing.md#pre-023), sales
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-019

**Standardsteuerklasse** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Inventory category-tax mapping; Sales rate snapshots are entered per line.
- **Remaining** Reference the agreed tax class and resolve category-default precedence outside issued history.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [ART-016](#art-016), finance
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-020

**Standardversandklasse** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No Inventory-to-Logistics shipping class relation. Position category is independent of shipping.
- **Remaining** Define a scoped class and inheritance contract with Logistics.
- **Persistence** `configuration`, `relation`.
- **Dependencies** logistics
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-021

**Standardlager** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Location filter is text from positions; no category-warehouse relationship exists.
- **Remaining** Await a stable stock location dimension and choose validation for per-site defaults.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [LAG-001](stock-logistics.md#lag-001)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-022

**Standardlieferant** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** A role-qualified supplier is available to CRM consumers, but no category default sourcing relation exists.
- **Remaining** Define sourcing ownership and project-scoped category default resolution.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [BEZ-001](partners-pricing.md#bez-001), purchasing
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-023

**Standardprovision** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Representatives is a planned catalog entry. Category offers no commission default reference.
- **Remaining** Resolve commission policy through versioned Sales/Finance event inputs in AP07.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [PRO-007](shared-platform.md#pro-007)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-024

**Vererbung von Einstellungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Tree traversal controls filter descendants, not inherited settings.
- **Remaining** Define inheritance precedence, overrides and cycle-safe checks for each setting family.
- **Persistence** `configuration`, `computed`.
- **Dependencies** [KAT-004](#kat-004), [KAT-013](#kat-013)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-025

**Externe Kategorie-IDs** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory Category only has its internal UUID and no external source key.
- **Remaining** Namespace stable external IDs by connection/channel without mutating internal UUID.
- **Persistence** `external_mapping`.
- **Dependencies** [EC-011](shared-platform.md#ec-011)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-026

**Mapping zu Shop-Kategorien** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Internal category assignments expose no shop adapter or path mapping.
- **Remaining** Define explicit publishable external category mapping and reconciliation state.
- **Persistence** `external_mapping`, `relation`.
- **Dependencies** [KAT-025](#kat-025), ecommerce
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-027

**Mapping zu Amazon-/eBay-Kategorien** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Neither marketplace categories nor channel-specific category trees are registered.
- **Remaining** Leave marketplace metadata to typed connector mappings before any publish action.
- **Persistence** `external_mapping`, `relation`.
- **Dependencies** [KAT-025](#kat-025), ecommerce
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-028

**Dynamische Kategorien anhand von Regeln** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Filters use fixed IDs, text and scope; categories have no rule expression or generation state.
- **Remaining** Decide dynamic rule semantics, preview and determinism or whether this belongs in saved views.
- **Persistence** `configuration`, `process_ui`.
- **Dependencies** [KAT-004](#kat-004), [UX-003](shared-platform.md#ux-003)
- **Evidence profile** [Category extensions, defaults and channels](#inv-category-gaps).

### KAT-029

**Kategorien verschieben und duplizieren** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** CategoryDialog and PATCH can move and guard ancestors. No duplicate command or clone policy exists; tests cover move only.
- **Remaining** Decide shallow/deep clone semantics for assignments, defaults and channel mappings.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [KAT-004](#kat-004), [KAT-024](#kat-024)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-030

**Artikel per Drag-and-drop zuordnen** · AP01 · P1

- Database `implemented` · Backend / API `implemented` · Frontend `missing` · Tests `missing`.
- **Observed** The existing scoped junction and versioned PATCH can save assignments, including from the checkbox form.
- **Remaining** Add optional drag-and-drop with a keyboard equivalent and conflict handling; acceptance must exercise gesture and persistence.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [ART-009](#art-009), [UX-005](shared-platform.md#ux-005)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

### KAT-031

**Trennung von Kategorie, Warengruppe, Merkmal und Tag** · AP01 · P1

- Database `partial` · Backend / API `partial` · Frontend `partial` · Tests `partial`.
- **Observed** Category and assignment have stable entities and a dedicated surface. Merchandise groups, typed attributes and item tags have no equivalent Inventory entities.
- **Remaining** Agree four distinct meanings and IDs. Ensure UI and filters can remain distinct without duplicating taxonomies.
- **Persistence** `relation`.
- **Dependencies** [ART-008](#art-008), [ART-019](#art-019), [MER-001](#mer-001)
- **Evidence profile** [Category hierarchy and item assignments](#inv-tree).

## HER

### HER-001

**Herstellername** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM names are for parties; Inventory has no manufacturer master to own its display name.
- **Remaining** Choose maker identity and name uniqueness policy within the tenancy scope.
- **Persistence** `persisted_field`.
- **Dependencies** [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-002

**Hersteller-ID** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Counterparty and company IDs exist with CRM semantics; no maker-specific stable identifier is registered.
- **Remaining** Use dedicated scoped identity or an explicit role binding to a shared party. Preserve a clear migration identity.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [ART-005](#art-005)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-003

**Adresse** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM company stores a name and a counterparty link, not a manufacturer address relation. Document addresses are historical snapshots.
- **Remaining** Agree reusable address data with typed roles and project boundary before attach/update.
- **Persistence** `relation`.
- **Dependencies** [ARC-004](shared-platform.md#arc-004), [ARC-002](shared-platform.md#arc-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-004

**Kontaktdaten** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CrmContact contains name and email under a CRM company. No manufacturer links or phone/contact roles are available in Inventory.
- **Remaining** Extend contact semantics by an optional shared reference and scope its use.
- **Persistence** `relation`.
- **Dependencies** [HER-002](#her-002), crm
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-005

**Website** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No manufacturer record or URL field in the linked Inventory DTOs.
- **Remaining** Add a scoped contact URL with protocol validation distinct from product channels.
- **Persistence** `persisted_field`.
- **Dependencies** [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-006

**Herstellerlogo** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CMS assets and Platform files exist independently; no maker logo attachment is present.
- **Remaining** Attach a file via a scoped manufacturer relation with visibility and release rules.
- **Persistence** `relation`.
- **Dependencies** [HER-002](#her-002), [MED-011](#med-011)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-007

**Zugehörige Marken** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** No maker-to-brand association or separate brand identity exists.
- **Remaining** Agree own-brand and licensed-brand cardinality before implementing relation.
- **Persistence** `relation`.
- **Dependencies** [HER-017](#her-017)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-008

**Beschreibung** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Maker description has no distinct entity or editor surface.
- **Remaining** Add manufacturer copy and define internal/public use as part of master data.
- **Persistence** `persisted_field`.
- **Dependencies** [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-009

**Verantwortliche Person** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Signed-in project members are available, but no member owns a manufacturer record in Inventory.
- **Remaining** Link an eligible in-scope member with reassignment rules distinct from contacts.
- **Persistence** `relation`.
- **Dependencies** [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-010

**Supportkontakt** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Neither manufacturer support role nor link to a named contact exists. Support inbox membership has a separate purpose.
- **Remaining** Bind a typed support contact to its maker and respect the owning record's access.
- **Persistence** `relation`.
- **Dependencies** [HER-004](#her-004), support
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-011

**Garantiebedingungen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** CRM documents and Logistics returns exist. There is no maker-to-warranty policy or effective-date rule.
- **Remaining** Separate policy metadata from claims, attach current policy and preserve applicable historical terms.
- **Persistence** `configuration`, `relation`.
- **Dependencies** [ARTX-002](#artx-002), [MED-009](#med-009)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-012

**Herstellerdokumente** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Versioned CRM client documents have no maker attachment scope.
- **Remaining** Reuse Platform files with an explicit document kind and manufacturer relation.
- **Persistence** `relation`.
- **Dependencies** [HER-002](#her-002), [MED-013](#med-013)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-013

**Zugeordnete Artikel** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Inventory list has no maker filter, and the article master carries no maker relation.
- **Remaining** Add indexed, scoped inverse lookup from maker to same-project article IDs.
- **Persistence** `relation`, `process_ui`.
- **Dependencies** [ART-005](#art-005)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-014

**Zugeordnete Lieferanten** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Party supplier role can exist. It does not record approved supplier-to-manufacturer associations.
- **Remaining** Agree sourcing ownership and link maker to permitted sourcing party where needed.
- **Persistence** `relation`.
- **Dependencies** [BEZ-001](partners-pricing.md#bez-001), [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-015

**Ersatzteilinformationen** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** Stock record and Logistics return include no manufacturer spare-part availability or source cross-reference.
- **Remaining** Combine typed spare-part relationships with an optional maker source reference.
- **Persistence** `relation`.
- **Dependencies** [REL-007](#rel-007), [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-016

**Herstellerstatistik** · AP01 · P2

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** BI has Finance reports but no item-maker source dimension or manufacturer aggregation endpoint.
- **Remaining** Derive statistics using scoped maker-to-item relationships and approved sales/stock facts.
- **Persistence** `computed`, `process_ui`.
- **Dependencies** [HER-013](#her-013), business-intelligence
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

### HER-017

**Eigenständiger Markenstamm (Name, ID, Herstellerzuordnung)** · AP01 · P1

- Database `missing` · Backend / API `missing` · Frontend `missing` · Tests `missing`.
- **Observed** The codebase has marketing branding but no ERP brand master linked to maker and articles.
- **Remaining** Create identity and retain manufacturer relationship separately from a vendor's name.
- **Persistence** `relation`, `persisted_field`.
- **Dependencies** [ART-007](#art-007), [HER-002](#her-002)
- **Evidence profile** [Manufacturer and brand versus partner identity](#inv-maker).

## Evidence profiles

### inv-identity

**Article identity and versioned master-data edit**

- **Database** packages/db/prisma/schema.prisma (InventoryArticle, FinanceStockItem) and packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql (text GTIN check, project+workspace composite FK, project SKU index, caller-scoped legacy insert, FORCE RLS). A SKU+location constraint exists on positions. A historical position gets its own article UUID.
- **Backend / API** apps/api/src/modules/inventory/routes.ts (GET/POST articles, GET/PATCH articles/:id), article-schemas.ts (strict createArticleInput, patchArticleInput, eanInput), articles.ts (articleFor, createArticle, patchArticle). http.ts/inModule resolves the permission and gate.ts/assertModuleEnabled checks Inventory. Names are copied to the legacy position label within the versioned transaction.
- **Frontend** apps/web/src/modules/inventory/setup-dialogs.tsx (CreateArticleDialog), article-details.tsx (ArticleMasterFields), article-drafts.ts (useInventoryArticleDraft), inventory.tsx and article-view.tsx. SKU and unit are read-only after creation. EAN can be edited, searched, shown as a column and cleared.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts (persists identity and a leading-zero GTIN and applies a versioned partial patch; sorts the authorized complete result; keeps project isolation), scripts/test-inventory-migration.ts (legacy insert and unchanged balances/IDs). apps/web/tests/inventory-articles.spec.ts (edits persisted articles, preserves drafts on failure and resolves concurrent changes) and apps/web/tests/inventory-article-detail.spec.ts (shared draft and return) cover the visible flow. See execution ledger in the gap analysis.
- **Scope** Inventory registration, project-scoped READ/WRITE, edit checks, strict DTOs, response fields and both editor surfaces were inspected. The legacy /finance/sales/items alias is governed by Inventory and creates a stock position, not additional master fields.

### inv-fields

**Other article fields and lifecycle**

- **Database** packages/db/prisma/schema.prisma InventoryArticle persists id, workspaceId, projectId, sku, name, unit, ean and version. FinanceStockItem persists position and label data. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql adds these same identity and category capabilities.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts (strict create/patch DTOs) and articles.ts (identity select), routes.ts (list/detail/mutation surface). article-list.ts searches only SKU, name and EAN. service.ts movements reasons describe transactions, not the article master.
- **Frontend** apps/web/src/modules/inventory/setup-dialogs.tsx, article-details.tsx (ArticleMasterFields, Overview, ArticleSections), article-view.tsx and api.ts expose the declared contract. No adjacent article-master input or section for the audited field exists.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts, apps/web/tests/inventory-articles.spec.ts and apps/web/tests/inventory-article-detail.spec.ts cover supported identity, category and stock edit contracts. No matching field or lifecycle assertions for the listed gaps were located in these suites.
- **Scope** Inventory registration, project-scoped READ/WRITE, edit checks, strict DTOs, response fields and both editor surfaces were inspected. The legacy /finance/sales/items alias is governed by Inventory and creates a stock position, not additional master fields. CRM, Sales, CMS and Finance equivalents are treated as additional evidence only where explicitly cited.

### inv-text

**Inventory descriptions and semantic ownership**

- **Database** packages/db/prisma/schema.prisma InventoryArticle has no description/localization entity. CmsEntry, CmsDraft, CmsRevision and CmsAsset store website editorial content. FinanceSaleOffer and FinanceIssuedInvoice have independent document snapshots.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts (article payload) excludes description/locale/SEO. apps/api/src/modules/cms/types/registry.ts (editorial types) and tools.ts (cms_draft_create) are scoped to sites/content. apps/api/src/modules/seo/tools.ts analyzes sites and articles, with no Inventory publication or catalog text link.
- **Frontend** apps/web/src/modules/inventory/article-view.tsx and article-details.tsx omit Media & text in the current editor. apps/web/src/modules/cms/editor/ is a separate content workflow.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts and apps/web/tests/inventory-article-detail.spec.ts assert only current article identity/category/stock fields. CMS tests, even when present, are out of scope for an Inventory text binding. Searched Inventory route/schema/editor for terms text, locale, description, SEO and channel.
- **Scope** Inventory owns item-specific canonical text. Commerce needs controlled channel projections. CMS and SEO documents and aliases do not carry InventoryArticle.id.

### inv-sales-text

**Sales line descriptions and snapshots**

- **Database** packages/db/prisma/schema.prisma FinanceSaleOffer.snapshot, FinanceSaleLine.description and FinanceIssuedInvoice.snapshot preserve issued text. InventoryArticle provides only name and no dedicated Sales description.
- **Backend / API** apps/api/src/modules/sales/service.ts (offerSnapshot, createOffer, delivery to issue snapshot copying) accepts and preserves a supplied line description behind Sales. It does not retrieve the requested article description from Inventory. apps/api/src/modules/inventory/article-schemas.ts limits the master payload.
- **Frontend** apps/web/src/modules/sales/sales.tsx creates pilot line text independently of apps/web/src/modules/inventory/article-details.tsx. The article editor has no target text field.
- **Tests** apps/api/tests/sales-operations.integration.test.ts (EUR B2B, USD B2C partial-delivery issuance) was exercised for snapshots and financial outcomes, not defaulting Inventory description fields.
- **Scope** Sales retains historical text. Inventory supplies defaults through an optional read reference after the text model is agreed.

### inv-tree

**Category hierarchy and item assignments**

- **Database** packages/db/prisma/schema.prisma InventoryCategory and InventoryArticleCategory; packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql composite scoped parent and assignment FKs, self-cycle check, scoped junction PK and bounded sort in API. The database permits a parent graph and no primary-category flag.
- **Backend / API** apps/api/src/modules/inventory/articles.ts (validateParent, createCategory, patchCategory, patchArticle), article-list.ts (recursive SQL and distinct matches), article-schemas.ts (unique scoped categoryIds up to 500; sortOrder 0–10,000), routes.ts (read through article listing and category write endpoints). Scoped writes take project advisory transaction locks in packages/db/src/index.ts.
- **Frontend** apps/web/src/modules/inventory/category-navigation.tsx (categoryTree, categoryParentOptions), setup-dialogs.tsx (CategoryDialog), article-details.tsx (CategoryForm), inventory.tsx plus article-view.tsx share draft and assignment behavior.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts (filters search and locations before distinct recursive category counts and paging; keeps project isolation); apps/web/tests/inventory-articles.spec.ts (edits persisted articles), apps/web/tests/inventory-article-detail.spec.ts (shared category assignment and navigation). See execution ledger. Tested depth is the fixture hierarchy.
- **Scope** Inventory owns internal category taxonomy and assignments. CMS terms and financial categories do not share these IDs.

### inv-category-gaps

**Category extensions, defaults and channels**

- **Database** packages/db/prisma/schema.prisma InventoryCategory is scoped to id/name/parentId/sortOrder and InventoryArticleCategory is a plain junction. FinanceCategory and CmsTaxonomyTerm have their own owners and scope. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql does not add rules, localized fields or an external key.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts (createCategoryInput, patchCategoryInput), articles.ts (categoryView, patchCategory, article assignment) and article-list.ts (recursive exact IDs); no category default resolution or channel adapter is bound by the Inventory manifest.
- **Frontend** apps/web/src/modules/inventory/setup-dialogs.tsx (CategoryDialog), category-navigation.tsx and article-details.tsx (CategoryForm) cover static hierarchy and assignments only.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts covers recursive direct/descendant counts, scope and moving a node. No test cases found for the listed category extensions in apps/api/tests/inventory-articles.integration.test.ts, apps/web/tests/inventory-articles.spec.ts or apps/web/tests/inventory-article-detail.spec.ts.
- **Scope** Finance, CRM, Logistics and CMS have separate semantics. Channel mappings need an explicit Commerce boundary. No runtime purchasing, WMS or BI module key exists at this baseline.

### inv-maker

**Manufacturer and brand versus partner identity**

- **Database** packages/db/prisma/schema.prisma InventoryArticle, FinanceCounterparty, CrmCompany and CrmContact. CRM provides scoped name, role-qualified counterparties, lookup by internal/external identity and named email contacts. There is no manufacturer/brand entity or scoped product relation. FinanceCounterparty.roles is separate from manufacturing relationships.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts (identity fields) omit maker and brand. apps/api/src/modules/crm/routes.ts and apps/api/src/modules/crm/counterparties.ts and client-records.ts serve partner and counterparty operations. These paths do not associate a manufacturer or brand with a stock-bearing article.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx (ArticleMasterFields) and setup-dialogs.tsx/CreateArticleDialog do not expose these roles. CRM client tools remain on their own module workspace.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts checks Inventory identity; apps/api/tests/sales-operations.integration.test.ts covers independent CRM roles and bounded references. Those checks do not prove maker-specific behavior. No Inventory manufacturer/brand case was located.
- **Scope** Consider a lightweight manufacturer record with optional shared party/contact links. A brand has its own identity and lifecycle. Supplier, manufacturer, brand and responsible member are distinct.

### inv-variants

**Item attributes and sellable variants**

- **Database** packages/db/prisma/schema.prisma InventoryArticle has neither attribute schema nor item-to-item ancestry. FinanceStockItem.variant is an existing position display label, populated with InventoryArticle.name in apps/api/src/modules/inventory/articles.ts; each position has articleId and legacy sku/unit match constraints.
- **Backend / API** apps/api/src/modules/inventory/article-schemas.ts and articles.ts implement flat identity and createPosition, no parent, typed option model, inheritance or combination endpoint. The independent Sales pricing and CMS media contracts do not expose variant inheritance.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx (ArticleMasterFields, Positions), article-view.tsx and setup-dialogs.tsx cover fields and locations; no configuration/generator or variant editor surface.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts cases for identity/GTIN/category and stock cover only single-article records. scripts/test-inventory-migration.ts demonstrates that two positions with the same SKU are not inferred to be siblings or one master.
- **Scope** Use explicit sellable child identity and typed attribute definitions. Link categories to applicability rules. Do not equate the legacy variant label or free-form stock location with variants.

### inv-relations

**Item-to-item relations, trade sets and production**

- **Database** packages/db/prisma/schema.prisma InventoryArticleCategory links categories and Inventory-linked FinanceStockItem binds one article per position. There is no item-to-item typed relation, kit component quantity or production BOM table at this baseline.
- **Backend / API** apps/api/src/modules/inventory/articles.ts and service.ts return one article and compute a position delta; no relation traversal, kit allocation/generation or recursive component cost. apps/api/src/modules/sales/service.ts handles independent line items and reservations, not component expansion.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx sections expose category and stock interactions with no item relations or kit UI. No production module view contribution exists in apps/web/src/modules/registry.ts.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts and apps/api/tests/sales-operations.integration.test.ts verify ordinary item positions and concurrent reservations. No set graph or kit allocation case located.
- **Scope** Inventory should own trade bundles and item relationships. Production BOM/routing and revisions need an explicit, optional boundary. A set reads component availability at the stated location and pricing/cost context.

### inv-files

**Item attachments and reusable file capabilities**

- **Database** packages/db/prisma/schema.prisma File/FileBlob (scoped object and encrypted content), CmsAsset (files, localized alt/caption and derivatives), ClientDocumentVersion (versioned CRM attachment) and InventoryArticle (no file junction).
- **Backend / API** apps/api/src/modules/inventory/routes.ts registers no item files endpoint. apps/api/src/platform/files/routes.ts (registerFileRoutes, readMemberFile) and files.ts (storeFile, readFile) supply controlled file storage. CMS import and CRM version release remain owner-specific. docs/PLATFORM_FILES.md describes visibility, retention and module protections.
- **Frontend** apps/web/src/modules/inventory/article-view.tsx and article-details.tsx omit Media & text. apps/web/src/modules/cms/media.tsx is a separate media library, without Inventory item attachments.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts, apps/web/tests/inventory-articles.spec.ts, apps/web/tests/inventory-article-detail.spec.ts and Inventory registration contain no item-media behavior. Reusable file storage or CRM document tests are insufficient for an article binding/version/release test.
- **Scope** Inventory owns attachment semantics and access. Platform owns encrypted content; Commerce may consume an explicit public release. Inventory should remain usable with CMS disabled.

### inv-audit

**Article edit history**

- **Database** packages/db/prisma/schema.prisma AuditEvent captures actor, action, resourceId, metadata and time; InventoryArticle stores only the latest state and optimistic version. packages/db/prisma/migrations/202612010006_inventory_article_workspace/migration.sql establishes scoped tables and version, with no per-field snapshots.
- **Backend / API** apps/api/src/modules/inventory/articles.ts calls audit on create/update and records changed field names and a category flag. apps/api/src/platform/tenancy/ and platform audit services govern audit access. No full Inventory before/after revision resolver on inventory routes.
- **Frontend** apps/web/src/modules/inventory/article-details.tsx shows current data and conflict handling; movement history relates to positions. No item master diff/history tab.
- **Tests** apps/api/tests/inventory-articles.integration.test.ts (persists identity and a leading-zero GTIN and applies a versioned partial patch) exercises optimistic conflict and fresh state, not field history retrieval/reconstruction.
- **Scope** Keep governance metadata content-free. Domain revision/snapshot storage and retention must be chosen if article history needs actual previous values.

### inv-adjacent

**Article links to Finance, Service and declared extension points**

- **Database** packages/db/prisma/schema.prisma InventoryArticle has no warranty/account/custom-field fields. FinanceSaleLine.categoryId and FinanceInvoice finance categorization are document-level. FinanceReturnCase has delivery/line/position references, not a warranty case.
- **Backend / API** apps/api/src/modules/inventory/articles.ts has no finance/account, warranty or extension operations. apps/api/src/modules/logistics/service.ts handles origin-linked returns. packages/module-contracts/src/catalog.ts marks service as planned. CRM, Finance and Support expose their own contracts.
- **Frontend** apps/web/src/modules/inventory/article-view.tsx sections lack warranty, ledger default and custom field bindings. Logistics and Finance maintain separate UI surfaces.
- **Tests** apps/api/tests/customer-shipping.integration.test.ts (tracks delivery once, rejects stale regression, creates a second parcel and an origin-linked return) confirms the return subset. No article warranty/configuration/custom field assertion was located.
- **Scope** Capture stable article ID links and optional service/finance ownership while keeping inventory independent. A return remains logistics unless a service workflow is added.
