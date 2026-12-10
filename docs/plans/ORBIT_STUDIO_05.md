# Orbit Studio 05 · Quick edit workspaces

AP05 starts from [AP04 production commit 53432b5](https://github.com/eds-labs/eds-orbit/commit/53432b5f7b5d6457a9a13865c55483d3ef7338f3). The [GitHub Acceptance run](https://github.com/eds-labs/eds-orbit/actions/runs/48399387346) passed all four jobs before implementation began.

## AP05.1 · Workspace and navigation

The Inventory article directory already combines a category tree, an AP04 table and an inline article workspace. That directory owns selection and sends category, search, sort and pagination parameters to the existing list API. The article detail page and inline editor share the native Inventory binding. CRM provides a second existing list with an inline partner workspace and an independently authorized record API. The AP04 table preferences service is specific to table definitions and their revisions.

`MasterDetailWorkspace` adds a resizable lower pane around these existing list and detail surfaces. The list continues to supply the selected record, and the workspace owns the split controls and their presentation state. Desktop uses independently scrollable regions. Narrow screens stack the list and details. The workspace keeps mounted content through collapse, expansion and maximization. The divider supports pointer dragging and Arrow, Home and End keys. The header exposes controls for collapse and maximize, and opening validation feedback can reveal a collapsed pane.

Height, collapsed state and the optional last tab ID are stored on the current device under the user, organization, project and view key. The workspace validates the height and tab ID before restoring them and renders usable defaults when storage is disabled. Selection and CRM and ERP field values stay in the owning workspace. Maximization applies to the current session.
