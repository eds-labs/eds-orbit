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
