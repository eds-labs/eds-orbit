# Orbit Studio integration standard for ERP

Use this standard for each ERP view explicitly designated as Studio-enabled.
Apply it to ERP AP08 sales document workspaces when that package establishes the
native contract for the corresponding operation.

## Start with the domain contract

1. Name the owning module, entity, project scope and authorization rules.
   Establish its native query, record, draft and action contracts. Define the
   distinction between project activation, module entitlement, object access and
   role. Preserve database constraints, expected revisions and historical
   snapshots.
2. Inventory the actual inputs, components, projections and actions. Classify
   each as a field, composed field, native component, table, protected action,
   protected editor or open domain dependency. Maintain a checked coverage
   catalog. Keep sensitive and unbounded values out of broad list projections.
3. Give detail, quick edit and each configurable table its own stable key.
   Register allowed fields, components, columns, filters and sorts. Apply
   versioned standard layouts and the central profile resolver. Use the
   shared MasterDetailWorkspace if the domain benefits from a list and quick
   pane. Reuse server paging and normal entry points.
4. Keep a single owning draft above the view selection. Sections, tabs and
   quick/full changes read that draft. Submit the native sparse write and
   expected revision. Protect navigation to another record or project with Save,
   Discard and Cancel. Make required correction paths reachable in the standard
   layout or in the owning native editor. If several writes have independent
   outcomes, report each committed result clearly.
5. Provide an accessible record opener, context chooser, focus restoration,
   keyboard navigation, validation focus, and phone and tablet behavior.
   Configure presentation through stable IDs and saved scoped preferences. Keep
   mutable business data out of personal layout preferences.
6. Render designer examples using synthetic metadata. Mount native components
   only in their authorized business runtime. Designer preview and layout
   publication perform presentation operations. Load heavyweight sections when
   opened, including paged data, and verify request counts and memory during
   repeated navigation.

## AP08 documents and protected operations

| Area | Suggested Studio boundary |
| --- | --- |
| Offer, order, confirmation, delivery note, invoice, credit note and return headers | An independently registered view for each eligible native document type. Use the document's own status, identities, visible header fields and immutable reference contexts. |
| Document rows | A generic table can show a permissioned read projection. Editable positions stay in a native component with its own validation, edit semantics and calculation contract. |
| Calculated amounts, currency, tax and totals | A registered native summary renders authoritative domain values. The native API calculates and persists amounts and snapshots. |
| Issue, cancel, credit, dispatch, refund and payment operations | Permissioned buttons and confirmation flows remain native. Preserve transitions, concurrency, idempotency, external approval, audit and the underlying owner. |
| Addresses, contacts, customer defaults and source documents | The owning module resolves authorized inputs during preparation. Issued documents read their historic snapshots even after profile or layout changes. |
| Payment or invoice history | Finance and Sales continue to authorize their own projections. Layout selections and visibility grant no module, role or document access. |

Verify ordinary and read-only users, missing modules, a sibling project and
an outside organization, known and unknown registry IDs, conflicts and
stale versions, published layout restoration, off-flag paths, and synthetic
preview. Include every new HTTP operation in the access matrix. A layout
migration must preserve prior publications, identifiers and business records.

## Partner master examples

CRM owns shared identity, including CRM-audience addresses and contacts.
Sales owns customer numbers, statuses, groups, territories and conditions.
Purchasing owns supplier numbers, statuses, sourcing and procurement defaults.
A single canonical partner can link to both distinct profiles. Changes to
a shared identity use the CRM boundary. A profile save stays in its own
versioned operation. An optional module that denies access is unavailable in
that context, which differs from an authorized lookup that finds no profile.
Finance accounting, confidential tax, documents and source histories retain
the exact permissions of their existing owners.

See [Orbit Studio](../../ORBIT_STUDIO.md#studio-07-partner-master-workspaces)
and the [machine-readable coverage](orbit-studio-07-coverage.json).
