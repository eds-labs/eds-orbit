# Orbit Studio

Orbit Studio manages a project's published form layout. System administrators
can find the central entry at System → Orbit Studio (`/manage/system/studio`).
Authorized Inventory editors can enter from the article detail, and permitted
project members can open the project view list at `/p/:projectId/studio`. A
layout controls arrangement, width, headings and supported overrides for
labels, help and visibility. Inventory owns article data, form state,
permissions, validation and writes. The first Studio view is
`inventory.article.general` in the full article detail.

See the [repository analysis and implementation plan](plans/ORBIT_STUDIO_01.md)
for baseline code, risk and rollout rationale.

## Source map

| Area | Source |
| --- | --- |
| Canonical schema, component registry, field metadata and validation | [Studio layout contract](../packages/studio/src/layout.ts) |
| Inventory view, field definitions and delivered layout | [Inventory registration](../packages/studio/src/inventory.ts) |
| Layout lifecycle and project-scoped API | [Platform Studio](../apps/api/src/platform/studio/) |
| Designer and Puck integration | [Web Studio](../apps/web/src/platform/studio/), [Puck adapter](../apps/web/src/platform/studio/puck-adapter.tsx), [runtime renderer](../apps/web/src/platform/studio/layout-runtime.tsx) |
| Existing article draft and record composition | [Article draft](../apps/web/src/modules/inventory/article-drafts.ts), [field adapter](../apps/web/src/modules/inventory/article-studio-fields.tsx), [article details](../apps/web/src/modules/inventory/article-details.tsx) |
| Database and isolated scope policy | [Studio layout migration](../packages/db/prisma/migrations/202612090001_orbit_studio_layouts/migration.sql) |

## Fields, components and layout contract

The field registry is contributed per view. A field supplies its stable ID,
module and entity, translated label and category, optional description and
help, data and control types, binding name, widths, allowed modes, required
and read-only modes, permissions, introduction version, lifecycle status and
synthetic sample. The UI adapter resolves the technical binding through
explicitly registered code. Developers can rename the label and preserve
the stable ID.

The Inventory reference offers SKU, base unit, name, EAN/GTIN, manufacturer,
brand, manufacturer part number and condition. SKU and base unit are immutable
in this form. Name must be placed and visible in edit mode. Conditional
requirements elsewhere in the record stay with the Inventory sections that
implement them. A future Studio view can contribute the union of fields that
might be required in each mode via `conditionallyRequiredFields`.

The component registry defines field, group, section, row, column, heading
and divider. A component instance has a stable local ID, a grid span and the
properties specific to its kind. The array order determines placement and
containers can hold child nodes. The browser resolves the 12-column spans
`3, 4, 6, 8, 9, 12` to 25%, approximately 33%, 50%, approximately 66%, 75%
and 100%. Tablet and handset layouts wrap at renderer-defined breakpoints.

```json
{
  "schemaVersion": 1,
  "nodes": [{
    "id": "article-identity",
    "kind": "group",
    "span": 12,
    "title": "Article identity",
    "children": [{
      "id": "article-name",
      "kind": "field",
      "fieldId": "erp.article.name",
      "span": 6
    }]
  }]
}
```

Validation uses a strict allowlist, one instance per field, globally unique
instance IDs, maximum 100 nodes, six levels of nesting and 48 KiB of normalized
JSON. Label/title and help limits are 160 and 500 characters. A draft can
temporarily omit required fields. Validation for publication and runtime
resolution also checks the required fields and their mode visibility. Layout
text is rendered as React text. API paths, binding expressions, business
rules and item values are outside the schema.

## Designer and runtime

The designer converts between Orbit layout nodes and Puck's editor data.
The Puck editor and preview renderer use only registered components and
synthetic samples. The active article still uses its actual on-screen
`ArticleDraft` adapter, inputs, validation, focus, permission gates and the
existing Inventory PATCH endpoint. The web runtime reads and checks the active
layout independently from the designer. The existing draft saves explicit
changes only, so the article retains its current values for omitted fields.

Layout schema, field IDs and layout revisions are independent version axes.
Add optional fields to the registry and, where appropriate, to the delivered
layout. Saved custom layouts keep their current nodes. Deprecate field IDs
while they remain renderable, and preserve historical behavior or introduce a
documented migration when removing them. The canonical validator is the
entry point for future version adapters. Version 1 accepts version 1
documents. The API resolves the delivered layout when a saved layout
fails compatibility or validation. The article page can fall back to its original controls
when the active-layout request fails or its result cannot be validated.

## Data model, lifecycle and permissions

The application resolves the authorized organization as `workspaceId` and
the project as `projectId`. `StudioLayout` holds one revision series per
workspace, project and view key, including the module and entity. Each
`StudioLayoutRevision` records state, revision, name, schema version,
configuration, actor and timestamps. Unique partial indexes enforce one draft
and one publication per series. Composite foreign keys and forced RLS enforce
the workspace and project together on both tables.

Runtime uses the active publication or delivered layout. Mutations check the expected series revision
before changing head state and write the audit event in the same project
transaction. An intervening save or publication returns a conflict. Publishing
archives the former publication and creates a new revision. Restoring a prior
publication evaluates it against the current registry, and restoring the
standard creates a published revision that resolves to the current delivered
layout. Restoring preserves the historical attribution of earlier revisions.

Studio permission keys use `platform.studio.view`, `platform.studio.edit`,
`platform.studio.publish`, `platform.studio.restore` and
`platform.studio.admin`. The current platform role defaults allow members to
read, editors and owners to save drafts, and owners to publish, restore and
administer. The source module's independent scope and permissions apply.
Licensed installations additionally require the signed organization feature
`studioDesigner` for Studio administration. Internal mode grants the designer
capability subject to the project and source module checks. Authorized runtime
reads of already published layouts depend on the source view and the reference
feature flag. Setting `ORBIT_STUDIO_ARTICLE=false` selects the
existing article form.

## HTTP interface

Studio operations are relative to `/api/projects/:projectId/studio/views`.
Requests use the current Orbit session and a registered `:viewKey`.

