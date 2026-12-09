# Orbit Studio 03

The working branch starts at `719f7661` on `origin/main`, which contains both previous Studio packages. The full article view has a separate default-off rollout flag and view key. Existing article pilot publications keep their original keys, field IDs, schema and runtime. The Inventory module owns entity state, actions, links and domain validation.

## Implementation sequence

1. Audit the full Inventory record, its data contracts and existing create or copy entry points. Register the eligible controls with stable IDs and map the rest to composite components, protected actions or documented exceptions.
2. Adapt the existing article panels at their original save, permission and licensing boundaries. Reuse existing drafts and guarded actions. Designer preview uses synthetic metadata and cannot mount business actions.
3. Deliver one full responsive layout using the existing Studio core. Recheck published-layout safety, fallback, access, browser cases and the complete local suite.

## Risks and verification

This is a high-risk local feature because the article panels include inventory transactions, project-scoped data, purchasing and file actions. Use the existing full-stack SaaS setup. Keep authorization at each owning endpoint and in the module adapter. A layout can rearrange a control. It cannot grant capabilities. Existing confirmation, retry, audit and navigation guards remain authoritative. If a necessary input or action lacks a provable safe placement, retain an authorized fallback. Record field and component coverage, then verify sparse saves, stale data, disabled modules, stock and file side effects, earlier pilot revisions and the new flag-off path using isolated synthetic records. Turning off the full-view flag restores the native or pilot workspace without changing stored layouts. No database or production rollout is planned in this package.
