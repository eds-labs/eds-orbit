# Orbit Studio 02 implementation plan

## Baseline and integration boundary

`origin/main` at `32b43c54` includes the Studio 01 implementation and System menu
order correction. The working branch uses this exact base. The existing pinned Puck
0.24.2 package supports nested slots, slot allowlists, drawer and field overrides, and
an outline tied to the same selection state. Orbit owns the document and domain
boundaries. Puck edits its projected document. Fastify is the publication authority.

Inventory's full article workspace shares its versioned sparse draft across native
sections. Extend the Studio-enabled master-data slice and reuse the existing
read-only stock summary. The remaining Inventory sections use the same context
rail and their existing authorized views. Staged data remains in the domain draft.
The second view is the existing CRM business partner contact editor. Its create and
edit operations share a contact draft and versioned partner PATCH. Preferred contact
channels already require the associated value. Address, partner identity and other
partner operations have their own save boundaries.

The high-risk changes concern authorization, managed layouts and required ERP inputs.
Use the full-stack SaaS profile and the existing Next/Fastify/PostgreSQL stack.
The relevant ERP catalog slices are CF-018 and UX-006 (configurable records), UX-015
(permissions), ART-001–003, ART-005–007, ART-017 and ART-025 (Inventory fields).

## Delivery and controls

1. Keep schema-versioned Orbit JSON in the existing Studio revision tables.
   Validate node type, hierarchy, depth, authorized registry references and typed
   presentation rules. Convert valid v1 documents in memory. Publish or restore
   through the existing optimistic revision and audit transaction.
2. Keep the two record drafts and their data adapters in their owning modules.
   Share runtime navigation, links, tabs, responsive layout and error focus.
   Preserve accessible native fallback where the feature is off or a layout fails.
3. Extend the existing lazy Puck editor with tree structure, action controls, typed
   rules and synthetic preview. Server checks cover every editor entry point.
4. Verify schema evolution, existing article and partner paths, renderer safety,
   concurrency and flags. Capture local browser screens and inspect dynamic assets.
   Run the full repository suite, using isolated shards when useful.

Risk controls include required-field reachability across registered modes, strict
typed presentation inputs, owner-supplied access checks and storage-level tenant scope.
Optional presentation rules only narrow visibility. A non-interpretable authorization
state hides the guarded branch. Exact business validation remains with each form and
API. Rollback uses the feature flags and retained layout history. No database DDL,
new credentials, production rollout or provider calls are part of local work.

## Implementation record

| Area | Implementation |
| --- | --- |
| Canonical document | `packages/studio/src/layout.ts`, `conditions.ts` and `layout-operations.ts` own containment, diagnostics, typed conditions, limits, conversions and fresh IDs. V1 documents remain readable. Switching kinds preserves placed content or reports why the conversion would lose it. |
| Editor | `apps/web/src/platform/studio/puck-*` extends the existing Puck 0.24.2 surface with nested slots, filtered drawer, native Outline, property controls, copy/paste, diagnostics, history and synthetic preview. Drag-and-drop is on the canvas. The Outline selects nodes and exposes keyboard-accessible move controls in their properties. |
| Runtime and authorization | `layout-runtime.tsx` and `layout-navigation.tsx` reuse Orbit tabs and the ERP context rail. The runtime validates requested IDs against eligible entries. The API registry in `apps/api/src/modules/registry.ts` uses the owning module's permission. Editor and publication remain governed by the existing Studio permission and entitlement. |
| Inventory | `article-details.tsx` and `article-studio-fields.tsx` extend the full master-data slice. `article-stock-overview.tsx` is shared with the existing Inventory overview. Navigation preserves the article draft, including invalid input, and keeps stock booking and other sections on their existing paths. |
| CRM | `partner-workspace.tsx`, `partner-editor.tsx` and `packages/studio/src/crm.ts` register `crm.partner.contact`. `packages/schemas/src/crm-partner-contact.ts` shares the current rule with `apps/api/src/modules/crm/partner-master.ts`. Contacts provide create/edit flows, a genuine field dependency and an existing versioned write path within a bounded part of the partner workspace. |
| Persistence and delivery | Existing project-scoped layout tables, optimistic revision, audit and atomic publish/restore remain the storage contract. Schema v2 is JSON and requires no SQL migration. Compose maps the two new default-off flags. API generation extends view metadata and diagnostics. The dependency manifest and lockfile are unchanged. |

## Local acceptance

The [manual verification guide](../ORBIT_STUDIO.md#reference-flags) covers the
flags, required-field repair, version recovery and native fallback. The
article and contact browser scenarios use only synthetic fixtures. For the
production build, run `pnpm build` once and set `E2E_STUDIO_PRODUCTION=1` for the
three `test:e2e:sidebar` commands. Inspect evidence in `.runtime/studio02-evidence/`.
The AP01 browser smoke runs under `E2E_STUDIO=on` and produces its separate
artifacts in `.runtime/studio-evidence/`.

## Boundaries for the next package

The pilot does not cover the full article or partner workspace. The contact
reference leaves address, general business partner and standalone actions on
separate native routes. Stock overview is read-only. The first release source
catalog contains the article and contact values actually owned by these
views. No reference runs a production business action from the designer.
The published layout fallback continues to use the delivered version when
schema or registry compatibility fails.

For Studio 03, first define ownership, data needs and access for each
remaining article panel. Extend registry IDs and conditional inputs with the
existing domain contracts. Preserve independent save boundaries for media,
variants and stock bookings. Repeat the required-field and scoped-runtime
checks each time a previously fixed section enters the configurable layout.