| Method and suffix | Operation |
| --- | --- |
| `GET` at the base path | List Studio views available to the project member. |
| `GET /:viewKey` | Read registry metadata, delivered layout, draft, current publication and current series revision. |
| `GET /:viewKey/active` | Read the resolved layout and the contextual edit capability. Uses the source module read permission. |
| `GET /:viewKey/versions` | Page through published and archived revisions, newest first. The optional `beforeRevision` cursor is exclusive. |
| `PUT /:viewKey/draft` | Save `layout` and optional `name` with `expectedRevision`. |
| `POST /:viewKey/validate` | Validate eligibility for publication. Returns `valid` and path-specific `issues`. |
| `POST /:viewKey/publish` | Publish the current draft with `expectedRevision`. |
| `POST /:viewKey/restore` | Restore a published or archived `revision` with `expectedRevision`. |
| `POST /:viewKey/restore-standard` | Publish the delivered-layout marker with `expectedRevision`. |

A new series begins at revision 0. Successful changes return the next
revision and refreshed state. A stale revision yields HTTP 409
`STUDIO_REVISION_CONFLICT`; reload persisted state before repeating an
explicit change. The request contract rejects bodies above 64 KiB; the
normalized layout itself has the tighter 48 KiB limit described above.

## Dependency and notices

Orbit serves the editor from `@puckeditor/core` 0.24.2 with no Puck account or
cloud service. The web dependency and its resolutions are pinned in
`pnpm-lock.yaml`. The editor uses the package's `no-external.css` stylesheet and waits until its loaded marker
is present before mounting Puck. Package copyright and third-party licenses are available in the
[Studio third-party notices](../apps/web/public/licenses/orbit-studio.txt)
shipped by the web app at `/licenses/orbit-studio.txt`. A scoped pnpm override
removes the CLI dependency that the published package declares. Studio uses
the library entry point. The scoped Tiptap HTML and text-align overrides align
with the existing Tiptap core and ProseMirror peer versions 3.32.2.

