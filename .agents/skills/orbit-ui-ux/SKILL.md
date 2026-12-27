---
name: orbit-ui-ux
description: Build, refine, or review UI and UX in the EDS Orbit web app, including module views, sidebar and mobile navigation, and administration. Use for inconsistent spacing, alignment, iconography, list and table layout, personal table views, record editing, and mobile rendering.
---

# Orbit UI/UX

## Name

`orbit-ui-ux`

## Zweck

Keep Orbit's web app consistent across modules, administration and mobile navigation.

## Auslöser

Use this skill for Orbit web UI implementation, responsive fixes and visual reviews.

## Voraussetzungen

Start with the [Orbit design system](../../../docs/DESIGN_SYSTEM.md). Use its Arctic Blue / Liquid Glass palette, typography and appearance modes. For changes to the shell, home, module navigation or settings, also read the [navigation and layout spec](../../../docs/superpowers/specs/2026-10-18-orbit-ui-restructure-design.md) alongside the current design system and implementation.

For Inventory article and stock workspaces, and when applying the pattern to ERP records, also use [`orbit-erp-ui`](../orbit-erp-ui/SKILL.md).

## Vorgehen

### Reuse Orbit patterns

- Read the affected view and a comparable Orbit view in the same shell. New Orbit UI uses the [canonical primitives and patterns](../../../docs/DESIGN_SYSTEM.md#canonical-primitives-and-patterns). Use the signed-in `/design-system` catalog to check variants, states and examples. Extend the shared component when multiple views need a reusable variant. Keep module-specific layout and workflow in the owning module.
- Use semantic ODS roles for spacing, surfaces, focus and color. Align headings, toolbars, notices and list content to their container's inset. Keep spacing within a row tighter than the gap between sections, and use the shared layout's padding and gaps to keep wrapped content on the same text column.
- Use Lucide outline icons at the existing component sizes. Follow [navigation-icons.ts](../../../apps/web/src/platform/shell/navigation-icons.ts) for module and settings groups so the same concept uses the same icon in the sidebar, mobile drawer, settings and overview cards. Use shared button variants for actions. Give icon-only controls localized accessible names and hide redundant decorative icons from assistive technology.
- Structure list rows around a readable title, secondary metadata, a text status when relevant, and a predictable action position. Keep comparable rows aligned and let longer titles and labels grow vertically. Keep route links and action buttons separately operable. Use tables for comparing columns and preserve their headers and sort controls.
- Keep page headings, forms and data states consistent across views. Use existing loading, empty, error, disabled and pending patterns where applicable. Preserve keyboard access, visible focus, localized labels, deep links and permission-based controls.

### Use the full page width

- Use the dashboard as the layout reference. Let page sections, forms, lists and tables fill the available content area and start headings, content and empty states at their shared left inset. This applies to every module, the settings center and standalone pages. Use the responsive page gutters in the shared shell. Keep the settings section rail and other functional columns within that layout.
- Keep width limits within the components that need them for readable prose, compact controls or overlays. Let tables that need wider columns scroll within their own region.

### Compose business record workspaces

Use the [ODS 06 Inventory article reference](../../../docs/evidence/ODS_06_ERP_PILOT.md) and [ODS 06.1 hardening evidence](../../../docs/evidence/ODS_06_1_PILOT_HARDENING.md) when composing the list, Quick Edit and full detail together. Review list loading, menu and return focus, action order and the actual rendered contrast with Studio on and off.

Follow the [approved workspace pattern](../../../docs/DESIGN_SYSTEM.md#business-record-workspaces). On wide screens, place context navigation immediately after the global sidebar, then the workspace. In list mode, the context navigation shows categories, groups or saved views. Use a tree when the domain has a meaningful hierarchy and a simple list for flat groups. Place the list or table above a height-adjustable tabbed quick-detail and edit pane. In full-record mode, put record-section navigation in the same slot and the record header and complete editor to its right.

- Opt in to the shared compact density for dense ERP split views. Keep protected actions reachable with the Assistant sheet open and with a short viewport. Check actual hit targets and each pane’s scroll ownership. Apply the shared disabled `Button` and link contract to actions that can be unavailable.
- Give business tables controls to show or hide columns, reorder and resize them, sort ascending or descending, and reset to sensible defaults. Persist view preferences through a contract scoped to the signed-in user, stable list ID, and applicable organization and project. Follow the design system's storage rules. Use stable column IDs independent of translations. Reconcile saved preferences against the current allowed columns and supported sorts, discard unknown or forbidden entries, and keep the server's permissions authoritative.
- Apply filters and sorting to the entire authorized result set. A paginated list needs a server query contract that applies both before pagination and keeps ordering deterministic across pages. Preserve semantic headers and set `aria-sort` on the active sort header. Provide labeled controls for reordering, resizing and resetting with a keyboard. Give the pane divider a labeled keyboard resize interaction with visible focus.
- Track the active record by its stable scoped ID independently of row position and bulk selection. On return from the full editor, restore the category or active view, filters, sort, columns, page, scroll position and selected row where it remains visible and authorized. If the record moved or access changed, announce the change and focus the list heading or another logical control.
- Share field components, validation and API adapters across quick and full edit. Keep one coherent draft for the record across both modes. Keep the draft in memory during tab and section changes. Persist changes only on explicit save. Submit only intended changes and preserve untouched or hidden fields according to the write contract. Protect dirty drafts when navigation would discard them, including a change of active record. Preserve inputs on save failure and keep background updates from overwriting dirty fields. Surface errors in a visible summary that identifies and opens the affected tab or section and focuses the field. Keep business data and drafts out of browser storage and view preferences.

### Compose for narrow screens

- Follow the shell's 760 px mobile breakpoint. Stack filters, controls and inspectors when their content needs room. Let action labels wrap and keep the primary action visible and reachable. Use the existing 44 px mobile targets and 16 px mobile form text.
- For record tables used to browse and open items, stack cells at 760 px and below. Give the title and long metadata their own full-width lines, keep status and date legible, and preserve table associations and keyboard actions. Use [the stacked rows pattern](../../../apps/web/src/platform/ui/collection.tsx) where it fits. When the title already opens the record, it can be the only opener on phones.
- For record workspaces, use a labeled context chooser above the list and a labeled section chooser above the full editor at 760 px and below. Stack the list and quick details or give quick details a focused single-column view when space is limited. Keep the record identity and primary controls reachable. Move focus to the record heading on explicit open, keep focus on the activating control during ordinary list selection, and restore row or fallback focus on return. Keep tabs keyboard operable with Arrow, Home and End and scroll the tab strip within its container. Use the shell's drawer only for global navigation.
- For calendars, prefer a dated agenda or list by default on phones when available. Preserve explicit Month and Week links. Let grids that compare dates scroll in a labelled, focusable region with a usable minimum day width. Keep grid previews short and show full titles in the list or details.
- Check that grid and flex children can shrink. Let translated labels and ordinary text wrap at word boundaries and use emergency wrapping for long unbroken values. Keep status words readable and horizontal scrolling inside surfaces that need width.
- Check the whole screen in the real shell. Verify that the bottom navigation and assistant button leave room for the final row or action, the drawer and sheets handle focus, and controls remain reachable when the viewport shrinks or the keyboard is open. Follow the existing safe-area and mobile navigation spacing.

### Review and verify

- Run `pnpm design:check` and review new findings using the [Orbit design gate](../../../docs/DESIGN_SYSTEM.md#design-inventory-and-local-gate). Use ODS tokens, existing primitives and named responsive conditions. Review the current mode when reporting verification or delivering changes.
- Use shared `DateField` or `DateInput` for date-only values. Verify ISO form submission and the Orbit-localized description for initial values, edits, empty values, and native reset. Use a different browser locale when verifying the localized Orbit readout.
- Run `pnpm test:design:quick` for UI, token and fixture changes. Use the full [visual and accessibility gate](../../../docs/DESIGN_SYSTEM.md#visual-and-accessibility-verification) for shared shell or reference changes. Review expected, actual and diff images before updating references.

- For a reported layout issue, reproduce it in the affected route with the relevant data state. Check the rendered view and its containers before changing CSS. For a broad audit, record coverage by route and viewport, including the shell, administration/settings and affected module views. Report what you observed and identify gaps in coverage.
- For changes to visible layout, check a desktop view and narrow mobile views at 320 px and 390 px in the browser. Check both sides of the 760 px breakpoint for changes to responsive behavior. For page layout changes, also check a 2560 px desktop and verify that content spans the shell from its left gutter to its right gutter. Use a populated view with long German or English labels, plus the states affected by the change. When appearance styles change, check light and dark. Use WebKit for Safari-specific, safe-area or mobile input behavior where relevant.
- For visual regressions, capture before-and-after screenshots at matching viewport and state where possible. Verify the concrete behavior, such as aligned title and alert insets, no page-level horizontal overflow, an operable row menu or a reachable final action. Use the existing [Playwright tests](../../../apps/web/tests/) for the affected flow. [Knowledge layout](../../../apps/web/tests/knowledge-layout.spec.ts) shows how to combine visual inspection with targeted assertions.

## Erwarteter Output

Report the affected views, the observed layout or interaction and the browser evidence for each fix. Include route and viewport coverage for broad audits.

## Sicherheitsregeln

Preserve server authorization and permission-based controls. Use synthetic data for local visual fixtures and honor Orbit's approval rules for production actions.

## Abschlusskriterien

The affected views follow the existing Orbit patterns. Relevant layout and interaction checks pass, and the report makes any verification gaps clear.

For tables explicitly enabled for Orbit Studio, use the shared column editor
and scoped preference contract. Register new columns and filters instead of
adding local preference storage. Preserve accessible row and column semantics,
keyboard resizing and reordering, and a focusable scroll region for pinned
columns. Verify the native off-flag path and continuity across publication and
personal adjustments. See [Studio table layouts](../../../docs/ORBIT_STUDIO.md#studio-04-table-layouts).

For Studio quick edit, use the shared master–detail workspace with a separate Studio view key. Keep Save, Discard and other required controls outside the configurable content. Preserve the active record and draft during resizing, tab changes and collapse. See [Studio quick edit workspaces](../../../docs/ORBIT_STUDIO.md#studio-05-quick-edit-workspaces).

For profile-enabled Studio views, surface the effective layout source and inherited restrictions in the existing workspace. Preserve stable view IDs and offer personal settings only within the server policy. Reuse existing Studio editors and retain the record draft across presentation changes. See [Studio layout profiles](../../../docs/ORBIT_STUDIO.md#studio-06-layout-profiles).

For new Studio-enabled ERP screens, follow the
[partner master and ERP integration standard](../../../docs/erp/requirements/orbit-studio-07-integration-guide.md).
Keep permitted table preferences and each quick and full presentation
independent. Surface a native correction path when a custom layout hides
the required control. Test keyboard and mobile behavior with authorized
synthetic business records.

For dashboard work, use the Studio grid, shared Widget Registry and
module manifest contributions. Check explicit Home layouts, keyboard
reordering, the phone order, scope-sensitive refresh and protected
runtime states. Use synthetic Studio previews and existing authorized
read APIs. Follow the [dashboard integration guide](../../../docs/ORBIT_STUDIO.md#studio-09-dashboards).
