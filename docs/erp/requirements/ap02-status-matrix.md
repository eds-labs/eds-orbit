# AP02 requirement status matrix

The 157 IDs below match the supplied [manifest](orbit-erp-ap02/AP02-MANIFEST.json).
The four layers use the [catalog review states](README.md#implementation-status). Updated rows have AP02 evidence.
Rows without an AP02 implementation change retain their prior AP00 layers and evidence, with the remaining contract shown for review.
AP00 status is historical evidence. The package reports record checks run in this worktree.

| Layer | Verified | Implemented | Partial | Missing |
| --- | ---: | ---: | ---: | ---: |
| Database | 28 | 18 | 47 | 64 |
| Backend | 27 | 14 | 52 | 64 |
| Frontend | 21 | 20 | 49 | 67 |
| Tests | 20 | 0 | 70 | 67 |

## AP02.1 — Gemeinsamer Geschäftspartnerstamm

[Package evidence](ap02-1-partnerstamm.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-003 | Kundentyp (B2B/B2C) | partial | partial | partial | partial | CRM company/person identity is editable. Sales profile classification defaults and explicit transaction behavior remain open. |
| KUN-004 | Status | partial | partial | partial | partial | The Sales profile has an independent active state. New Sales order policy and legacy taxonomy integration remain open. |
| KUN-006 | Firmenname | verified | verified | implemented | partial | Canonical name is versioned and editable in CRM. Supplier and Sales read shared identity. Direct rendered rename and every historical consumer were not separately exercised. |
| KUN-011 | Anrede | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-012 | Titel | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-013 | Vorname | verified | verified | implemented | partial | A scoped contact case persisted the given name, mobile and preferred channel. Browser contact edits and authorized consumer behavior remain open. |
| KUN-014 | Nachname | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-016 | Telefon | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-017 | Mobiltelefon | verified | verified | implemented | partial | A scoped contact case persisted the given name, mobile and preferred channel. Browser contact edits and authorized consumer behavior remain open. |
| KUN-018 | E-Mail | implemented | implemented | implemented | partial | CRM maintains independent scoped, named contact rows with email, phone and mobile. Shared manufacturer boundaries were exercised; Sales/Purchasing projections remain open. |
| KUN-019 | Bevorzugter Kontaktweg | verified | verified | implemented | partial | A scoped contact case persisted the given name, mobile and preferred channel. Browser contact edits and authorized consumer behavior remain open. |
| KUN-020 | Hauptadresse | partial | partial | partial | partial | CRM supports typed reusable addresses and atomic defaults; authorized purchasing and document address defaults remain open. |
| KUN-021 | Mehrere Rechnungsadressen | partial | partial | partial | partial | CRM supports typed reusable addresses and atomic defaults; authorized purchasing and document address defaults remain open. |
| KUN-022 | Mehrere Lieferadressen | partial | partial | partial | partial | Delivery address create/save was exercised through the quick and full CRM views. Logistics and Sales delivery address projections and snapshots remain open. |
| KUN-023 | Mehrere Ansprechpartner | implemented | implemented | implemented | partial | CRM maintains independent scoped, named contact rows with email, phone and mobile. Shared manufacturer boundaries were exercised; Sales/Purchasing projections remain open. |
| KUN-024 | Name des Ansprechpartners | implemented | implemented | implemented | partial | CRM maintains independent scoped, named contact rows with email, phone and mobile. Shared manufacturer boundaries were exercised; Sales/Purchasing projections remain open. |
| KUN-025 | Abteilung | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-026 | Position | implemented | implemented | implemented | partial | The CRM-audience contact editor persists separate typed values. The contact-path safety regression passed; field-specific browser tests and optional Sales/Purchasing projections remain open. |
| KUN-027 | Kontaktdaten des Ansprechpartners | implemented | implemented | implemented | partial | CRM maintains independent scoped, named contact rows with email, phone and mobile. Shared manufacturer boundaries were exercised; Sales/Purchasing projections remain open. |
| KUN-070 | Lösch- und Sperrstatus | partial | partial | partial | partial | CRM blocking metadata and independent profile archival exist. ERP-wide privacy handling, blocking effects and erasure policy remain open. |
| KUN-074 | Änderungshistorie | partial | partial | partial | partial | CRM records minimal scoped operation and field metadata. Authorized per-record activity history and comprehensive change coverage remain open. |
| LIE-004 | Name | verified | verified | implemented | partial | Canonical name is versioned and editable in CRM. Supplier and Sales read shared identity. Direct rendered rename and every historical consumer were not separately exercised. |
| LIE-006 | Adressen | partial | partial | partial | partial | CRM supports typed reusable addresses and atomic defaults; authorized purchasing and document address defaults remain open. |
| LIE-008 | Ansprechpartner Vertrieb | partial | partial | partial | partial | CRM contacts carry explicit sales, inside-sales, accounting and support purposes. Supplier-audience dispatch/role projection remains open. |
| LIE-009 | Ansprechpartner Innendienst | partial | partial | partial | partial | CRM contacts carry explicit sales, inside-sales, accounting and support purposes. Supplier-audience dispatch/role projection remains open. |
| LIE-010 | Ansprechpartner Buchhaltung | partial | partial | partial | partial | CRM contacts carry explicit sales, inside-sales, accounting and support purposes. Supplier-audience dispatch/role projection remains open. |
| LIE-011 | Ansprechpartner Support | partial | partial | partial | partial | CRM contacts carry explicit sales, inside-sales, accounting and support purposes. Supplier-audience dispatch/role projection remains open. |

## AP02.2 — Kundenverwaltung

[Package evidence](ap02-2-kundenverwaltung.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-001 | Kundennummer | partial | partial | partial | partial | Immutable project-local numbering works, including concurrent creation. Customer number import/backfill and configurable formatting remain open. |
| KUN-002 | Debitorennummer | missing | missing | missing | missing | A customer-specific debtor account/number and migration from existing references are absent. |
| KUN-005 | Kunde seit | implemented | implemented | implemented | partial | Sales profiles persist and edit the field independently of the partner identity. Field-specific validation, output and consumer acceptance remain open. |
| KUN-007 | Rechtsform | implemented | implemented | implemented | partial | Sales profiles persist and edit the field independently of the partner identity. Field-specific validation, output and consumer acceptance remain open. |
| KUN-008 | Branche | implemented | implemented | implemented | partial | Sales profiles persist and edit the field independently of the partner identity. Field-specific validation, output and consumer acceptance remain open. |
| KUN-009 | Website | implemented | implemented | implemented | partial | Sales profiles persist and edit the field independently of the partner identity. Field-specific validation, output and consumer acceptance remain open. |
| KUN-010 | Handelsregisterdaten | partial | partial | partial | partial | Sales profiles store a registry number. Jurisdiction and typed register details remain open. |
| KUN-015 | Geburtsdatum (optional, Zweck und Rechtsgrundlage prüfen) | missing | missing | missing | missing | Confirm need, purpose, access and retention before adding optional birth date. |
| KUN-028 | USt-IdNr. | partial | partial | missing | missing | Distinguish VAT ID from national tax number, jurisdiction, verification and user entry; current CRM UI posts only name/roles. |
| KUN-029 | Steuernummer | partial | partial | missing | missing | Define tax-number type, tenant access, validation and CRM editor without overloading taxId. |
| KUN-030 | Steuerkategorie | missing | missing | missing | missing | Define authorized tax classifications, versioned rule inputs and defaults without mutating issued snapshots. |
| KUN-031 | Steuerbefreiungsgrund | missing | missing | missing | missing | Persist validated reason and freeze it in documents where required; design different jurisdictions separately. |
| KUN-032 | Kundengruppe | verified | verified | verified | verified | Scoped unique groups, assignments, archived-group retention, project denial, UI management and filtering are covered. Pricing interpretation is a separate AP03 contract. |
| KUN-041 | Kreditlimit | missing | missing | missing | missing | Decide cap currency, effective dates, role and authorization of release/override. |
| KUN-042 | Kreditsperre | missing | missing | missing | missing | Define customer order gate with reason, concurrent exposure check, approvals and audit. |
| KUN-043 | Mahnstopp | missing | missing | missing | missing | Define reminder/hold workflow, reason, expiry and notification boundary. |
| KUN-044 | Bankverbindungen | missing | missing | missing | missing | No customer bank-account relation. Assess access and need before collecting sensitive banking data. |
| KUN-045 | SEPA-Mandate | missing | missing | missing | missing | Define separate mandate lifecycle, authority, version and revocation without widening access. |
| KUN-050 | Vertriebsmitarbeiter | missing | missing | missing | missing | Define scoped customer assignment and read-only views with effective sales membership. |
| KUN-051 | Vertriebsgebiet | missing | missing | missing | missing | Set territory taxonomy, date/role requirements and whether derived from master address. |
| KUN-068 | Einwilligungen | missing | missing | missing | missing | Design purpose, channel, consent evidence and revocation/access handling with applicable policy. |
| KUN-069 | Newsletterstatus | missing | missing | missing | missing | Define external source, subscription purpose, effective source of truth and opt-out sync. |
| STD-001 | Kundengruppen | verified | verified | verified | verified | Scoped unique groups, assignments, archived-group retention, project denial, UI management and filtering are covered. Pricing interpretation is a separate AP03 contract. |

## AP02.3 — Lieferantenverwaltung und Purchasing-Grenze

[Package evidence](ap02-3-lieferantenverwaltung.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| LIE-001 | Lieferantennummer | partial | partial | partial | partial | Purchasing allocates immutable supplier numbers with concurrency protection; format configuration and conversion of legacy data remain open. |
| LIE-002 | Kreditorennummer | missing | missing | missing | missing | Create supplier creditor identity if bookkeeping requires it, linked to shared party. |
| LIE-003 | Eigene Kundennummer beim Lieferanten | verified | verified | verified | partial | The Purchasing profile supports its customer number at the supplier and scoped group assignment and archive. Differential browser coverage is recorded in the package report. |
| LIE-005 | Rechtsform | missing | missing | missing | missing | Store independent optional legal form; leave current matching/full name stable. |
| LIE-007 | Website | missing | missing | missing | missing | Expose a separately validated supplier website in partner extension. |
| LIE-012 | USt-IdNr. | partial | partial | missing | missing | Validate VAT ID with country/type; supplier view/editor and exact evidence missing. |
| LIE-013 | Steuerkategorie | missing | missing | missing | missing | Define supplier tax rules/defaults and freeze applied tax in procurement/finance documents. |
| LIE-018 | IBAN | missing | missing | missing | missing | Define protected supplier bank account relation, verified change workflow and audit, before collecting IBAN. |
| LIE-019 | BIC | missing | missing | missing | missing | Add optional verified BIC with relevant country/instrument constraints if required. |
| LIE-020 | Kontoinhaber | missing | missing | missing | missing | Persist account holder on verified supplier bank relation, restrict display and log only identifiers. |
| STD-002 | Lieferantengruppen | verified | verified | implemented | partial | The Purchasing profile supports scoped group assignment and archive. API coverage includes authorization and historic references. Group UI has independent acceptance pending. |

## AP02.4 — Zahlungs-, Liefer- und Konditionsstammdaten

[Package evidence](ap02-4-konditionen.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-033 | Preisliste | missing | missing | missing | missing | Add scoped customer/list relation and precedence resolution in AP03. |
| KUN-034 | Individueller Rabatt | missing | missing | missing | missing | Customer-specific discount rule, bounds, precedence, approval and snapshot are absent. |
| KUN-035 | Sonderpreise | missing | missing | missing | missing | Persist negotiated rule scope and period, define override precedence and snapshot. |
| KUN-036 | Zahlungsart | partial | partial | partial | partial | Explicit Sales acceptance and invoice snapshots consume versioned Finance conditions. Customer default ownership, Sales picker and settlement behavior remain open. |
| KUN-037 | Zahlungsziel | partial | partial | partial | partial | Explicit Sales acceptance and invoice snapshots consume versioned Finance conditions. Customer default ownership, Sales picker and settlement behavior remain open. |
| KUN-038 | Skonto | partial | partial | partial | partial | Explicit Sales acceptance and invoice snapshots consume versioned Finance conditions. Customer default ownership, Sales picker and settlement behavior remain open. |
| KUN-039 | Währung | partial | partial | partial | partial | No default currency stored and resolved per customer; document value remains historical. |
| KUN-046 | Standardversandart | missing | missing | missing | missing | Bind an optional eligible service to the customer only after the logistics rule model is known. |
| KUN-047 | Lieferbedingungen | missing | missing | missing | missing | Define default and per-order override; retain agreed terms on documents. |
| KUN-048 | Versandhinweise | missing | missing | missing | missing | Define instructions with edit/view privacy and whether an order snapshots them. |
| LIE-014 | Zahlungsziel | partial | partial | partial | partial | Specify due-date source, effective term versions and PO/invoice snapshots. |
| LIE-015 | Skonto | missing | missing | missing | missing | Add effective skonto schedules plus amount/tax/accounting policy. |
| LIE-016 | Zahlungsart | missing | missing | missing | missing | Decide instrument/method, validity and who is allowed to see/change it. |
| LIE-017 | Währung | partial | partial | partial | partial | Add supplier default and optional scope per source/price list with commercial history preserved. |
| LIE-023 | Mindestbestellwert | missing | missing | missing | missing | Define amount/currency calculation, exceptions and hold at PO validation. |
| LIE-024 | Mindermengenzuschlag | missing | missing | missing | missing | Define surcharge calculation from order context; snapshot selected terms on order and handoff. |
| LIE-025 | Frachtkosten | missing | missing | missing | missing | Model supplier inbound freight rule and settlement mapping separately from outgoing label cost. |
| LIE-026 | Versandkostenfreie Bestellgrenze | missing | missing | missing | missing | Define eligible spend/currency/override; test boundary and invoice discrepancy handling. |
| LIE-027 | Standardlieferzeit | missing | missing | missing | missing | Set supplier default, units, exceptions and hierarchy against item-specific sourcing lead time. |
| LIE-028 | Liefertage | missing | missing | missing | missing | Define calendar timezone, business-day semantics and exception source. |
| LIE-029 | Lieferbedingungen | missing | missing | missing | missing | Create reusable supplier delivery conditions with order snapshot where applicable. |
| LIE-030 | Dropshipping aktiv | missing | missing | missing | missing | Specify eligibility and the Sales→Purchasing→supplier handoff with routing and permission rules. |
| LIE-031 | Dropshipping-Gebühren | missing | missing | missing | missing | Define fee rules and snapshot on outsourced fulfillment/settlement. |
| LIE-032 | Erlaubte Lieferländer | missing | missing | missing | missing | Define regional allowlist and enforce it when choosing supplier fulfillment. |
| LIE-051 | Konditionsvereinbarungen | partial | partial | partial | partial | Decide when a document is sufficient and when terms must be represented by enforceable rules linked to its approved revision. |
| STD-006 | Zahlungsarten | verified | verified | verified | verified | Finance condition definitions, explicit Sales snapshots, scoped permissions and browser editing passed isolated verification. |
| STD-007 | Zahlungsbedingungen | partial | partial | partial | partial | Net terms and one early-discount schedule are implemented and tested. Installment schedules remain open. |
| STD-016 | Incoterms | missing | missing | missing | missing | Agree coded version/term and named place, then carry them as a historical commercial snapshot to purchasing/sales. |

## AP02.5 — Bezugsquellen und Lieferantenartikel

[Package evidence](ap02-5-bezugsquellen.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| BEZ-001 | Mehrere Lieferanten pro Artikel | partial | partial | partial | partial | Purchasing supports scoped supplier/article links, supplier SKU and label, concurrent preference changes and an authorized supplier view. Inventory article-workspace navigation and broader source policy remain open. |
| BEZ-002 | Bevorzugter Lieferant | partial | partial | partial | partial | Purchasing supports scoped supplier/article links, supplier SKU and label, concurrent preference changes and an authorized supplier view. Inventory article-workspace navigation and broader source policy remain open. |
| BEZ-003 | Lieferantenartikelnummer | partial | partial | partial | partial | Purchasing supports scoped supplier/article links, supplier SKU and label, concurrent preference changes and an authorized supplier view. Inventory article-workspace navigation and broader source policy remain open. |
| BEZ-004 | Artikelbezeichnung beim Lieferanten | partial | partial | partial | partial | Purchasing supports scoped supplier/article links, supplier SKU and label, concurrent preference changes and an authorized supplier view. Inventory article-workspace navigation and broader source policy remain open. |
| BEZ-005 | Einkaufspreis je Lieferant | partial | partial | partial | partial | Purchasing has immutable dated, exact net price revisions with currency and Inventory unit ratios. Currency/unit comparison, complete validity rules, tiers and buying workflow remain open. |
| BEZ-006 | Einkaufswährung | partial | partial | partial | partial | Purchasing has immutable dated, exact net price revisions with currency and Inventory unit ratios. Currency/unit comparison, complete validity rules, tiers and buying workflow remain open. |
| BEZ-007 | Einkaufsstaffelpreise | missing | missing | missing | missing | Represent boundary, unit, currency and rule validity; test overlaps. |
| BEZ-008 | Mindestbestellmenge | missing | missing | missing | missing | Add positive supplier minimum and check proposed purchase line unit/quantity. |
| BEZ-009 | Bestellintervall / Bestellvielfaches | missing | missing | missing | missing | Clarify minimum multiple versus calendar cadence and enforce with item unit conversion. |
| BEZ-010 | Verpackungseinheit | missing | missing | missing | missing | Define units and exact conversion ratios for inbound ordering/receipt. |
| BEZ-011 | Lieferzeit | missing | missing | missing | missing | Define item/vendor lead-time override and precedence against supplier default. |
| BEZ-012 | Lieferantenbestand | verified | verified | verified | verified | Scoped supplier availability reports show exact quantities, including zero and missing, independently of internal Inventory. |
| BEZ-013 | Letzte Bestandsaktualisierung | verified | verified | verified | verified | The supplier report time, acceptance time, age and owner-configured expiry are verified through HTTP and browser flows. |
| BEZ-014 | Dropshipping möglich | missing | missing | missing | missing | Add per-source override of approved supplier policy, with handoff and traceability. |
| BEZ-015 | Lieferanten-Produktlink | missing | missing | missing | missing | Define validated supplier article link in source relation, handle disabled supplier visibility. |
| BEZ-016 | Gültigkeitszeitraum der Konditionen | partial | partial | partial | partial | Purchasing has immutable dated, exact net price revisions with currency and Inventory unit ratios. Currency/unit comparison, complete validity rules, tiers and buying workflow remain open. |
| BEZ-017 | Historie der Einkaufspreise | partial | partial | partial | partial | Purchasing has immutable dated, exact net price revisions with currency and Inventory unit ratios. Currency/unit comparison, complete validity rules, tiers and buying workflow remain open. |
| BEZ-018 | Automatischer Lieferantenpreisvergleich | missing | missing | missing | missing | Define ranking inputs, currency/date, minimum constraints and reason; avoid writing redundant price outputs. |
| LIE-021 | Einkaufspreisliste | missing | missing | missing | missing | Model price list, scoped supplier/item identity, currency/version/effective dates; link supplier import preview. |
| LIE-022 | Rabattstaffeln | missing | missing | missing | missing | Define tier thresholds, overlap/rounding and priority against item price schedules. |
| LIE-033 | Zugeordnete Artikel | partial | partial | partial | partial | Purchasing supports scoped supplier/article links, supplier SKU and label, concurrent preference changes and an authorized supplier view. Inventory article-workspace navigation and broader source policy remain open. |
| LIE-050 | Preislisten | partial | partial | partial | partial | Design typed supplier-specific artifact references and relationship to executable price-list versions. |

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
| LIE-036 | XML-Import | partial | partial | partial | partial | Local XML v1 preview and application share existing approval and pricing. Scheduled XML stock uses the native supplier observation path. Partner-specific layouts remain open. |
| LIE-037 | FTP/SFTP | partial | partial | partial | partial | Versioned local SFTP fixtures exercise download, temporary failure and terminal refusal under the existing scoped scheduler. Real connection and authentication remain open. |
| LIE-038 | EDI | partial | partial | partial | partial | Versioned local EDI delivery fixtures ingest normalized CSV or XML bytes through the native worker. Concrete message profiles and transport remain open. |
| LIE-039 | Automatischer Import von Lieferantenpreislisten | partial | partial | partial | partial | Direct and simulated API/SFTP/EDI fixtures prepare scoped price packages with exact payload deduplication, separate approval and native application. Live fetch remains open. |
| LIE-040 | Automatische Bestandsaktualisierung | partial | partial | partial | partial | Separate external stock records, freshness, ordering and automatic CSV/XML ingestion are verified with local transport fixtures. Live supplier connectivity remains open. |
| LIE-041 | Feldzuordnung und Artikelabgleich nach EAN / Lieferantenartikelnummer | partial | partial | partial | partial | Explicit CSV/XML mapping and scoped SKU/GTIN matching work in manual import and versioned local feed profiles. Provider-specific mapping rules remain open. |
| LIE-042 | Prüfung und Freigabe von Preisänderungen | verified | verified | verified | verified | An owner can approve or reject the exact staged price diff. The approved batch is applied once with stale-version checks, existing price-history writes and rollback on failure. |

## AP02.8 — Geschäftspartnerakte und Integrationen

[Package evidence](ap02-8-partnerakte.md)

| ID | Requirement | Database | Backend | Frontend | Tests | Next work or evidence |
| --- | --- | --- | --- | --- | --- | --- |
| KUN-040 | Offene Posten | verified | verified | verified | verified | The partner record exposes native Finance open documents and exact current balances, separated by currency with credit and void handling. Portfolio totals and historical balance cutoffs remain open. |
| KUN-049 | Vertreter | missing | missing | missing | missing | Approve assignment scope/effective dates and retain commission basis on documents. |
| KUN-052 | Gesprächsnotizen | missing | missing | missing | missing | Decide CRM activity ownership and safe explicit Support links before showing customer conversation notes. |
| KUN-053 | E-Mails | partial | partial | partial | partial | Add tenant-aware confirmed linkage and permission-filtered thread references, with no background email body duplication. |
| KUN-054 | Aufgaben | missing | missing | missing | missing | Link a permitted Work task through a bounded integration and keep Work as task authority. |
| KUN-055 | Termine | missing | missing | missing | missing | Design authorized customer appointment references while keeping private schedule data scoped. |
| KUN-056 | Angebote | implemented | partial | partial | partial | Authorized and paginated Sales history projects native documents. Direct offer, order and delivery details and Commerce order history remain open. |
| KUN-057 | Aufträge | implemented | partial | partial | partial | Authorized and paginated Sales history projects native documents. Direct offer, order and delivery details and Commerce order history remain open. |
| KUN-058 | Rechnungen | implemented | partial | partial | partial | Sales-issued invoices keep their protected PDF route. Finance now shows posted partner invoices with correction-aware balances and native document links. These remain separate source projections. |
| KUN-059 | Lieferscheine | implemented | partial | partial | partial | Authorized and paginated Sales history projects native documents. Direct offer, order and delivery details and Commerce order history remain open. |
| KUN-060 | Gutschriften | verified | partial | partial | partial | Posted Finance credit notes are visible with their source invoice and current settlement state. A direct partner projection of standalone Sales issuance still needs its own contract. |
| KUN-061 | Tickets | verified | verified | verified | verified | Explicit Support ticket associations use the native link service. Partner history and management enforce independent CRM and Support permissions. The exact Support detail rechecks access. |
| KUN-062 | Reparaturen | missing | missing | missing | missing | Design repair order lifecycle, product/serial/partner relationships, and commercial outputs. |
| KUN-063 | Garantiefälle | missing | missing | missing | missing | Define warranty policy snapshots and link repairs/returns and the originating order/item. |
| KUN-064 | Retouren | verified | verified | verified | verified | Authorized native Logistics returns have scoped history, verified outbound origin, bounded tracking and a protected source detail route. |
| KUN-065 | Externe Kunden-IDs | partial | partial | partial | partial | Implement scoped source/channel↔partner mapping with conflict and privacy rules. |
| KUN-066 | Verkaufskanäle | missing | missing | missing | missing | Define configured sales channels and explicit permitted customer/channel relationship. |
| KUN-067 | Bestellhistorie | partial | partial | partial | partial | Authorized and paginated Sales history projects native documents. Direct offer, order and delivery details and Commerce order history remain open. |
| KUN-071 | Eigene Felder | missing | missing | missing | missing | Design scoped extension definitions and values with typed validation/audit in AP05, then CRM assignment. |
| KUN-072 | Tags | missing | missing | missing | missing | Decide reusable tag contract and linking scope, distinct from pricing group KUN-032. |
| KUN-073 | Interne Hinweise | missing | missing | missing | missing | Add internal CRM note category and object rights with redaction/retention separation. |
| KUN-075 | Umsätze | verified | verified | verified | verified | The partner record reports posted Finance net document turnover by inclusive booking period and native currency, with standalone and linked credits, date-specific reversals and zero-versus-empty handling. Native Sales handoff is counted once. |
| KUN-076 | Zahlungshistorie | verified | verified | verified | verified | The native Finance view pages only this partner's posted and voided invoice allocations with exact currency and a protected invoice detail link. |
| LIE-049 | Verträge | verified | verified | verified | verified | Native supplier and customer contracts appear through the scoped CRM company link. The Contracts reader predicate applies before pagination and is checked again by the exact source detail. |
| LIE-052 | Lieferzuverlässigkeit | missing | missing | missing | missing | Define promised vs actual date, partial quantities and time window; derive view instead of duplicating receipts. |
| LIE-053 | Qualität | missing | missing | missing | missing | Define accepted/failed provenance and versioned supplier scoring at the purchasing/quality boundary. |
| LIE-054 | Preisentwicklung | partial | partial | partial | partial | Purchasing displays source price revision history. Supplier-level historical trends and comparable unit/currency summaries remain open. |
| LIE-055 | Eigene Felder | missing | missing | missing | missing | Depend on AP05 typed scoped framework rather than unvalidated JSON on partner master. |
| LIE-056 | Tags | missing | missing | missing | missing | Add authorized supplier tagging and intended query/filter semantics after shared extension decisions. |
| LIE-057 | Interne Notizen | missing | missing | missing | missing | Define internal audience/author and retention with audited partner reference. |

Each row's original references and any AP02 update are preserved in [implementation-status.json](implementation-status.json).
