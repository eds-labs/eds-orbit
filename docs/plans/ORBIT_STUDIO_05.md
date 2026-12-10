# Orbit Studio 05 · Quick edit workspaces

AP05 starts from [AP04 production commit 53432b5](https://github.com/eds-labs/eds-orbit/commit/53432b5f7b5d6457a9a13865c55483d3ef7338f3). The [GitHub Acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/48399387346) passed all four jobs before implementation began.

## AP05.1 · Workspace and navigation

The Inventory article directory already combines a category tree, an AP04 table and an inline article workspace. That directory owns selection and sends category, search, sort and pagination parameters to the existing list API. The article detail page and inline editor share the native Inventory binding. CRM provides a second existing list with an inline partner workspace and an independently authorized record API. The AP04 table preferences service is specific to table definitions and their revisions.

`MasterDetailWorkspace` adds a resizable lower pane around these existing list and detail surfaces. The list continues to supply the selected record, and the workspace owns the split controls and their presentation state. Desktop uses independently scrollable regions. Narrow screens stack the list and details. The workspace keeps mounted content through collapse, expansion and maximization. The divider supports pointer dragging and Arrow, Home and End keys. The header exposes controls for collapse and maximize, and opening validation feedback can reveal a collapsed pane.

Height, collapsed state and the optional last tab ID are stored on the current device under the user, organization, project and view key. The workspace validates the height and tab ID before restoring them and renders usable defaults when storage is disabled. Selection and CRM and ERP field values stay in the owning workspace. Maximization applies to the current session.

## AP05.2 · Studio registration

The existing Puck surface edits `inventory.article.quick` and `crm.partner.quick` through the same scope, validated schema-2 layout, optimistic revision, audited publication and restore endpoints as AP03. Studio discovers the registered views even if the earlier pilot, advanced and table flags are disabled. The delivered German and English tab layouts are used as the standard fallback. Protected domain actions remain part of the original workspace. The Inventory layout supports the existing field and component condition model, groups and the responsive grid.

Inventory exposes 20 existing field IDs and 15 eligible complex components. Five can stage values in the shared draft (classification, categories, attributes, identifiers, and units). Ten are read-only in the quick editor. Content, bundle editing, relations and safety stay in the native full workflow. Stock booking remains a protected, independently confirmed action. The existing stock position table can resolve its AP04 layout in either Inventory surface. The [coverage matrix](../erp/requirements/orbit-studio-05-coverage.json) records the disposition of all AP03 components.

The delivered Inventory tabs are Master data, Commercial data, Stock, Variants and Media. The commercial tab uses existing eligibility and licensed supplier data. Article-level prices, margins and historical event feeds are omitted because AP05 does not add a separately approved projection. Media and documents use the existing authorized reads. File mutations, variant configuration and inventory movements remain in the native domain workflow.

CRM is the second reference because its AP04 partner list already has its own authorizations, selected record and detail API. The quick summary, addresses and contacts use the existing authorized response. The quick Studio view is read-only. The ordinary CRM tabs and full editor keep their current write contracts.

`ORBIT_STUDIO_QUICK_EDIT` defaults to false. With the flag disabled the native panes remain available. Running the flag independently does not activate the AP03 full detail or AP04 tables. There are no new packages, database schema changes, migrations or routes.