On upgrade, verify the upstream compatibility range, inspect bundled notices
and transitive peer versions, regenerate the notices from the new installed
graph and inspect browser egress. References are the [Puck Editor
documentation](https://puckeditor.com/docs/editor/overview) and the [upstream
release](https://github.com/puckeditor/puck).

## How to register a field in Orbit Studio

Apply this checklist to explicitly Studio-enabled views. For example, a future
optional article shelf label would have the stable ID
`erp.article.shelfLabel`. It would use the Inventory module's normal field
implementation and become available automatically through its Studio view
contribution.

1. Add the field to the owning feature. For this example, add a nullable
   `shelfLabel` to `InventoryArticle` with an additive migration, extend the
   authorized Inventory detail response and include optional shelf label
   validation in the existing PATCH contract. Update the record only when the
   patch contains the property. The domain owns normalization, the maximum
   length and the meaning of clearing a value.
2. Load the field into `ArticleDraft` and add a typed, sparse draft setter.
   The original API role checks, record revision, error reporting and reset
   behavior continue to apply. Map server validation errors back to the field
   and preserve explicit clear versus absent.
3. Register the field in [`articleStudioFields`](../packages/studio/src/inventory.ts)
   using the existing `articleField` helper and a synthetic sample. The binding
   name is metadata for developers. The runtime adapter supplies the actual
   controlled UI component and localized label association. Use the existing
   read-only, save-pending and field-level feedback patterns.

   ```ts
   articleField({
     key: "shelfLabel",
     label: text("Regaletikett", "Shelf label"),
     category: identity,
     sample: "A-12",
   }),
   ```

4. Add `erp.article.shelfLabel` to the typed `controls` map in the Inventory
   [article field adapter](../apps/web/src/modules/inventory/article-studio-fields.tsx). For example, render an Orbit `Input` identified by the field
   DOM ID, pass `draft.shelfLabel` as its value, call
   `draft.setShelfLabel(event.target.value)` on change and pass the current
   Inventory read-only/save state and validation feedback. If the field requires
   a compound input, keep the full access and validation contract in the owning
   module. Add it to the delivered layout if it belongs in the default view.
5. Verify the registry advertises the field, its synthetic preview renders,
   and its published placement can be edited and saved with an authorized
   article. Omit the field from a custom layout and verify a save to a
   different field preserves its value. Exercise viewer access and any
   conditional requirement in publish validation. Recheck the delivered layout
   and previously persisted compatible layouts.
6. For a v2 view, declare the field's supported modes and its required modes
   from the domain contract. Add the field to the view's conditional-required
   set when an existing business condition can make it mandatory. If designers
   may reference a value in a rule, register an allowlisted condition source
   with its type, permitted values, authorized runtime binding and synthetic
   examples. Keep the existing field ID stable when changing its label.

For a new Studio-enabled module, contribute a view with a unique key, a
delivered layout and the module read/write permission definitions through
[application platform route composition](../apps/api/src/modules/registry.ts).
Implement the new view's typed field adapters in the owning web module. Keep dynamic
values and actions inside module code. If a complex component is added later,
give it its own versioned schema and permission-aware binding before enabling
it in any view.

## Focused local verification

The layout suite passed 10 tests. The Studio API suite passed 5 tests after
applying the migration in the isolated worktree database. The API tests cover
the draft/publish/restore cycle, same-revision conflicts, retained GTIN when
an unplaced field is omitted from an Inventory write, audit events, workspace
and project isolation, permission denial, layout validation, designer license
loss, feature-off behavior and invalid stored layout fallback.

In a configured worktree, use the repository's isolated local test database
procedure and run the focused suites:

```sh
node scripts/test-db-for-worktree.ts
pnpm exec vitest run packages/studio/src/layout.test.ts apps/api/tests/orbit-studio.integration.test.ts
```

For a worktree that uses the main checkout's local environment, load that
configuration before Vitest as described in [Parallel worktrees](../README.md#parallel-worktrees).
The suite uses the worktree-specific database from `.runtime/test.env`.

The Chromium acceptance uses the same isolated database, a synthetic project
and a synthetic article. It covers the central System entry, library search,
pointer drag from the library and into a nested group, keyboard reorder, width
changes, undo and redo, an unsaved exit, preview, publication and restoration. The published layout renders
at desktop, tablet and handset widths. The test removes GTIN from the layout,
changes the article name through the published form, and verifies the stored
GTIN is preserved. The flag-off run also exercises the existing Inventory
article master suite.

```sh
ORBIT_CONFIG_FILE=/path/to/local.env E2E_STUDIO=on pnpm test:e2e:sidebar
ORBIT_CONFIG_FILE=/path/to/local.env E2E_STUDIO=off pnpm test:e2e:sidebar
```

Set `E2E_STUDIO_PRODUCTION=1` after `pnpm build` to validate the same scenario
against the locally built Next.js server. The scenario saves the editor and
published form screenshots under `.runtime/studio-evidence/`.

The production build places Puck and the designer in a dynamic chunk group.
Local Chromium observed those assets only after opening the editor and made no
requests to Puck services during the scenario. The measured group consisted of approximately 657 KiB of minified
JavaScript and 96 KiB of CSS, approximately 180 KiB and 14 KiB gzipped.
The Inventory form uses the native runtime renderer. The reference flag
defaults to `false` in the API and in both Compose variants.

## Local manual acceptance

Use the repository's [isolated worktree database procedure](../README.md#parallel-worktrees)
and enable `ORBIT_STUDIO_ARTICLE=true` on the local API process. To test the
central entry, also enable `ORBIT_ADMINISTRATION=true` and use a local system
administrator with project access. Use a project with Inventory active and
an appropriate Studio role. Create or select a synthetic
article with an optional field already populated.

1. Open System → Orbit Studio and choose the project and **Article – Master
   data**. Also check **Edit layout** on the full article page.
2. Search fields, group or reorder fields, change widths, and preview the
   result. Test drag and keyboard access. Switch the viewport or resize the
   browser. Verify that only example article values appear in Studio.
3. Save a draft and reload the editor. Open the article in a second tab before
   publication and check its current layout. Publish, reload the article and
   check the new arrangement. Save a change to an editable placed field.
   Verify the existing unplaced optional value remains after reload.
4. Trigger a concurrent edit from a second tab and check the conflict result.
   Check the warning after attempting to leave with unsaved changes. Try to
   publish without placing the article name in edit mode and verify the
   existing layout remains active.
5. Restore an earlier revision, then restore the standard. Check the resulting
   form after each reload. Repeat with a viewer and a second project to check
   the permission and scope boundaries.
6. Restart the local API with `ORBIT_STUDIO_ARTICLE=false` and reopen the same
   article. Verify the original form is available and the design link is
   absent. Re-enable locally and verify the layout history is still available.

## Studio 01 reference scope

Project members share a layout per view. The article list, quick details and
the sections outside the selected master-data area retain their existing form
composition. Studio schema v1 stores groups, sections, rows and columns as
ordered nodes. Tabs and record navigation trees can gain registered node types
and explicit schema migrations when their ownership and responsive behavior
are decided.

## Studio 02 detail layouts

Studio retains the API and revision tables introduced in Studio 01. The schema
version belongs to the layout document. Existing v1 records still render on
the advanced runtime. The editor can explicitly convert a v1 arrangement
to v2 and add navigation around the existing content. The conversion retains
field and group IDs, order, and widths. The storage layer accepts a compatible
older revision as a new publication on restore, keeping the historical row
intact. Updates to a delivered default never replace a custom publication.

The top-level v2 `layoutType` is one of `form`, `tabs`, `tree`, or `hybrid`.
Each view lists the types it supports. A tree contains navigation entries
with their own content and optional nested entries. A tabs layout has a tab
container, tabs, and a content slot per tab. A hybrid wraps tab containers
within navigation entries. The content grid keeps the twelve-column spans.
Optional group appearance uses bounded spacing and alignment tokens, a frame
switch, tablet and handset widths, and initial collapse state. The server and
the editor use the same containment rules. The default v2 limits are 150
nodes and nine levels, with bounded view-specific overrides. Protected v1
limits remain 100 nodes and six levels.

At runtime the existing context rail hosts Studio navigation for the supported
record slice. On phones the same entries use a labeled select. `studioSection`
and `studioTab` reference local stable IDs and pass through the same visibility
and authorization checks as a normal click. Invalid selections resolve to
a visible default or first eligible entry. Tabs use Orbit's accessible tab
controls. Selection updates the existing screen and never invokes the record
save. Form updates use the existing dirty state and route guards. An error
reveals the entry and tab containing the field, opens its collapsed ancestors,
and focuses the input. If an optional errored value was previously editable
and the custom layout later obscures it, the pilot can temporarily use the
authorized delivered controls for repair while retaining the same draft.
Unreachable or incompatible stored layouts resolve through the standard
fallback.

Inventory expands the full article master-data slice. The registered stock
overview reuses the loaded article positions and the existing quantity
summary. It performs no widget fetch or write. The second reference uses the
existing Business Partners Contacts form and its versioned `save_contact`
operation. It covers create and edit in the full workspace. Owner-controlled
partner addresses, general identity, and actions still follow their domain
save boundaries. This gives the second reference a production domain rule:
the selected preferred contact channel must be present. The same domain helper
validates that requirement in the browser and the CRM API. The layout
validator conservatively requires the possible identity and channel inputs to
remain unconditionally reachable. The article pilot uses its existing edit
and view modes. Article creation remains with the owning Inventory flow.

### How to register a complex component in Orbit Studio

Define a stable component ID, eligible entity and view keys, modes, permission,
optional license, widths, allowed scalar properties and cardinality. Document
data needs, the state owner, and synthetic preview behavior. For Inventory
`inventory.article.stock-overview` the adapter checks Inventory read rights
and article eligibility, then renders the existing read-only summary from the
already authorized record. Any future component with its own API or write
operation must retain its own server authorization, pending/error handling and
transaction semantics. Provide its approved license capability explicitly to
the runtime. Without that capability the component is hidden.

### How to register a Studio-enabled view

Register the fields, widget allowlist, form modes, conditional inputs and a
versioned delivered layout in the shared contract. Register the view at the
server composition root with its owning module's runtime permissions. Use a
default-off reference flag, native controls as the disabled fallback and
the active-layout endpoint for authorized runtime reads. Write independent
module, organization and project isolation tests. Treat the designer
entitlement independently from published layout rendering.

### How to define conditional presentation rules

Register typed context sources owned by the view, such as Inventory's
existing article type or the contact's preferred channel. Map only values
available to the current authorized actor. `null` represents an authorized
empty value. A missing or wrongly typed source cannot satisfy a comparison.
Use only registry-compatible equal, unequal, empty, not empty, greater,
less, contains, AND and OR nodes from the inspector. Use synthetic profiles
to preview conditions. Submit the same document to the authoritative
server validator. A rule restricts presentation and grants no data access.

### How to migrate Studio layouts

Keep a deterministic conversion in the shared core and test it against a
persisted earlier revision. Validate the original, adopt the target schema,
and validate again. Preserve IDs and ordering. The v1-to-v2 converter wraps
existing content without adding business data. A change of layout type that
would remove separately configured branches is rejected. Mark incompatible
documents in the designer and use the delivered version for runtime fallback.
Publish upgrades explicitly through the existing revision lock and audit
transaction. An older publication can be restored as a new revision.

### How to integrate an existing ERP form

Keep one owning draft instance above navigation and tabs. Supply the runtime
with field controls, permissions and display contexts. Wire save and discard
to the existing domain callbacks. Save only intentional changes across the
whole draft. Map existing field errors to stable IDs so the runtime can
reveal and focus the correct control. Keep independently saved domain
components independent. Test that changing tabs does not write or reload the
record, and that hidden optional values and prior edits survive navigation.

### Reference flags

`ORBIT_STUDIO_ARTICLE` retains the Studio 01 Article rollout.
`ORBIT_STUDIO_ADVANCED` enables the Article v2 designer and runtime while the
article pilot is on. The advanced flag can be turned off while keeping v1
support. `ORBIT_STUDIO_PARTNER` independently enables the CRM contact view.
All three default to false. Disabling a reference preserves its revisions.

```sh
ORBIT_CONFIG_FILE=/path/to/local.env E2E_STUDIO=advanced pnpm test:e2e:sidebar
ORBIT_CONFIG_FILE=/path/to/local.env E2E_STUDIO=on pnpm test:e2e:sidebar
ORBIT_CONFIG_FILE=/path/to/local.env E2E_STUDIO=off pnpm test:e2e:sidebar
```

For manual acceptance, use a synthetic project and an owner or editor with
the appropriate Studio and module rights.

1. Enable `ORBIT_STUDIO_ARTICLE` and `ORBIT_STUDIO_ADVANCED` locally. In the
   full Inventory article workspace, open **Master data → Edit layout**.
   Convert the existing form to **Tree and tabs** and inspect the Outline.
   Add a nested entry and tabs with content slots. Move an optional field
   between slots and check undo, redo and the diagnostic links.
2. Add the stock overview to a separate entry. Apply the registered item type
   rule and switch between the stock and service sample records in Preview.
   Check the desktop, tablet and phone presets, then save and publish the draft.
3. Reopen the article. Change the name and an identifier in separate areas.
   Save with an invalid GTIN while a different entry is active. The form
   should reveal and focus the identifier. Correct it, save and reload.
   Verify the stock entry's deep link and the phone section selector.
4. Enable `ORBIT_STUDIO_PARTNER` locally and open **Business Partners →
   Contacts** in the full workspace. Publish a hybrid layout and create or
   edit a contact. Set a preferred channel, omit its value and try to save
   from another area. The existing validation should expose the channel tab
   and focus the matching input. Set the value and save the complete draft.
5. Restore an older layout version. On Inventory, compare a restored v1
   publication with `ORBIT_STUDIO_ADVANCED` off and the original form with
   the article flag also off. Disable the CRM flag and confirm its native
   dialog. Re-enable locally and check that layout history is still present.

Studio 03 can apply the validated ownership boundaries to the rest of the
article workspace. Prioritize a permissions-and-data contract for each
additional native panel and protect the distinct save boundaries for stock
bookings, assets, and variant actions.

## Studio 03 full article workspace

`inventory.article.detail` describes the full Inventory record. The original
`inventory.article.general` view keeps its own revision history and field IDs.
`ORBIT_STUDIO_ARTICLE_FULL` defaults to `false` independently of the older
pilot flags. When it is disabled, the full article opens the original or pilot
workspace for the active configuration. No Studio migration rewrites a pilot
revision. Both views use the same validated JSON layout and revision storage.

The full layout covers the current article master, identifiers, localized rich
text, classification, field rules, variants, stock, supplier sources, sets,
relations, safety, and media or documents. Panels with no active data owner or
permissions are omitted from runtime navigation. Existing create and quick-edit
entry points retain their domain workflows. Lifecycle changes and the shared
record save remain protected controls. Separate confirmations, version checks,
authorization and save boundaries remain with their native Inventory or
Purchasing component. The article shell warns before leaving with unsaved
Studio variant inheritance. Its edits use the variant panel’s own save action.

The shared validator requires the article name and keeps the customs code
reachable in edit mode because the existing domain may require it. Dynamic
attribute rules depend on category assignments and the current entity. The
protected native workflow remains the recovery path if a customized layout
omits a required category editor, dynamic attribute or a field needed to repair
an invalid value. Presentation rules never make a hidden field writable or grant
access to a purchasing panel.

When registering a new component, identify its actual lease on the owning state:

| Example | Runtime contract |
| --- | --- |
| Categories and primary category | Render the existing controlled panel against the shared article draft. Validate its assignment and retain sparse save semantics. |
| Stock positions and summary | Reuse authorized record or ledger reads. The rendered view cannot initiate a movement. |
| Bill of materials | Preserve the separate bundle draft, authorization, version, save and conflict handling. |
| Stock booking, media and datasheets | The registry declares placement and a synthetic preview. Only the native visibly invoked action may call the existing booking or file operation. |
| Supplier sources | Require the owning project module, its entitlement and purchasing access before mounting. Each read, compare and write retains its server permission. |

Register the stable ID, supported modes, data requirements, access, minimum
width, allowed properties and resource ownership in the component registry.
Supply the owning renderer and a synthetic preview. Test every action that can
have a side effect. For a locale-specific delivered view use stable node IDs so
published layouts and deep links keep their meaning.

The [implementation record](plans/ORBIT_STUDIO_03.md) provides the coverage
matrix, exceptions, local verification and manual acceptance steps.

## Studio 04 table layouts

`ORBIT_STUDIO_TABLES` defaults to `false`. When enabled, Orbit Studio lists the
registered project tables next to the form layouts. Each native table retains
its data adapter and semantic HTML table. The specialized editor works with
column and filter IDs and a synthetic preview. Puck remains responsible for
composition of detail layouts. A table inside a registered detail component
uses its own Studio layout history.

The first tables are `inventory.article.list`, `crm.partner.list` and
`inventory.article.stock`. The [table catalog](erp/requirements/orbit-studio-04-table-catalog.md)
lists their 66 active columns, 45 filters, 40 sort keys, protected controls and
exceptions. The [coverage matrix](erp/requirements/orbit-studio-04-coverage.json)
is checked against the registries by a unit test.

Schema 1 stores `tableId`, ordered column IDs, visibility, bounded widths, pinning,
approved formatting and alignment, registered sort IDs and directions, approved
filter options and presentation tokens. The existing Studio layout head stores
the project and organization, and its revisions store draft/published state,
version and audit metadata. Server-side validation precedes changes. Publication
uses the same project transaction and expected revision as forms. Reset uses
metadata for the delivered standard. On incompatible stored data the active
endpoint uses the allowed standard configuration. Deprecated or removed optional
placements are reconciled on read. New optional IDs are offered in the library
while custom publications keep their saved placements.

Personal preferences store a user's quick layout and up to 12 named views in the
existing user-scoped project preference model. The personal revision protects
multiple browser tabs from overwriting one another. A displayed table uses the
selected personal view, quick preference or project layout. The configured
personal default is selected when the table opens. Compatible old column order,
visibility, widths and sort are imported on read if the user has no table
preferences yet. A personal save never changes the publication or old settings.
The original table uses its original preferences when the flag is disabled.
Designer entitlement is checked for Studio operations. An authorized table user
can read a published runtime and manage personal preferences without that
entitlement.

### How to register a Studio table

Declare the stable table and view IDs, owning module, entity, localized names,
license and read/write permissions in `packages/studio/src/table-references.ts`.
Declare an adapter ID for the owning native API or parent record. Register the
availability gate and permissions at the API composition root. Bind the native
frontend table to `useStudioTable` and `StudioTableTools`. Keep the native entry
point usable without a publication, with the flag disabled, or after an error.
Use a server sort applied before pagination, existing row identity and the
module's query contract. Test that changing the layout does not add domain
writes or fetch a result set beyond its page. Only declare export modes that
already have an independently authorized endpoint.

### How to register a table column

Use a stable Column ID and refer to a Field ID when they share the same business
meaning. Set widths, alignment and format bounds, synthetic samples, lifecycle
status and permission metadata. Every column is mapped to the authorized row by
the data owner. A table may use existing cell components for status, media or
links. Only pass trusted module-provided links and authorized image resources to
these components. Use the existing locale rules for quantities and dates. Keep
a protected identifier visible. When adding an optional column, preserve the
shape of existing custom layouts and add a registry coverage case.

### How to register a table filter

Declare a stable Filter ID, its allowed operator and operand types, query key
and owning source. Map registered defaults to the existing typed query builder.
Domain controls render and validate the actual query. Where a filter depends on
category-specific inputs, keep those inputs in the native editor and record that
rule in the catalog. Keep category navigation and explicit user search available.
Test unsupported operators, unregistered keys and combinations of dependent
filters against the existing API. Empty and invalid defaults must not widen
access or silently move sorting to the browser.

### How to integrate a table into a Studio component

Keep the component's original context and data source. Use a separate table ID
and call the table hook inside the owner component so the table layout is read
only when the panel mounts. Keep booking, editing and lifecycle actions outside
the read-only table. The concrete example is the stock-position list in the
Inventory article's Studio panel, with its own publication and user preferences.

### How to protect sensitive table data

Gate the table and restricted metadata through the owning module's permission
and entitlement checks, independently of the designer license. Define row reads
and exports on the server. Hiding a column never determines the projected row.
Avoid adding per-cell data requests or joining values from a more restricted
endpoint to populate an optional column. Protected data may affect a search,
filter, sort or export only when the owning server authorizes that operation.
Inventory protects Purchasing costs by leaving them in the existing Purchasing
workflow. CRM exposes the projected partner directory to its own eligible roles.

See the [AP04 implementation record](plans/ORBIT_STUDIO_04.md) for deployment
flag behavior, local acceptance and performance evidence.

## Studio 05 quick edit workspaces

Studio 05 makes the lower Inventory and CRM workspaces configurable through a dedicated view. In Inventory the keys `inventory.article.list`, `inventory.article.quick` and `inventory.article.detail` identify the article table, lower pane and full detail respectively. The keys have independent revision history. The CRM partner directory pairs `crm.partner.list` with the read-only `crm.partner.quick` view. The default-off API flag is `ORBIT_STUDIO_QUICK_EDIT`. Module access, designer permissions and product licensing still apply independently.

### How to register a quick edit view

Define a stable quick view key in `packages/studio/src`, an explicit field and component allowlist, and a validated standard layout. Prefer tabs organized for routine work in a narrow pane. Register the view alongside the owning module in the API composition root. The Puck editor, synthetic previews, versioning, draft publication and restore use the existing Studio routes. Put Save, Discard, navigation, and access-dependent layout actions outside configurable content.

### How to reuse fields across quick and full detail

Use the full view's field registry ID and native binding for all supported fields. Declare which view and mode supports each component. Keep ERP writes and validation on the existing domain route. Document write permissions, conditional and category-required inputs, and how the user can repair errors in a tab, native section or the full detail. Check [Inventory coverage](erp/requirements/orbit-studio-05-coverage.json) whenever registered fields or components change.

### How to connect a shared editor to a workspace

Pass the list, selected record content and accessible labels to `MasterDetailWorkspace`. Pass user, workspace, project and view key only for presentation preferences. The module owns all queries and selection. Load one matching detail record, reject stale responses and use its existing sparse, versioned draft. The article draft can follow the same record into the authorized full view. Separate transactions, uploads and draft owners retain their own actions and guards. Use `useRecordTransition` before record or query context changes and verify that layout changes do not initiate domain writes.

### Article pricing in full and quick layouts

The full article uses one Studio rail. The standard places **Prices &
calculation** directly after **Master data**. This group contains the
price overview, sales prices and tiers, purchase prices, customer conditions,
calculation and price history. Supplier sources remain available to authorized
Purchasing readers. Each price destination applies the capability of its owning
module before mounting. Confirmed price context, calculation basis and revision
refresh are shared across price sections for the open record.

**Price overview** shows the standard selling price, gross profit and margin
using the native quote and selected cost basis. Price details, the calculation
basis and preview parameters can be expanded separately. **Sales prices**
offers direct net or gross entry for the standard price, and net entry for
another sales list, recommended retail price and minimum selling price. Gross
entry requires an explicit VAT rate and publishes the converted net amount.
**Advanced price rules and tiers** retains the full rule and variant editors,
including scheduled and ambiguous rules. Works in project, organization, role
and user article layouts through the same component IDs and authorizations.

**Purchase prices** links an existing registered supplier or registers one
through the Purchasing partner flow. Add the supplier item number to connect
the source, then enter or revise its price. The price editor preserves each
supplier's units, currency and existing purchase terms when editing. The
advanced comparison and supplier price history remain available. Direct
price drafts use the article's record transition guard and publish separately
from article master data. See [Direct article pricing](erp/Orbit_ERP_Preismanagement/PR/PR04_ARTICLE_PRICE_ENTRY.md).

Published and personal layouts keep their stored IDs, rules and placements.
The runtime supplies unplaced registered components in the same rail. Price
components join the existing pricing group, or the runtime adds a group after
the saved **Master data** placement when present. Other functions appear under
**More article sections**. Form and tabs profiles retain their original content as the default
destination. The runtime additions are independent of saved layout revisions.
Legacy `articleSection` and safety links resolve to the permitted component and
its tab in the current layout. The authorized native workspace is the fallback
when full Studio is disabled, the layout is unusable, or a required link or
draft correction cannot reach its component.

The Quick **Prices** tab shows the current Sales quote and lets authorized
Sales users enter or revise the simple net price on the active standard list.
Review and publication use the native Sales actions and separate permissions.
Scheduled successors, inherited or derived prices, campaigns and tiers remain
available in the full workspace. Purchasing price readers see preferred and
accepted costs. Purchasing writers can link or register a supplier, enter its
supplier item number and create or revise a source price without leaving
Quick edit. The record transition guard covers the independent Sales and
Purchasing drafts. Both publish through their owning price service.
Existing Quick layout component IDs still apply. The native price tab is
available if the layout omits a price component or Quick Studio is disabled.
[PR07 browser acceptance](erp/Orbit_ERP_Preismanagement/PR/PR07_ACCEPTANCE.md).

### How to place a Studio table in a quick view

Register the authorized native table as a complex component eligible for quick view and reuse its AP04 table ID for layout, columns and preference resolution. Pass the already authorized data from the parent where available. For example, the quick stock-position component shares the published stock table with the full article. Keep stock mutations with the native Inventory action. Provide a separate table view key only when different publications are a product requirement.

### How to handle validation and protected operations

When a field or component is visible, route the validation feedback to its location, expand a collapsed pane and focus the input. Preserve the same record draft when an authorized native view must repair fields the Studio layout omitted. Private operations retain their own save boundaries and may prevent shared Save and continue while they have unsaved inputs. Observe existing role and license gates before requesting or rendering sensitive data. Test view-only users, unavailable modules, stale versions and malformed layout references against the APIs.

See [AP Studio 05 plan and local acceptance](plans/ORBIT_STUDIO_05.md) for the architecture, validation results and manual check.

## Studio 06 layout profiles

Project-scoped layout profiles group published forms, tables and quick views. An organization owner can export an eligible profile's presentation as an organization template and apply it as a new project draft. A project admin reviews and publishes the copy. Existing published layouts remain the project's baseline. Table preferences and privately adjusted forms use the existing user-scoped preference storage.

### How to register a profile-enabled view

Register the view in the Studio composition root with its stable key, presentation kind and existing business read/write permissions. Preserve the canonical Field, Component, Table, Column and Filter registry IDs. Profile administration uses the same registration availability and entitlement checks as Studio. Supply a validated standard layout and retain required fields, stable actions and appropriate synthetic examples.

### How Studio resolves layouts

For each registered view the runtime considers an explicit user assignment, an authorized personal choice, a matching existing role, an explicitly published project profile default, the project's published layout, a project-applied organization template, and the delivered standard. A valid personal variant is applied last, after its base and policy have been evaluated. Missing entries fall through per view. A pinned reference uses an exact previously published revision. Incompatible references and equal-priority conflicts fall back with a diagnostic. The runtime exposes the selected profile and the effective layout source.

### How to assign a layout profile

Create the draft in System → Orbit Studio → Layout profiles. Add eligible views and optionally assign existing project roles, module roles or current members. Supply a priority where applicable. A person can choose a published and explicitly offered profile only while the project permits it and they satisfy its assignments. Help text and previews use synthetic examples. Publish the draft after reviewing the target views and policies.

### How to configure personal customization policies

Use the policy to allow or restrict column visibility, order, width, pinning, filters, sorting, saved views, profile choice and registered form changes. Form customization requires explicit enablement and the designer entitlement. Individual dimensions can control field arrangement, optional visibility, tab order and personal groups. Locked node IDs preserve protected paths and descendants. An applicable parent restriction wins. The server validates previously saved user state against the effective policy again on read.

### How to preserve preferences when updating a layout

Keep existing stable IDs. AP04's original project table preference and named views remain under their original keys. An active profile uses the same storage and optimistic revision contract with a distinct table/profile key. If layout context changes, stale writes conflict. Personal forms track their validated basis and use a conservative rebase. Unresolved changes remain saved privately and the effective display uses the current permitted base. Reset returns the current basis. Devices still own the AP05 split preferences.

### How layout titles follow the interface language

Studio resolves delivered navigation, group, tab and heading titles in the
current interface language. The same lookup serves the record rail, mobile
selector, editor canvas, outline and preview. Registered components use their
bilingual registry labels. A language switch leaves the saved layout, draft,
profile revision and active section or tab IDs intact.

For an older saved layout, Studio recognizes a known delivered title by its
view, placement ID, compatible node kind and exact German or English caption.
Other captions are displayed as saved. An old caption identical to the
delivered caption is treated as standard because older layouts did not record
the author's intent. Editing a title in Studio now records it as custom, even
if the entered text matches a delivered title. Newly inserted default headings
and navigation nodes retain their component title source.

When registering another localized form, include its delivered layout factory
in the [Studio title catalog](../packages/studio/src/layout-titles.ts).
Keep stable placement IDs and any legacy title pairs needed for released
layouts.

### How to update a published layout

Open the existing layout in Orbit Studio and choose **Update layout**. Review
the result, save the draft and publish it with the existing publication
permission. Studio applies the update to the current editor contents, including
unsaved adjustments. The publication receives a new revision and the previous
one is available in **Layout versions** for restore.

For project-default, role and user profiles, open the assigned form in
**Views** and update it there. Use **Apply layout to draft**, then save and
publish the profile. A pinned layout is copied from its exact revision into the
new profile draft. Assignments, customization policy and the original pin in
the previous profile revision are preserved. For an organization template,
apply the template to a project, update and publish the resulting profile, and
save the publication as a new organization template. Existing template
snapshots and previously applied copies keep their history.

The first update, `inventory.article.detail.pricing.v1`, adds missing price
overview, Sales pricing, purchase prices, customer conditions, calculation and
history components. It detects existing placements by registered component ID.
Existing labels, rules, order and placement IDs are preserved. Tree and hybrid
layouts extend the pricing navigation. Tabs gain the missing price tabs and
forms gain a pricing section. Legacy form layouts use the supported schema
conversion. A complete layout has no pending update. A proposal that exceeds
the layout limits or fails validation leaves the current draft intact.

When a shared layout is published, Studio rebases permitted personal changes
onto the new basis. Existing personal form order and sizes can be reapplied
when the shared change appends new controls. The rebased layout still has to
pass the effective personal policy. On conflict, the saved personal version is
retained and Studio displays the valid shared basis with a diagnostic.

### How to protect profile and tenant boundaries

The owning business route authorizes the current membership and module before reading any active layout. Exact references are restricted to the same project and view. Organization templates are created by workspace owners and stripped of project-specific values before reuse. Publishing a template copy creates a new project-owned revision. The application role is constrained by FORCE RLS, composite foreign keys and immutable revision grants. Administration and personal editing use the designer license. Published layouts can render without that license while the underlying business view remains authorized.

See [AP Studio 06](plans/ORBIT_STUDIO_06.md) for the architecture, migration and local acceptance.

## Studio 07 partner master workspaces

AP07 connects the native CRM, Sales and Purchasing workspaces. Each module has
a separately configurable list, quick editor and detail layout. The existing
CRM contact editor and readonly quick pilot retain their stable keys and
revisions. AP07 uses these keys:

| Owner | List layout | Quick editor | Full detail |
| --- | --- | --- | --- |
| CRM | `crm.partner.list` | `crm.partner.quick-edit` | `crm.partner.detail` |
| Sales | `sales.customer.list` | `sales.customer.quick` | `sales.customer.detail` |
| Purchasing | `purchasing.supplier.list` | `purchasing.supplier.quick` | `purchasing.supplier.detail` |

Sales keeps the table registry ID and legacy preference key `sales.customers`
with `sales.customer.list` as its layout view key. Buying uses
`purchasing.suppliers` for pre-Studio preferences. Existing widths, visible
columns and compatible single sorting are read on the initial personal
configuration. Named views and current profile rules use the existing
Studio preference store.

The feature flags `ORBIT_STUDIO_PARTNER_FULL`, `ORBIT_STUDIO_CUSTOMERS`
and `ORBIT_STUDIO_SUPPLIERS` default off. Each enables its registered
forms and tables independently of the earlier Inventory and CRM pilot
flags. When `ORBIT_STUDIO_PROFILES` is enabled, these views use the same
project, role, user, organization and personal resolution as AP06. The
reference documents for Sales, Purchasing and Warehouse are synthetic
configuration examples. Filter their view entries against an authorized
catalog before using them in a project with an incomplete module set.
Module activation and entitlement remain independent of all Studio flags.

### Data and action ownership

Canonical partner identity stays in CRM. Sales and Purchasing profile IDs,
numbers, versions and lifecycle status stay with their respective modules.
The global partner block is visible separately from both profile states.
CRM address and contact operations keep their audiences and their expected
partner version. The contact pilot retains all stable field IDs and
preferred-channel validation. CRM tax updates, Finance accounting numbers,
native registration and numbering, Purchasing price and import approvals,
and source history links keep the original module authority and save action.
Layout changes, designer preview and restoration only use the Studio API.

In the CRM detail layout, child address and contact tables configure the
existing authorized arrays. In Purchasing, source, price-edition and external
stock tables use native queries and retain protected native editors and
action controls. Inventory-dependent supplier tables require effective
Inventory availability as well as native Purchasing access. Histories and
their document links keep their native projections, paging and exact domain
checks. Existing sensitive document writers and complex edit surfaces are
cataloged with their exceptions.

See the [AP07 plan](plans/ORBIT_STUDIO_07.md),
[coverage and catalogs](erp/requirements/orbit-studio-07-coverage.json),
and [integration standard for future ERP modules](erp/requirements/orbit-studio-07-integration-guide.md).

## Studio 09 dashboards

Open **System → Orbit Studio → Dashboards** and select a project and dashboard.
The project layout editor supports draft, publish, version history, restore
and restoration of the delivered default. The workspace links to the
effective dashboard. Members use **Edit dashboard** on the dashboard for
their own layouts. Profiles have dashboard entries and may point to a
released revision, choose the delivered default, or contain an inline
dashboard layout. Their rules cover widget selection, position, size,
configuration, sections and adding widgets to the project home.

The Dashboard Registry, Widget Registry and versioned layout contract live
in [dashboard.ts](../packages/studio/src/dashboard.ts). The
[machine-readable catalog](orbit-dashboard-catalog.json) contains the
registered dashboards, standard layouts, placement targets and widget
metadata. Schema v1 stores ordered sections and widget instances,
with a stable definition reference and separate stable instance ID. It
stores validated settings and width/height options. JSON contains no
business records or arbitrary URLs. The same section and widget order
flows into the 12-column desktop, 6-column tablet and 1-column mobile
grids. CSS automatically places each card and prevents overlap.
The editor supports drag handles, keyboard controls, direct size choices,
undo and redo. Its preview renders sample data from the widget category.

Shared drafts and publications use the existing Studio layout head,
revision transactions and audit trail. Runtime uses the AP06 resolver
for user assignments, profile choice, role, project and organization
precedence. Personal layouts are separately revisioned in the
per-member project preferences. The write requires both the personal
revision and a token for the current authorized base. An incompatible or
locked personal layout stays stored while the resolved base is shown.
Project layout and runtime credentials keep their separate module,
project and designer access checks.

### How to register a dashboard

Add a dashboard definition with a durable ID, localized name and
description, area, project route, version and existing owner-module or
ERP target gate. Supply a standard layout with known widgets eligible
for that dashboard. The shell uses the shared area route and the
authorized catalog. For ERP, use the existing registered target and
its permission. Add the source to the acceptance fixture and test the
off-flag path and direct link behavior.

### How to register a widget

1. Identify the existing read-only data source, owner module, tenant
   boundary, entitlement, permission and allowable feature state.
2. Document what each metric counts, its provenance and period, how
   data freshness is communicated, and how the renderer represents
   a missing value and a measured zero.
3. Add a stable definition ID to the shared registry. Declare its type,
   icon, sizes, filter/period options, visualization options, refresh
   cadence, allowed dashboards, navigation target, repeat behavior
   and version. Keep carried-forward Home IDs stable.
4. Contribute the renderer via the owning web manifest's
   `homeWidgets`. New Studio-only renderers use
   [studioWidgetContribution](../apps/web/src/platform/dashboard/widget-registration.ts).
   New definitions appear in authorized designers after registration.
   Supply synthetic preview behavior for the appropriate type.
5. Exercise authorization, placement, configuration, stale requests
   and denied or missing data. Update this guide and regenerate the
   machine-readable catalog with
   `pnpm exec tsx scripts/export-dashboard-catalog.ts`.

### SEO widgets

The SEO dashboard shows registered cards for organic performance, conversion
trends, goals, keyword opportunities, rankings, competitors, the editorial
pipeline, open measures, completed optimizations, technical findings,
freshness and provider usage. The SEO module passes the selected website
to the shared dashboard grid. Without Studio, the SEO workspace renders
the delivered widget order through the same grid. The area dashboard and optional project
Home placements default to the first authorized website with a Search
Console binding, then the first authorized website. Each card displays
its website and opens the corresponding SEO view.

Card metrics use the project and website-scoped SEO Strategy API. Search
Console supplies stored click and impression totals. The analytics adapter
supplies organic conversion totals and includes a previous period when
the source, covered periods and attribution are comparable. The remaining
cards use stored Orbit SEO records, tracked rankings, audit findings, sync
health and settled DataForSEO usage. The usage card requires SEO management
permission. Several cards share a read through the Studio request loader.
Available data carries a source and, when available, the latest
observation date. A measured zero is displayed as zero. Missing or
incomplete evidence is labeled separately. Studio previews use synthetic
data.

### How to configure widget instances

Keep size, title, description and approved options on the instance.
Only the registered option set passes the API validator. A repeated
Matomo chart has its own instance ID and can use its own period and
metric. Dashboard filters apply only to compatible, inheriting widgets.
Customizations contain presentation settings. Refer the user to the
source's authorized native workspace for account or entity selection.

### How to expose a widget on the global dashboard

Include `orbit.home` among its allowed dashboard IDs. The runtime
action copies the authorized instance settings and saved effective
supported filters into a separate personal Home placement.
The server verifies both layouts, access, policy and the latest
revisions. Section position and future settings are independently
editable. Keep optional widgets out of the default unless they serve
a project-wide workflow.

### How to integrate a widget with layout profiles

Create or select a layout profile in the current project. Add the
dashboard as a view. Choose the delivered standard, a published revision
or an inline dashboard layout. Assign an existing user or role or use an
approved organization template. Set the applicable personal permissions
before publishing. Retain the AP06 resolver and its inherited restrictions
in new dashboard types.

### How to protect widget data

Resolve authorized widget IDs on the server before rendering. Keep the
owning API's project and entity gates on each read and use only
registered drill-down targets. Hidden and removed module placements
stay in storage and are filtered from responses. Per-mailbox access
stays with Webmail. Use a separate error boundary around each renderer.
Studio previews should import only example components.

### How to implement widget refresh and caching

Use [WidgetResource](../apps/web/src/platform/ui/widget-resource.tsx)
for new card-shaped data sources. Its Studio branch bounds concurrent
reads to four per dashboard and shares identical in-flight results within
the mounted project, user and access context. The request URL includes
only registered query dimensions. It aborts obsolete work when the last
subscriber leaves. Widgets wake when visible, refresh manually and upon
workspace revision changes, and use periodic refresh only if enabled
for that instance. Dashboard-wide filters update only the affected reads.
Source response dates and retrieval timestamps describe different events.
For external metrics, query previously synchronized data through the
owning API. Legacy custom cards keep their source-specific loaders.

See the [AP09 audit and local verification](plans/ORBIT_STUDIO_09.md)
for compatibility, evidence and remaining source dependencies.
