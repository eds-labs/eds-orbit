# AP02 requirement status matrix

The 157 IDs below match the supplied [manifest](orbit-erp-ap02/AP02-MANIFEST.json).
The four layers use the [catalog review states](README.md#implementation-status). Updated rows have AP02 evidence.
Rows without an AP02 implementation change retain their prior AP00 layers and evidence, with the remaining contract shown for review.
AP00 status is historical evidence. The package reports record checks run in this worktree.

| Layer | Verified | Implemented | Partial | Missing |
| --- | ---: | ---: | ---: | ---: |
| Database | 120 | 0 | 10 | 27 |
| Backend | 120 | 0 | 10 | 27 |
| Frontend | 119 | 0 | 11 | 27 |
| Tests | 119 | 0 | 11 | 27 |

## AP02.1 — Gemeinsamer Geschäftspartnerstamm

[Package evidence](ap02-1-partnerstamm.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-003 | Kundentyp (B2B/B2C) | verified | verified | verified | verified | The optional, versioned Sales B2B/B2C classification supplies the first offer default. Explicit choices and prior revisions take precedence. Existing profiles retain an unset value. |
| KUN-004 | Status | verified | verified | verified | verified | The native Sales role lifecycle remains independent of the canonical partner block. The CRM block prevents fresh offers, acceptance and first warehouse or direct purchase commitments, preserving exact retries and historical operations. |
| KUN-006 | Firmenname | verified | verified | verified | verified | The CRM rename retains the canonical partner ID and projects the new name in Sales, Purchasing and Inventory. Historical document values remain pinned. |
| KUN-011 | Anrede | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-012 | Titel | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-013 | Vorname | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-014 | Nachname | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-016 | Telefon | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-017 | Mobiltelefon | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-018 | E-Mail | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-019 | Bevorzugter Kontaktweg | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-020 | Hauptadresse | verified | verified | verified | verified | Sales projects only versioned CRM document-address choices for the exact customer. The main address supplies the initial billing fallback, and new transactions can explicitly select or suppress it. The offer pins its chosen values. |
| KUN-021 | Mehrere Rechnungsadressen | verified | verified | verified | verified | Sales can select individual CRM billing and shipping addresses with exact purpose and partner checks. The immutable offer retains the reviewed choices through native order and delivery, and the invoice renders its pinned billing address. Carrier labels keep their independent Logistics recipient input. |
| KUN-022 | Mehrere Lieferadressen | verified | verified | verified | verified | Sales can select individual CRM billing and shipping addresses with exact purpose and partner checks. The immutable offer retains the reviewed choices through native order and delivery, and the invoice renders its pinned billing address. Carrier labels keep their independent Logistics recipient input. |
| KUN-023 | Mehrere Ansprechpartner | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-024 | Name des Ansprechpartners | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-025 | Abteilung | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-026 | Position | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-027 | Kontaktdaten des Ansprechpartners | verified | verified | verified | verified | Each CRM-owned field round-trips through the native contact editor and API. Multiple contacts, sparse updates, channel validation and module audiences are verified. |
| KUN-070 | Lösch- und Sperrstatus | partial | partial | partial | partial | CRM blocking now prevents fresh native Sales and Purchasing commitments while preserving existing records and controlled fulfillment. Privacy purpose, retention, erasure and policy for other source modules remain open. |
| KUN-074 | Änderungshistorie | verified | verified | verified | verified | The CRM owner history combines allowlisted CRM and native Sales/Purchasing profile events for the exact current partner. Source authorization precedes pagination. Returned data is limited to event ID, operation and timestamp. |
| LIE-004 | Name | verified | verified | verified | verified | The CRM rename retains the canonical partner ID and projects the new name in Sales, Purchasing and Inventory. Historical document values remain pinned. |
| LIE-006 | Adressen | partial | partial | partial | partial | Warehouse purchase and supplier-return records preserve their exact CRM address snapshots under current source authorization. The return destination country must match the selected address. A Finance payable address and purchase-invoice handoff remain open. |
| LIE-008 | Ansprechpartner Vertrieb | verified | verified | verified | verified | Purchasing writers with current CRM access can select a contact in the relevant CRM supplier role. The exact minimal contact snapshot remains in a prepared warehouse draft and its issued order, disabled for unauthorized readers. Supplier dispatch remains a separate action. |
| LIE-009 | Ansprechpartner Innendienst | verified | verified | verified | verified | Purchasing writers with current CRM access can select a contact in the relevant CRM supplier role. The exact minimal contact snapshot remains in a prepared warehouse draft and its issued order, disabled for unauthorized readers. Supplier dispatch remains a separate action. |
| LIE-010 | Ansprechpartner Buchhaltung | verified | verified | verified | verified | Purchasing writers with current CRM access can select a contact in the relevant CRM supplier role. The exact minimal contact snapshot remains in a prepared warehouse draft and its issued order, disabled for unauthorized readers. Supplier dispatch remains a separate action. |
| LIE-011 | Ansprechpartner Support | verified | verified | verified | verified | Purchasing writers with current CRM access can select a contact in the relevant CRM supplier role. The exact minimal contact snapshot remains in a prepared warehouse draft and its issued order, disabled for unauthorized readers. Supplier dispatch remains a separate action. |

## AP02.2 — Kundenverwaltung

[Package evidence](ap02-2-kundenverwaltung.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-001 | Kundennummer | verified | verified | verified | verified | The existing project-local customer counter supports a versioned prefix and padding for new profiles. Existing canonical IDs and numbers are immutable. Explicit, scope-checked legacy aliases can be previewed and applied without renumbering, with collision and version protection. |
| KUN-002 | Debitorennummer | verified | verified | verified | verified | Finance manages distinct immutable debtor and creditor numbers on the same canonical project party. An owner may allocate a series number or register an explicit legacy number. Collision checks are project and role scoped. Native sales, purchasing and ledger IDs remain stable. |
| KUN-005 | Kunde seit | verified | verified | verified | verified | Sales profile edits round-trip with scoped identity and authorization, including ISO leap-day dating, trimmed optional text and an HTTP(S) website. |
| KUN-007 | Rechtsform | verified | verified | verified | verified | Sales profile edits round-trip with scoped identity and authorization, including ISO leap-day dating, trimmed optional text and an HTTP(S) website. |
| KUN-008 | Branche | verified | verified | verified | verified | Sales profile edits round-trip with scoped identity and authorization, including ISO leap-day dating, trimmed optional text and an HTTP(S) website. |
| KUN-009 | Website | verified | verified | verified | verified | Sales profile edits round-trip with scoped identity and authorization, including ISO leap-day dating, trimmed optional text and an HTTP(S) website. |
| KUN-010 | Handelsregisterdaten | verified | verified | verified | verified | The optional commercial register country, authority and number round-trip in the versioned customer profile with international country validation and no company-registration requirement for a person. |
| KUN-015 | Geburtsdatum (optional, Zweck und Rechtsgrundlage prüfen) | missing | missing | missing | missing | Confirm need, purpose, access and retention before adding optional birth date. |
| KUN-028 | USt-IdNr. | verified | verified | verified | verified | The protected canonical CRM partner record stores separate VAT and national tax identifiers with the issuing country. Explicit per-field edits, syntactic validation and current owner authorization apply for customer and supplier roles. Existing legacy taxId, tax rules and authority validation remain separate. |
| KUN-029 | Steuernummer | verified | verified | verified | verified | The protected canonical CRM partner record stores separate VAT and national tax identifiers with the issuing country. Explicit per-field edits, syntactic validation and current owner authorization apply for customer and supplier roles. Existing legacy taxId, tax rules and authority validation remain separate. |
| KUN-030 | Steuerkategorie | missing | missing | missing | missing | Define authorized tax classifications, versioned rule inputs and defaults without mutating issued snapshots. |
| KUN-031 | Steuerbefreiungsgrund | missing | missing | missing | missing | Persist validated reason and freeze it in documents where required; design different jurisdictions separately. |
| KUN-032 | Kundengruppe | verified | verified | verified | verified | Scoped unique groups, assignments, archived-group retention, project denial, UI management and filtering are covered. Pricing interpretation is a separate AP03 contract. |
| KUN-041 | Kreditlimit | missing | missing | missing | missing | Decide cap currency, effective dates, role and authorization of release/override. |
| KUN-042 | Kreditsperre | missing | missing | missing | missing | Define customer order gate with reason, concurrent exposure check, approvals and audit. |
| KUN-043 | Mahnstopp | missing | missing | missing | missing | Define reminder/hold workflow, reason, expiry and notification boundary. |
| KUN-044 | Bankverbindungen | missing | missing | missing | missing | No customer bank-account relation. Assess access and need before collecting sensitive banking data. |
| KUN-045 | SEPA-Mandate | missing | missing | missing | missing | Define separate mandate lifecycle, authority, version and revocation without widening access. |
| KUN-050 | Vertriebsmitarbeiter | verified | verified | verified | verified | Sales owners can assign one eligible scoped Sales member. Existing project and module roles determine eligibility and a revoked assignment hides the former name and ID. Assignment confers no permissions. |
| KUN-051 | Vertriebsgebiet | verified | verified | verified | verified | Sales owners manage a project-scoped territory directory with stable code, name and archive state. Sales editors can associate one eligible territory in the versioned customer profile. Existing assignments to archived territory remain visible. |
| KUN-068 | Einwilligungen | missing | missing | missing | missing | Design purpose, channel, consent evidence and revocation/access handling with applicable policy. |
| KUN-069 | Newsletterstatus | missing | missing | missing | missing | Define external source, subscription purpose, effective source of truth and opt-out sync. |
| STD-001 | Kundengruppen | verified | verified | verified | verified | Scoped unique groups, assignments, archived-group retention, project denial, UI management and filtering are covered. Pricing interpretation is a separate AP03 contract. |

## AP02.3 — Lieferantenverwaltung und Purchasing-Grenze

[Package evidence](ap02-3-lieferantenverwaltung.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| LIE-001 | Lieferantennummer | verified | verified | verified | verified | The existing project-local supplier counter supports the versioned format and immutable issuance. A privileged preview and explicit apply bind stable legacy numbers to exact supplier profiles without changing existing native references. |
| LIE-002 | Kreditorennummer | verified | verified | verified | verified | Finance manages distinct immutable debtor and creditor numbers on the same canonical project party. An owner may allocate a series number or register an explicit legacy number. Collision checks are project and role scoped. Native sales, purchasing and ledger IDs remain stable. |
| LIE-003 | Eigene Kundennummer beim Lieferanten | verified | verified | verified | verified | The native Purchasing profile preserves the exact own-customer reference with leading zeros across quick/full drafts and persisted reads. |
| LIE-005 | Rechtsform | verified | verified | verified | verified | Purchasing owns independent legal form and HTTP(S) website values, verified through native quick/full view, exact API reads, role and validation cases. |
| LIE-007 | Website | verified | verified | verified | verified | Purchasing owns independent legal form and HTTP(S) website values, verified through native quick/full view, exact API reads, role and validation cases. |
| LIE-012 | USt-IdNr. | verified | verified | verified | verified | The protected canonical CRM partner record stores separate VAT and national tax identifiers with the issuing country. Explicit per-field edits, syntactic validation and current owner authorization apply for customer and supplier roles. Existing legacy taxId, tax rules and authority validation remain separate. |
| LIE-013 | Steuerkategorie | missing | missing | missing | missing | Define supplier tax rules/defaults and freeze applied tax in procurement/finance documents. |
| LIE-018 | IBAN | missing | missing | missing | missing | Define protected supplier bank account relation, verified change workflow and audit, before collecting IBAN. |
| LIE-019 | BIC | missing | missing | missing | missing | Add optional verified BIC with relevant country/instrument constraints if required. |
| LIE-020 | Kontoinhaber | missing | missing | missing | missing | Persist account holder on verified supplier bank relation, restrict display and log only identifiers. |
| STD-002 | Lieferantengruppen | verified | verified | verified | verified | Buyer-side groups can be created, assigned, filtered and archived while keeping historical supplier assignments. Native quick/full browser and role tests passed. |

## AP02.4 — Zahlungs-, Liefer- und Konditionsstammdaten

[Package evidence](ap02-4-konditionen.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-033 | Preisliste | missing | missing | missing | missing | Add scoped customer/list relation and precedence resolution in AP03. |
| KUN-034 | Individueller Rabatt | missing | missing | missing | missing | Customer-specific discount rule, bounds, precedence, approval and snapshot are absent. |
| KUN-035 | Sonderpreise | missing | missing | missing | missing | Persist negotiated rule scope and period, define override precedence and snapshot. |
| KUN-036 | Zahlungsart | verified | verified | verified | verified | Sales can store a scoped Finance-owned method/term as the customer default. Offers pin effective versions, support explicit overrides and retain older selections through issuance. |
| KUN-037 | Zahlungsziel | verified | verified | verified | verified | Sales can store a scoped Finance-owned method/term as the customer default. Offers pin effective versions, support explicit overrides and retain older selections through issuance. |
| KUN-038 | Skonto | verified | verified | partial | partial | The pinned Sales discount is visible in the offer, issued order and invoice, including new immutable invoice PDFs. The Finance settlement rule for actual early payments remains open. |
| KUN-039 | Währung | verified | verified | verified | verified | A supported customer currency defaults only the first offer revision when omitted. Explicit choice and historical values persist without a conversion or inferred currency. |
| KUN-046 | Standardversandart | missing | missing | missing | missing | Bind an optional eligible service to the customer only after the logistics rule model is known. |
| KUN-047 | Lieferbedingungen | partial | partial | partial | partial | Sales can store an optional customer delivery-terms default and explicitly override or clear it in a native offer. Authorized Sales order and delivery readers see the frozen values. The shared approved terms and customer-facing logistics and Incoterms projections remain open. |
| KUN-048 | Versandhinweise | verified | verified | verified | verified | Sales editors can set and clear internal dispatch instructions as customer defaults or explicit offer choices. The saved offer carries a private immutable result for authorized Sales records of offers, orders and deliveries. Portal and unrelated module consumers receive no instruction text. |
| LIE-014 | Zahlungsziel | verified | verified | verified | verified | The versioned supplier profile stores an optional Finance payment term reference. Warehouse draft creation validates it for the pricing date, supports manual selection or none, and retains the Finance version and values in the draft and issued purchase order. Accounts payable remains Finance-owned. |
| LIE-015 | Skonto | partial | partial | partial | partial | Warehouse purchase drafts and issued orders display the saved Finance rate and qualifying number of days. Payable and tax adjustment, matching against the native purchase and exactly-once settlement remain open. |
| LIE-016 | Zahlungsart | verified | verified | verified | verified | The versioned supplier profile stores an optional Finance payment method reference. Warehouse drafts validate the method at the pricing date, support inheritance, explicit override or none, and retain the Finance code, name and version through issued-order history. Payment execution remains Finance-owned. |
| LIE-017 | Währung | verified | verified | verified | verified | The versioned supplier profile stores an optional purchase currency. A new warehouse draft uses the explicit currency first, then the supplier default, and resolves exact same-currency pricing. Drafts retain the applied currency and, for inheritance, the supplier version. |
| LIE-023 | Mindestbestellwert | verified | verified | verified | verified | The supplier profile sets the exact net minimum in a purchase currency. A server preview and both purchase release paths validate the discounted goods subtotal, the current supplier version and same-currency configuration. Below the threshold the order is held unless an explicit surcharge exception allows it. |
| LIE-024 | Mindermengenzuschlag | verified | verified | verified | verified | A fixed supplier-level surcharge applies once below the net minimum on warehouse and direct purchases. Separate fees do not count toward the threshold. Issued purchases retain the supplier version, minimum, applied surcharge, merchandise subtotal and final total. |
| LIE-025 | Frachtkosten | verified | verified | verified | verified | Purchasing configures one optional fixed net freight charge per supplier and purchase currency. A same-currency charge applies once on warehouse or direct order release and is retained in the issued order. |
| LIE-026 | Versandkostenfreie Bestellgrenze | verified | verified | verified | verified | Purchasing can waive freight from an exact discounted goods subtotal in the purchase currency. At the threshold or above, the order snapshot records the waiver and zero freight. Other charges do not contribute to eligible spend. |
| LIE-027 | Standardlieferzeit | verified | verified | verified | verified | Purchasing stores standard calendar days with explicit zero and unset. A source override takes precedence and both source workspaces identify supplier fallback. |
| LIE-028 | Liefertage | verified | verified | verified | verified | Purchasing owners manage recurring ISO delivery weekdays. Warehouse approval checks an explicit promised date, allows an acknowledged exception and retains the reviewed weekdays and exception in the issued order. An omitted date remains unspecified. |
| LIE-029 | Lieferbedingungen | verified | verified | verified | verified | Purchasing owners manage project delivery terms, including archive and version guards. Warehouse drafts use an eligible supplier default, an explicit override or none and preserve the reviewed text and version on the issued order. |
| LIE-030 | Dropshipping aktiv | verified | verified | verified | verified | An authorized Sales order is handed to Purchasing, released with an exact supplier quote and completed by Logistics as a native Sales delivery and supplier-tracked shipment. Independent rights, order locks and replay protect the workflow without warehouse stock or receipts. |
| LIE-031 | Dropshipping-Gebühren | verified | verified | verified | verified | Purchasing owners configure one exact net fee per supplier and direct order. The buyer reviews the fee, and the release pins the supplier version, fee, goods subtotal and same-currency net total. Retried or historical releases preserve their recorded terms. |
| LIE-032 | Erlaubte Lieferländer | verified | verified | verified | verified | The native Sales destination fixes the handoff country. Purchasing enforces active supplier and source country policy at release and Logistics rechecks that policy and Inventory country and transport rules at dispatch. |
| LIE-051 | Konditionsvereinbarungen | verified | verified | verified | verified | Purchasing owners manage a supplier terms link with inclusive dates on the exact approved Contracts revision. An authorized approval can explicitly pin the still-current and date-effective revision on a warehouse order. Historical display retains the saved revision under current source rights. |
| STD-006 | Zahlungsarten | verified | verified | verified | verified | Finance condition definitions, explicit Sales snapshots, scoped permissions and browser editing passed isolated verification. |
| STD-007 | Zahlungsbedingungen | verified | verified | verified | verified | Finance manages project-scoped versioned payment terms with calendar due days, discounts or qualified installment plans. Sales and Purchasing preserve selected installment definitions and Sales invoices show exact scheduled amounts and dates. Ledger allocations and payment execution retain their native behavior. |
| STD-016 | Incoterms | missing | missing | missing | missing | Agree coded version/term and named place, then carry them as a historical commercial snapshot to purchasing/sales. |

## AP02.5 — Bezugsquellen und Lieferantenartikel

[Package evidence](ap02-5-bezugsquellen.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| BEZ-001 | Mehrere Lieferanten pro Artikel | verified | verified | verified | verified | Both native workspaces list the same scoped article/supplier source. Leading zeros, exact links, paged reads, concurrent preference, archival and independent roles are verified. |
| BEZ-002 | Bevorzugter Lieferant | verified | verified | verified | verified | Both native workspaces list the same scoped article/supplier source. Leading zeros, exact links, paged reads, concurrent preference, archival and independent roles are verified. |
| BEZ-003 | Lieferantenartikelnummer | verified | verified | verified | verified | Both native workspaces list the same scoped article/supplier source. Leading zeros, exact links, paged reads, concurrent preference, archival and independent roles are verified. |
| BEZ-004 | Artikelbezeichnung beim Lieferanten | verified | verified | verified | verified | Both native workspaces list the same scoped article/supplier source. Leading zeros, exact links, paged reads, concurrent preference, archival and independent roles are verified. |
| BEZ-005 | Einkaufspreis je Lieferant | verified | verified | verified | verified | Each supplier source holds exact private net revisions in the selected ISO or supported four-letter currency. The order and comparison resolve the same currency and dated revision. |
| BEZ-006 | Einkaufswährung | verified | verified | verified | verified | Each supplier source holds exact private net revisions in the selected ISO or supported four-letter currency. The order and comparison resolve the same currency and dated revision. |
| BEZ-007 | Einkaufsstaffelpreise | verified | verified | verified | verified | One immutable Purchasing price revision has a base price and up to 20 strictly ascending quantity tiers. Browser and HTTP cover exact threshold selection and persisted history. |
| BEZ-008 | Mindestbestellmenge | verified | verified | verified | verified | An optional exact minimum in the purchase unit is checked by the quote resolver, draft, issuance and comparison. Inputs below the minimum are rejected. |
| BEZ-009 | Bestellintervall / Bestellvielfaches | verified | verified | verified | verified | The order quantity must be an exact multiple of the configured step from zero in the purchase unit. Purchase drafts and issue checks share the same rule, with no automatic rounding. |
| BEZ-010 | Verpackungseinheit | verified | verified | verified | verified | An optional supplier-source packaging preference uses the current article's purchase-role Inventory unit and exact ratio. Authorized price and draft forms prefer it. Issuance and receipts use the frozen ratio, with exact partial receipts and replay. |
| BEZ-011 | Lieferzeit | verified | verified | verified | verified | Optional calendar days apply to the individual source, with an explicit zero and a supplier-level fallback. Both source views use the same precedence. |
| BEZ-012 | Lieferantenbestand | verified | verified | verified | verified | Scoped supplier availability reports show exact quantities, including zero and missing, independently of internal Inventory. |
| BEZ-013 | Letzte Bestandsaktualisierung | verified | verified | verified | verified | The supplier report time, acceptance time, age and owner-configured expiry are verified through HTTP and browser flows. |
| BEZ-014 | Dropshipping möglich | verified | verified | verified | verified | An owner approves supplier destinations. An explicitly enabled source inherits or narrows those destinations. Authorized dropshipping price comparison rechecks scope, current approval and destination restrictions and identifies the approval versions. |
| BEZ-015 | Lieferanten-Produktlink | verified | verified | verified | verified | The owner maintains an optional HTTP(S) product URL with credential and scheme validation. Both native projections expose the exact safe link. |
| BEZ-016 | Gültigkeitszeitraum der Konditionen | verified | verified | verified | verified | Inclusive UTC start and optional end apply to one source, currency and purchase unit. Same-day revisions are ordered by version. Expiry never reactivates a superseded revision. |
| BEZ-017 | Historie der Einkaufspreise | verified | verified | verified | verified | Immutable price history stores the base net, dates, each tier and quantity limits. The browser reopens the exact revision and issued order snapshots retain their applied price. |
| BEZ-018 | Automatischer Lieferantenpreisvergleich | verified | verified | verified | verified | Purchasing compares equal article base quantities by exact net total within the requested currency, after authorized unit conversion, validity and quantity checks. Supplier stock freshness is shown separately. |
| LIE-021 | Einkaufspreisliste | verified | verified | verified | verified | Supplier-specific price list editions publish atomic sets of scoped native price revisions. Prior editions link their exact price records. A new edition retains other source schedules, with same-currency edition history and optimistic publishing. |
| LIE-022 | Rabattstaffeln | verified | verified | verified | verified | An exact percentage quantity schedule applies to the revision's base net. A qualifying absolute net tier takes precedence. Quotes, comparisons and issued snapshots share one tested calculation with no stacking. |
| LIE-033 | Zugeordnete Artikel | verified | verified | verified | verified | Both native workspaces list the same scoped article/supplier source. Leading zeros, exact links, paged reads, concurrent preference, archival and independent roles are verified. |
| LIE-050 | Preislisten | verified | verified | verified | verified | Supplier-specific price list editions publish atomic sets of scoped native price revisions. Prior editions link their exact price records. A new edition retains other source schedules, with same-currency edition history and optimistic publishing. |

## AP02.6 — Beschaffungsprozesse

[Package evidence](ap02-6-beschaffung.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| BEZ-019 | Lieferantenbestellungen zum Artikel | verified | verified | verified | verified | Scoped order history supports the concrete article ID and frozen article text. Inventory and the order workspace link the real article and purchase orders. |
| LIE-043 | Offene Bestellungen | verified | verified | verified | verified | Numbered orders with outstanding quantities, supplier/article/date/status filters, pagination, personal columns and quick/full workspace. |
| LIE-044 | Abgeschlossene Bestellungen | verified | verified | verified | verified | Full receipts lead to completed; owner cancellation closes the remaining normal quantities and retains posted history. |
| LIE-045 | Lieferungen | verified | verified | verified | verified | Goods receipts attach to approved lines and real stock movements. Validated by exact partial receipt, replay, no duplicate and rollback cases. |
| LIE-046 | Ausstehende Mengen | verified | verified | verified | verified | Exact remaining normal and replacement quantities are derived from immutable scoped events. Cancellation never touches stock. |
| LIE-047 | Lieferantenretouren | verified | verified | verified | verified | Scoped returns cite an original normal receipt line and withdraw from its real position, preserving reservations and rejecting over-return. |
| LIE-048 | Ersatzlieferungen | verified | verified | verified | verified | Owner-approved replacements are capped by the return and accept independently bounded partial stock receipts. |

## AP02.7 — Lieferantendaten und Schnittstellen

[Package evidence](ap02-7-lieferantendaten.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| LIE-034 | API-Anbindung | partial | partial | partial | partial | Versioned local API response fixtures are run by the native Purchasing scheduler and worker. Concrete provider API and live connectivity remain open. |
| LIE-035 | CSV-Import | verified | verified | verified | verified | Bounded local CSV preview, exact price preparation, explicit approval and native application verified through real HTTP and Chromium flows. |
| LIE-036 | XML-Import | verified | verified | verified | verified | The bounded local XML supplierData/row profile previews and prepares price changes that use the native approval and idempotent application. The same supported XML profile supplies stock through the scoped worker. |
| LIE-037 | FTP/SFTP | partial | partial | partial | partial | Versioned local SFTP fixtures exercise download, temporary failure and terminal refusal under the existing scoped scheduler. Real connection and authentication remain open. |
| LIE-038 | EDI | partial | partial | partial | partial | Versioned local EDI delivery fixtures ingest normalized CSV or XML bytes through the native worker. Concrete message profiles and transport remain open. |
| LIE-039 | Automatischer Import von Lieferantenpreislisten | partial | partial | partial | partial | Direct and simulated API/SFTP/EDI fixtures prepare scoped price packages with exact payload deduplication, separate approval and native application. Live fetch remains open. |
| LIE-040 | Automatische Bestandsaktualisierung | partial | partial | partial | partial | Separate external stock records, freshness, ordering and automatic CSV/XML ingestion are verified with local transport fixtures. Live supplier connectivity remains open. |
| LIE-041 | Feldzuordnung und Artikelabgleich nach EAN / Lieferantenartikelnummer | verified | verified | verified | verified | A versioned local CSV/XML mapping resolves exact supplier SKU and GTIN, including leading zeroes, and rejects ambiguous or mismatched identities before approval. Provider-specific profiles are tracked with external adapters. |
| LIE-042 | Prüfung und Freigabe von Preisänderungen | verified | verified | verified | verified | An owner can approve or reject the exact staged price diff. The approved batch is applied once with stale-version checks, existing price-history writes and rollback on failure. |

## AP02.8 — Geschäftspartnerakte und Integrationen

[Package evidence](ap02-8-partnerakte.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-040 | Offene Posten | verified | verified | verified | verified | The partner record exposes native Finance open documents and exact current balances, separated by currency with credit and void handling. Portfolio totals and historical balance cutoffs remain open. |
| KUN-049 | Vertreter | missing | missing | missing | missing | AP07 must supply an authorized, effective-dated Representatives-to-partner assignment. Work and Sales memberships do not supply that relationship. |
| KUN-052 | Gesprächsnotizen | verified | verified | verified | verified | CRM owns dated conversation and separate customer/supplier internal notes. Explicit audiences, redaction by author or CRM owner, body-free audit, exact project/partner scope, retention and native browser workflows are verified. |
| KUN-053 | E-Mails | partial | partial | partial | partial | Webmail supports mailbox grants and sessions. A permission-checked stable message linkage and exact source open across mailbox item changes remain required. |
| KUN-054 | Aufgaben | verified | verified | verified | verified | Explicit Work task associations preserve Work ownership. Project-visible rows require current independent CRM and Work roles. The linked native task detail rechecks access. |
| KUN-055 | Termine | verified | verified | verified | verified | The organizer explicitly associates a native calendar session. Current participants alone see it in the paginated CRM history. Exact source access and the generic link layer enforce the audience. |
| KUN-056 | Angebote | verified | verified | verified | verified | Native Sales offers are paginated by partner, open their exact protected Sales details and keep document snapshots with Sales. |
| KUN-057 | Aufträge | verified | verified | verified | verified | Native Sales orders are paginated by partner and open exact scoped order and document references. |
| KUN-058 | Rechnungen | verified | verified | verified | verified | Sales-issued invoices open their exact protected native record and PDF. Posted Finance invoices and their balances retain independent Finance authorization. |
| KUN-059 | Lieferscheine | verified | verified | verified | verified | Native delivery notes open the exact Sales record with tenant- and order-scoped positions. Private and invalid references are excluded. |
| KUN-060 | Gutschriften | verified | verified | verified | verified | Finance owns linked and standalone posted credit notes, source links, exact balances and corrections. Sales issuance and accounting postings keep their independent contracts. |
| KUN-061 | Tickets | verified | verified | verified | verified | Explicit Support ticket associations use the native link service. Partner history and management enforce independent CRM and Support permissions. The exact Support detail rechecks access. |
| KUN-062 | Reparaturen | missing | missing | missing | missing | AP07 Service must own repair records, their source roles and partner, product and serial references. |
| KUN-063 | Garantiefälle | missing | missing | missing | missing | AP07 Service must own warranty cases and versioned policy, originating order/item and repair links. |
| KUN-064 | Retouren | verified | verified | verified | verified | Authorized native Logistics returns have scoped history, verified outbound origin, bounded tracking and a protected source detail route. |
| KUN-065 | Externe Kunden-IDs | verified | verified | verified | verified | Commerce-owned scoped identities and platform accounts are projected into the CRM and Sales customer record. |
| KUN-066 | Verkaufskanäle | verified | verified | verified | verified | The customer record lists distinct channels proven by that customer’s securely linked native orders. |
| KUN-067 | Bestellhistorie | verified | verified | verified | verified | Commerce origin, number and channel enrich the existing native order from draft through release, with server-side filters and exact Sales detail. |
| KUN-071 | Eigene Felder | missing | missing | missing | missing | AP05 must supply typed partner field definitions, authorized values, validation and lifecycle. |
| KUN-072 | Tags | missing | missing | missing | missing | Use the existing ERP taxonomy after a scoped AP05 partner-domain policy and typed assignment are approved. |
| KUN-073 | Interne Hinweise | verified | verified | verified | verified | CRM owns dated conversation and separate customer/supplier internal notes. Explicit audiences, redaction by author or CRM owner, body-free audit, exact project/partner scope, retention and native browser workflows are verified. |
| KUN-075 | Umsätze | verified | verified | verified | verified | The partner record reports posted Finance net document turnover by inclusive booking period and native currency, with standalone and linked credits, date-specific reversals and zero-versus-empty handling. Native Sales handoff is counted once. |
| KUN-076 | Zahlungshistorie | verified | verified | verified | verified | The native Finance view pages only this partner's posted and voided invoice allocations with exact currency and a protected invoice detail link. |
| LIE-049 | Verträge | verified | verified | verified | verified | Native supplier and customer contracts appear through the scoped CRM company link. The Contracts reader predicate applies before pagination and is checked again by the exact source detail. |
| LIE-052 | Lieferzuverlässigkeit | verified | verified | verified | verified | Punctuality compares the promised UTC date to original complete receipt quantities. Undated and cancelled orders are excluded. No eligible orders yields no percentage. |
| LIE-053 | Qualität | missing | missing | missing | missing | Native Quality checks need approved linkage to supplier/order/receipt or item and a defined pass-rate denominator. Returns alone do not measure supplier quality. |
| LIE-054 | Preisentwicklung | verified | verified | verified | verified | AP02.5 immutable source prices are paged at supplier level and open exact native revisions. Currency, unit, conversion ratio and validity date stay visible. |
| LIE-055 | Eigene Felder | missing | missing | missing | missing | AP05 must supply typed partner field definitions, authorized values, validation and lifecycle. |
| LIE-056 | Tags | missing | missing | missing | missing | Use the existing ERP taxonomy after a scoped AP05 partner-domain policy and typed assignment are approved. |
| LIE-057 | Interne Notizen | verified | verified | verified | verified | CRM owns dated conversation and separate customer/supplier internal notes. Explicit audiences, redaction by author or CRM owner, body-free audit, exact project/partner scope, retention and native browser workflows are verified. |

Each row's original references and any AP02 update are preserved in [implementation-status.json](implementation-status.json).


## Later Sales pricing delivery

The AP02 rows above preserve the AP02 evidence snapshot. Native AP03 and ERP
PR01 cover KUN-032–035 via the Sales price book and customer workspace. See the
[ERP PR01 traceability](../../REQUIREMENTS_TRACEABILITY.md#erp-pr01-sales-price-management-local)
and [acceptance record](../Orbit_ERP_Preismanagement/PR/PR01_ACCEPTANCE.md).
