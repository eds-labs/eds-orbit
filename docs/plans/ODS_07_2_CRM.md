# ODS 07.2 · CRM design system migration

ODS 07.2 applies the Orbit Design System to the existing CRM partner
directory and record. The starting revision is `1c4a4f76`. Studio AP07 already
registers the partner list, quick editor and detail layout. The migration
uses the existing workspace, record forms and saved layouts.

## Scope and implementation order

| Slice | Existing requirements and coverage | Acceptance |
| --- | --- | --- |
| Partner list and shared record form | [AP02.1 partner master](../erp/requirements/ap02-1-partnerstamm.md), [CRM Studio inventory](../erp/requirements/orbit-studio-07-crm-inventory.json) | Search and status filters, create dialog, accessible field labels and validation, quick and full edit, contact and address edits, draft protection and return focus. |
| Partner record sections | [AP02.8 partner record](../erp/requirements/ap02-8-partnerakte.md), [ERP Studio coverage](../erp/requirements/orbit-studio-07-coverage.json) | Inventory the overview, notes, histories and protected editors. Apply shared layout, feedback and action patterns while preserving source access and existing deep links. |
| Integrated acceptance | [Studio AP07 test setup](ORBIT_STUDIO_07.md#catalogs-and-local-acceptance), [ODS design system](../DESIGN_SYSTEM.md#visual-and-accessibility-verification) | Chromium and WebKit with Studio on and off, keyboard and mobile behavior, published layout and personal preference compatibility, and the repository quality gates on current main. |

The first slice moves the partner create and edit forms and their choices to
the shared field, checkbox, select and form action components. The same
versioned CRM draft supplies the fields in native and Studio layouts.
The shared controls retain browser form submission and field-level error
associations. Registry IDs, layout publications, access checks and API
payloads retain their existing contracts.

Review with synthetic data in the isolated browser fixture. Exercise a
read-only role and denied source access alongside the editor flows. The
first slice touches web presentation and tests, so it can be reverted
without a schema or persisted layout migration.

## Starting design inventory

The blocking check on `1c4a4f76` records 209 known CRM occurrences and no new
occurrences. Report scoped changes after each slice and verify the full
repository ratchet before delivery.
