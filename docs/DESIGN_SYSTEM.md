# EDS Orbit design system

## Scope and source

The user selected the existing EDS Labs Arctic Blue / Liquid Glass system. For Orbit UI work, use the [`orbit-ui-ux` skill](../.agents/skills/orbit-ui-ux/SKILL.md) to apply this design system and verify the result. The Next.js custom backend preset is fixed by the master; React/Vite is a plausible smaller client alternative, but would replace the expressly selected application framework.

Three complete concept images were generated before UI implementation with the built-in Image Gen tool, without application API credentials or paid application test calls:

- `apps/web/design/overview-desktop.png` — 1536 × 1024 primary overview, honest empty installation.
- `apps/web/design/overview-mobile.png` — mobile overview including the readiness continuation and bottom navigation.
- `apps/web/design/knowledge-desktop.png` — 1536 × 1024 source list and source inspector.

The master authorizes implementation without a design approval stop. These are implementation reference concepts, not a claim of user sign-off. They contain no live results. Production views start empty and consume the actual authenticated API.

## Tokens

The [typed Orbit token source](../packages/design-system/src/tokens/tokens.source.ts) is the authoritative technical contract. The [ODS roadmap](plans/ORBIT_DESIGN_SYSTEM.md) records the analysis, decisions, and migration order. Primitive tokens define values, semantic tokens name their intent, and component aliases preserve established values where a component has a distinct role. Use semantic roles and the existing shared components when adopting the foundation.

Edit the source and run `pnpm design:tokens:generate`. Commit the updated source and generated outputs together. `pnpm design:tokens:check` renders the same outputs in memory and reports any missing or different file. It runs first in `pnpm lint`.

| Generated output | Consumer |
| --- | --- |
| `appearance.generated.css` | `appearance.css` loads color roles and legacy aliases before applying the existing Light, Dark and System selectors. |
| `foundation.generated.css` | Web and Packtisch load the same plain CSS foundation properties. |
| `tailwind.generated.css` | Web loads the Tailwind 4 mappings after the foundation. New utilities use names such as `p-ods-4` or `text-ods-body`. |
| `responsive.generated.css` | Tailwind builds named variants such as `orbit-shell-mobile:` for opt-in utility consumers. |
| `responsive.generated.cjs` | Orbit's PostCSS plugin expands authored `@media (--orbit-shell-mobile)` and `@container (--orbit-studio-form-wide)` aliases in place before Tailwind. It preserves native condition kinds, selectors and order. |
| `tokens.generated.ts` | TypeScript consumers import the typed token references, responsive query strings, and shared numeric dimensions they need. |

The initial spacing scale is 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, and 64 px. Page gutters are 18, 22, 30, and 38 px. Typography roles pair size and line height for metadata (12/16), label (13/18), body (14/21), and mobile field (16/24). Page title sizes are 29, 31, and 36 px. The control radius is 4 px, the standard panel radius is 12 px, and the modal radii are 14 px on mobile and 18 px on desktop. Initial Button sizes are 34, 40, and 44 px. New shared mobile controls use a 44 px hit target.

### Compatibility

| Compatibility contract | Current use |
| --- | --- |
| `--background`, `--foreground`, `--primary`, `--primary-foreground`, `--muted*`, `--border`, `--surface`, `--panel`, `--ring`, `--danger*`, `--success`, `--shadow`, `--dark-*`, and select chevrons | Existing CSS and Tailwind consumers retain the Arctic Blue palette, shadows, and native select glyph in all three appearance modes. The shared primary Button has its own existing white foreground and light/dark gradient stops. |
| `--radius`, `--control-radius`, `--radius-lg`, `--page-gutter`, `--mobile-nav-height` | Existing global and module CSS keeps its computed dimensions, responsive cascade, and safe-area behavior. |
| Legacy typography and control aliases | The root remains 14 px with the existing system font stack. Title line heights remain 1.18 and 1.24 on mobile. Native selects retain 36 px minimum height, 1.4 line height, and 120 ms transitions. The default Button keeps its 9 px gap, 10/18 px padding, and 150 ms transitions. |
| ERP sidebar and Studio geometry | The default ERP sidebar width is 256 px and existing saved widths retain precedence. Studio layout schemas, registered IDs, and personalization continue to supply column widths, offsets, panel heights, and widget geometry. |

Existing Tailwind defaults, local module literals, and the existing fallbacks for `--gap-3`, `--space-3`, and `--surface-subtle` retain their current behavior. No global definitions are introduced for those fallback-only names. ODS 03 inventories and calibrates the new-violation rules. Later work packages migrate shared patterns and modules. Keep responsive viewport and container roles separate, including the shell's inclusive 760/761 px edges, the ERP 900 px drawer and 1020/1021 px navigation edges, and Studio's distinct form and dashboard container thresholds.

### Foundation verification

With the isolated sidebar fixture configured, build the reference and candidate web apps using the pinned toolchain. Run the same Playwright collector against both production builds in this order.

```sh
E2E_STUDIO_PRODUCTION=1 E2E_ODS02_PARITY=record ODS02_WEB_APP_DIR=/absolute/path/to/reference/apps/web pnpm test:e2e:sidebar
E2E_STUDIO_PRODUCTION=1 E2E_ODS02_PARITY=compare pnpm test:e2e:sidebar
```

Record creates a local reference under `.runtime`. Compare reads that reference without replacing it. Use a fresh `ODS02_BASELINE_FILE` for another reference, and set `PLAYWRIGHT_BROWSER=webkit` on both commands for WebKit. The browser-specific defaults keep the two engines' references separate.

### Design inventory and local gate

Run `pnpm design:check` for the Orbit-owned production Web, shared ODS, and Packtisch inventory. The same checker runs during `pnpm lint`. It reads CSS, CSS Modules, statically evaluable JSX classes and styles, and literal responsive queries. Use ODS-backed classes in governed Tailwind families, including spacing, size, radius, color and typography. Structural classes such as `w-full` remain available. Register responsive conditions by role and keep their media or container kind and inclusive or exclusive operators. The generated token freshness check owns the six registered outputs. Review any future generated or vendored assets by exact path before excluding them from this inventory.

```sh
pnpm design:check --format json --output .runtime/design-report.json
pnpm design:check --preview-block --format json --output .runtime/design-preview.json
```

The versioned policy starts in report mode. Its fixed calibration commit contains the ODS 02 foundation. Each report measures the current checkout and replays the same rules against that revision. The JSON includes known, new, exception and review findings, removal counts, module and rule priorities, and exact locations and suggestions. It also contains `proposedBaseline` for a later activation review. Text mode shows new findings and an overview by module and rule. Use `--all` for every location. Report findings exit with status 0. Blocking findings exit with status 1. Configuration, parsing and Git failures exit with status 2.

Studio continues to own personal widths and pinning, user-resized panels, and widget geometry through the existing typed presentation paths. Static CSS and class values in the same files are in scope. An exception in `scripts/design-check/exceptions.json` records the report's exact finding key, a technical reason, the responsible owner and the decision reference. One exception covers one occurrence. Review exception changes in the normal delivery diff.

#### Five working days of calibration

| Workday | Evidence to record |
| --- | --- |
| 1 | Run the report on the fixed checkout and current work. Record both revisions, totals per rule and the initial differences. |
| 2 | Review the largest sources of findings and compare reported additions with real UI changes. |
| 3 | Verify responsive and Studio cases, including legitimate dynamic dimensions and saved column widths. |
| 4 | Recheck rule precision and the effect of formatting, duplicates, and approved exceptions. |
| 5 | Freeze the rules. Re-run the report and blocking preview on the final candidate and attach the rule, revision, and exception summaries to the approval record. |

Run `pnpm design:calibrate` on a clean, committed checkout. It writes the unchanged checker report and measurement metadata under `.runtime/design-calibration/`, including the Europe/Berlin business date, Git revision, checker and configuration object IDs, and runtime versions. The design inventory job publishes both files on scheduled and manual main runs. Main snapshots qualify for review. Topic branches, weekends, non-working days, and failed or missed measurements do not count as reviewed working days. Record each real date, the artifact link, findings added and removed by exact key and count, false positives, dynamic geometry, Studio or personalization effects, and rule decisions in the [ODS 06.G evidence](evidence/ODS_06_G_GATE_ACCEPTANCE.md). For comparisons between successive days, group each report's `findings` by `key` and compare the occurrence counts. Re-run differing source revisions under the same checker configuration when rules change.

Record the actual dates and report artifacts outside the generated inventory so repeated scans remain reproducible. The report references the same starting Git tree each day. Proposed baseline counts cover findings from that tree that still exist in the candidate. Additions during calibration remain visible for correction or a scoped exception.

Enable blocking in a separate approved change after all five days. Create `baseline.json` in the [design-check directory](../scripts/design-check/) from the final reviewed `proposedBaseline` and set the blocking policy with the same calibration commit and its approval reference. The reporting policy must already exist in the trusted main history. Before a direct main delivery, integrate current `origin/main` and run `pnpm design:delivery` on the exact committed candidate. The preflight compares the integrated remote-tracking ref with the current remote main and rejects a dirty or stale candidate. PR CI uses the PR base commit. For direct delivery, the local preflight uses the current remote main. The active gate checks counts and exact exception entries against that trusted Git snapshot. Review and land any preactivation exception under report mode in a separately approved change. A blocking candidate cannot approve its own exception or edit its trusted rationale, owner, or decision. Run `pnpm design:check --prune` to remove resolved entries. The prune command uses the trusted allowance and cannot add or increase counts. The [ODS 06.1 calibration record](evidence/ODS_06_1_PILOT_HARDENING.md#global-design-gate) identifies the open activation evidence and the delivery check for the exact release revision.

### Canonical primitives and patterns

Open [the Orbit design catalog](/design-system) in a signed-in Orbit instance. It uses synthetic data and the same primitives, patterns and appearance preference as the application. Use the catalog to check live states in Light, Dark and System and to choose a pattern before adding a new view.

| Use | Canonical building block |
| --- | --- |
| Actions | `Button` for text or an icon with text and `IconButton` for a named icon-only action. Use `primary`, `secondary`, `ghost` or `destructive`. Existing `default` and `outline` variant values remain compatible. Use `asChild` with a single link-rendering child. `disabled` or a true `aria-disabled` on either layer renders a named, described and unfocusable link placeholder. Native `disabled` and `loading` use HTML disabled behavior. Native `aria-disabled` alone keeps the button focusable for discovery while preventing button activation and its default submit behavior. Use `loading` to announce a pending action and keep its accessible name. |
| Fields and choices | `Field`, `FieldLabel`, `FieldHint` and `FieldError` with `Input`, `Textarea`, `Select`, `Checkbox`, `Radio` and `Switch`. Use a native fieldset and legend for related choices. Link labels by ID and pass the relevant description and error IDs in `aria-describedby`. Mark invalid fields with `aria-invalid` when reporting validation errors. Use `DateField` or `DateInput` for date-only values. The shared description follows the Orbit locale for controlled and uncontrolled values, including native form reset. The native editor submits the ISO date and uses the browser or operating system picker presentation. The default density suits forms. Compact density suits dense desktop toolbars and tables. |
| Inline interaction | `Select` for selecting a value, `DropdownMenu` for a short list of actions, `Disclosure` for expandable content, `Tabs` for a single active panel, and `DisclosureTabs` for independently expandable panels. Use `Tooltip` for supplementary text that appears on hover and focus. Put essential instructions in the page or a disclosure. |
| Status and feedback | `Badge` and `Status` put the status in text. Use `Alert` for feedback, `Loading` for an announced pending region, `Skeleton` for decorative placeholders, `Empty` for an empty result and `ErrorState` for an actionable failure. Mark the loading region busy when it still contains results or placeholders. |
| Overlays | `Modal` blocks the current task until dismissed and uses native dialog semantics. `Sheet` is the secondary drawer, with a non-modal desktop layout and contained Tab movement on phones. Give each overlay a heading, a close control and a logical place to return focus when its opener is removed. |
| Page and sections | `PageHead` renders the page title and actions. Use its heading level context in an embedded section. Use `Toolbar` for search, filters and actions, `Panel` for a bounded surface, `Section` for a titled group and `FormActions` for the form's action row. Build forms with `DataForm` or `ActionForm` when their existing submission contract fits. |
| Data and workspaces | Use `EntityRows` or `ConfigurableTable` for tables and `DataList` for lists. Compose `MasterDetailWorkspace`, `RecordWorkspace`, `RecordTabs` and `ResizableRecordPane` for business workspaces. Keep table overflow inside a labelled scroll region and keep the active record's identity stable. |
| Settings and dashboards | Use the settings-center frame and `SettingsNav` for settings. Use `DashboardGrid`, `Panel` or `HomeCard`, `WidgetBoundary` and `WidgetResource` for widget presentation. Registered Studio dashboards use `DashboardSurface` and their existing layout engine. |

Keep one primary action per group and place it last in visual and keyboard order. Put secondary actions and Cancel before it. Give the overlay close control an accessible name and place it in the header. Search and filters appear above the results. Edit opens the owning form and saving is explicit. Confirm irreversible actions and navigation that would discard a dirty draft. Keep errors close to the affected controls, announce relevant changes and move focus to the first invalid field or an actionable summary when needed.

Use the generated semantic tokens for focus, color, spacing, radius and type. Default, compact and icon Button sizes start at 44, 34 and 40 CSS pixels. Apply the 44 CSS pixel Orbit touch target on mobile to common controls. Maintain the Arctic Blue palette and stable reading surfaces in both appearances. Check rendered primary-action text contrast in enabled states against the actual gradient. Keep focus visible, status independent of color and motion compatible with user preferences.

`components/ui` owns interaction primitives. `platform/ui` owns reusable layout patterns. Modules own data, authorization, drafts and business actions. Studio renders code-owned components and configures presentation. Keep schema revisions, field and view IDs, profile resolution, and typed column, pinning and pane geometry under the existing Studio contracts.

New Orbit UI uses these shared components and patterns. Extend the canonical implementation when a reusable variant is missing. The checker reports clear markup copies such as native Button, PageHead, Textarea, Switch and Badge signatures. Ordinary native controls, specialized menu structures and dynamic Studio geometry continue to use their existing contracts. The ODS 03 calibration and its activation decision follow the process above.

### Visual and accessibility verification

Run the ODS browser checks for shared shell, ERP article lists, settings, and Studio. These checks cover named scenes in Light and Dark, German and English, mobile, tablet, desktop, both navigation densities, and Studio enabled or disabled. Layout assertions exercise the generated viewport and container roles separately. The normal Playwright suite continues to cover product workflows.

Prepare the local test database and production web build. The runner reuses the already built application and starts isolated fixture services. For screenshots and WebKit, it opens a browser in the pinned Linux/amd64 Playwright image. The test runner records the image, Playwright version and fallback fonts. Docker with Linux/amd64 support is required for the canonical run. Set `ORBIT_CONFIG_FILE` when the test setup lives outside `.runtime/local.env`.

```sh
pnpm local:setup
node scripts/test-db-for-worktree.ts
pnpm build
pnpm test:design:quick
```

| Command | What it checks |
| --- | --- |
| `pnpm test:design:quick` | Targeted layout and accessibility assertions before delivering a UI, token or visual-fixture change. |
| `pnpm test:design:visual` | Compare committed PNGs in Chromium with snapshots read-only. |
| `pnpm test:design:a11y` | Chromium geometry, automated WCAG rules, media preferences and keyboard/focus. |
| `pnpm test:design:webkit` | Selected Safari-sensitive layout and interaction checks in Playwright WebKit. |
| `pnpm test:design:release` | Chromium, visual and WebKit gates together. Use for shared shell/Studio changes and image updates. |

The visual browser uses software rendering with an sRGB color profile to stabilize gradients across hosts. It records the canonical Linux fonts, browser flags and environment in `.runtime/ods04/browser-environment.json`. Fixture dates, labels and preferences are synthetic. CI uploads visual and accessibility evidence from the results directories. Browser credentials and authentication state stay local.

Review a reference change with `pnpm test:design:review <checkpoint>`. Use the screenshot basename without `.png` and add `--studio-off` for the Studio-disabled checkpoint. The command compares first, keeps the expected/actual/diff artifacts under `.runtime/ods04/review-diff-*`, and writes candidate images under `.runtime/ods04/review-<checkpoint>-*`. Review the affected PNG and diff, copy the approved candidate to `apps/web/tests/ods/snapshots/`, and re-run `pnpm test:design:visual`. Record the checkpoint and reason with the delivery evidence. CI fails on a missing or changed reference. Updating the capture image requires reviewing every changed reference. The tablet Appearance snapshot hides only the generated synthetic sign-in address in `.user-menu-who > small`, preserving its space and the complete menu controls. Its decorative gradients are sized to the captured viewport so loading sections below the frame cannot shift the background paint. The expanded Shell reference hides the synthetic avatar initial at capture time because the Chromium glyph raster varies. It still checks the accessible account-menu name, avatar shape and placement. Its color threshold of 0.008 covers measured rounding of up to two RGB levels on the avatar border. The same checkpoint allows two pixels for measured antialiasing variance on the layout-profile icon. Other Shell scenes retain the initial. The tablet Studio preview uses the same avatar-initial stabilization where the viewport leaves the Shell over the tall preview. Its 0.008 threshold covers measured rounding at the avatar border. The two Settings references use a per-pixel color threshold of 0.012 for measured gradient rounding of up to three RGB levels. The mobile Studio Quick Edit scene verifies that keyboard focus is visible before centering that field for repeatable framing. The category dialog permits two pixels outside a per-pixel threshold of 0.008 for measured rounding of up to two RGB levels at the glass surface and focus-outline edges. The German article-list reference permits five pixels for measured right-edge filter-surface rasterization. All other references retain zero tolerance. These rendering allowances do not affect accessibility or layout assertions.

On the article list, the initial request announces loading. Previously loaded rows stay available during refresh while the table region is busy. The loading test captures the initial list and the separate Quick Edit request. The empty and error references exercise completed responses.

Record confirmed accessibility debt by scene, rule and exact target in `apps/web/tests/ods/known-a11y-findings.json`. Include evidence, ownership and the WCAG criterion. A new or worsened result requires a fix or a separately reviewed debt entry. Review incomplete contrast results on the actual themed backdrop. Include manual browser zoom and VoiceOver sampling for affected surfaces. Playwright WebKit covers its engine behavior, while native Safari checks record browser and OS behavior directly. The ODS 03 five-day design inventory calibration remains independent.

### Disclosures and tabs

Use native details and summary for independently expandable content. Give the summary a full-width click target, a subtle border, a visible open state and a trailing chevron. Use the shared Disclosure component when the expanded content needs its own inset. Icon-only action menus and navigation trees keep their own controls.

Use the shared Tabs component to switch between peer views with the keyboard. Use DisclosureTabs for a compact row of related tools with one collapsible panel below it. A second click closes the active panel, and switching panels keeps their local form state. Preserve each control's permissions, data and focus behavior.

### Appearance

The account menu offers Light, Dark and System. System follows the device preference, including when it changes while Orbit is open. The preference is saved per browser in `orbit.appearance` and applied before the initial paint. The application shell and module surfaces share the generated appearance palette loaded by `apps/web/src/app/appearance.css`. Dark surfaces use navy and slate with lighter text, focus indicators and status colors. Embedded tools can provide their own appearance controls.

## Composition

The expanded desktop sidebar is 272 px wide. The compact rail is 72 px wide and opens a keyboard-accessible flyout. Both share the mobile drawer's two levels of navigation. The organization and project selectors, Overview and project-scoped Orbit Chat sit above eleven collapsible business areas. The personal account link sits in the footer. The shared module catalog assigns each module to one business area. The shell projects that catalog onto the current user's available routes and omits empty areas. Direct pages of Support, Finance and Work appear under their area. Marketing management, Social Media, Ads, Website content, SEO, Project knowledge and Issues & Releases keep their secondary pages in the local module navigation. On phones the same links are available through a disclosure. Qualified module settings links open the relevant section of the settings center.

ERP & inventory opens the **ERP dashboard** for the selected project. ERP pages
show one 256 px sidebar with the dashboard, personal favorites and available ERP
areas. The **Orbit** button in the header opens the project navigation on demand.
At 900 px and below, **ERP menu** opens the same ERP tree in a left drawer over
the workspace. The drawer closes on route selection, Escape or an outside click.
Closing it returns focus to the opener. Working context such as article categories
and record sections is available separately within the owning view. The four
Sales lists put search and applicable filters above the table, including when
the list is a favorite. Use compact selectors on narrow screens. Reference
links open the full record, and separate buttons select its Quick view. Sales
record headers expose available follow-up and output actions through labeled,
native groups. Standard full order and offer editors open with their section
shortcuts collapsed. Outside ERP, project navigation uses its 760 px drawer breakpoint.
Existing local and legacy links keep their owning module and permission checks.

A direct visit or navigation opens its area. Users can keep several areas open and close the current one until the next navigation. The compact flyout returns focus to its button on Escape. Desktop, drawer, mobile shortcuts, page titles and breadcrumbs use the same effective route projection. The local Knowledge navigation follows the active workspace variant.

The project home leads with a greeting and what needs the member today, the one-line assistant prompt, a single navy status strip (paused or active, the marketing mode, the AI budget of the month, a link to operations) and the attention list (at most 8 rows, "Show all"). Below it the enabled modules' cards share a responsive grid (`repeat(auto-fit, minmax(min(360px, 100%), 1fr))`, one column at 760 px and below), ordered by `homeOrder` (Support, Marketing, Knowledge), with the platform's system status card last. Every card is a `HomeCard` (`platform/ui/home-card.tsx`): a panel headed by its title and a 44 px "Go to overview" link; inside it count tiles, at most three rows and compact empty states. A card whose module endpoint answers 404 renders nothing and leaves no empty cell; unknown values show "—". Status lines use a dot plus text (never colour alone): green for running or connected, amber for unverified or unclear cost, red and bold for a worker that does not respond or a failing connection. Each module overview places its "Module" eyebrow and title above its metrics strip, then its lists. Knowledge uses a wide source list and a 300 px inspector. Tables, lists, forms and content previews share a stable reading surface; there are no animated fictional agents or fabricated analytics.

Pages fill the available width and align to the left gutter. This applies to the project home and module pages inside the rail, and to settings, account, pickers and authentication in their standalone frame. The shared `--page-gutter` is 38 px from 1600 px, 30 px on desktop, 22 px at widths up to 1200 px and 18 px at widths up to 760 px. Start headings, lists, panels and empty states at their respective container inset. Internal columns and purposeful width limits for readable prose, individual controls and overlays are part of the component layout.

Settings use a grouped section list beside the content instead of tabs (`platform/shell/settings-nav.tsx`): a sticky 208 px column below the header whose "Project" group lists the platform's sections, followed by the groups for enabled modules in their settings order; the open section is marked `aria-current="page"`. The section lives in the URL (`?section=<key>`, replaced in place, unknown or hidden keys open Project), so old in-app links still resolve. The local module navigation links directly to the module’s canonical settings center URL. At 760 px and below the list becomes a labelled select ("Section") above the content.

The settings center at `/manage` (ADR 0027, `platform/settings-center/`) puts system, organization, project and account settings in one frame. Below a back link and one page head (eyebrow "Administration & settings", the scope's name as the only `h1`) sits a toolbar with the scope switcher (a labelled native select "Applies to" with system and account first, then organizations, then each organization's projects) and the settings search, which lists matching sections with their description and ends on any navigation. The section list beside the content reuses the settings nav above: one group per area, a project's module sections as one group per module after "Modules", the open section marked `aria-current="page"`, and the same labelled select ("Section") at 760 px and below. A bare scope address shows overview cards, one per area with its sections as links. Each section has one page head (`h2`); panels mounted inside the frame that bring their own `PageHead` render it as `h2` too (`PageHeadLevel`), so the frame has exactly one `h1`. An unknown or not permitted address shows "Not available" inside the frame; an organization or project outside the member's capabilities shows the shell's not-found page.

Module groups use semantic Lucide icons shared with their settings groups. The settings center aligns the scope selector with the navigation and the search with the content column. Search results follow the search field in keyboard order and announce the result count. Overview cards share a row height and pair their headings with the same area icons as the navigation. At widths up to 350 px the project header uses the labelled brand mark without the visible wordmark to make room for the header controls.

The Social calendar defaults to the dated List view at 760 px and below when the URL does not choose a view. Month and Week remain selectable and shareable. Their grids keep a 1050 px minimum width and scroll inside a labelled, keyboard-focusable region. Grid titles show up to three lines. The List view keeps the full title, scheduled date and status.

Marketing missions and Content Studio stack their table cells at 760 px and below. The title opens the record. Long audience and channel labels use the row width, while the status and date sit below them. Content Studio keeps the channel disclosure and indents the expanded variants.

Marketing approval drafts align their previews, review notes and channel controls with the panel heading. Each channel has its own action group, which fills the inset content width on phones.

Knowledge operations use the same inset for the title, status, alerts and controls. In the search index, the status and provider information wrap above the actions. On phones the actions stack with full-width controls and labels that can wrap.

On phones the labelled project switcher occupies one row above the workspace. The project header, navigation drawer and settings overview use 44 px touch targets. Opening the drawer moves focus inside it, and closing it returns focus to the control that opened it. The closed drawer is hidden from the tab order.

The Content overview and entry list use full-row article links with the title above or beside its status, locale and update time. Long titles wrap within the row. The organization integration tables keep their project captions and row headers, with wrapping cells and a keyboard-accessible scroll region.

The Integrations area of the settings center (phase 3, `platform/settings-center/integrations/`) opens on its catalog, "All integrations", in the system, organization and project scope. The frame's section title is the page's `h2`; below it each category, the "Not available yet" group, the server environment panel, the organization's "Integrations of the projects" and the setup's provider heading are `h3` (at the size of an `h2`), and cards are `h4` (at the size of an `h3`). Cards (`ProviderCard`, an `article` headed by the provider's name as `h4`) sit in one grid per category (`h3`: e-mail, social media, Google, AI providers, automation, MCP, development, analytics, other) and show a meta line (category · connection type · where it is stored), one row per record with its label, a state badge and the last check ("Never checked" when there is none), and in the organization scope who uses it ("Used by: Project (bound)" or "granted, not bound"). The state badge always carries the state as text ("Not set up", "Stored, not checked", "Verified", "Ready", "Needs attention", "Disabled"); its tone only supports the word. A card links to "Manage" only where that page really manages the provider; otherwise it says why: "Set on the server." (server environment, and then no state badge), "Managed in the organization." (a central connection another scope manages, and only where this installation can use central connections) or "Managed in its module.". "Set up" needs both a step of the member's own (a viewer or editor sees states without it) and a place to act: the setup page's link to the section that edits the provider, i.e. a card has "Set up" only where it also has "Manage". A project leaves out every card the member cannot use there (its module off for the project or hidden from the member, or a state only project owners may read, such as the Telegram owner bot and Knowledge GitHub for an editor); no card says "Not set up" for what the member cannot see. Groups are spaced like page sections, the grid keeps a lone card at column width, and at a card's bottom the note sits above the row of actions. A provider switched off in this installation says so and offers nothing. The last group, "Not available yet", lists switched-off providers and planned ones without code (TikTok, MCP servers of other providers: "Planned; there is nothing to set up yet.") with no action and no state. The system scope adds the server environment as state only (configured or missing, reachable or not; never a value), as a two-column list of names and state badges that stacks on a phone. A value the web does not know yet (a newer API) shows as itself in a neutral tone and never hides a card. The guided setup (`…/integrations/setup/<provider>`) heads with the provider's name (`h3`) above an ordered list named "Guided setup": each numbered step names who does it (system administrator, organization owner, project owner, anyone who may set it up) as secondary text and shows "Done", "Your step" or "Done by: …" as a badge; a step done in another scope the member may open links there ("Open"); the current step is `aria-current="step"`, marked by a filled number, a bar and bold text. Steps another scope must complete and this scope cannot see say "Follows in the project" and are never current; a step that does not apply to the provider is left out. The steps are: choose, configure, check, then on a central path only "Authorize organization and projects" and "Assign account or channel", then validate; a project's own connection (a project-only provider, or a provider whose central path this installation cannot use) has choose, configure, check, validate, all the project owner's. "Refresh state" re-reads the state; below it the page has one link, "Manage" (accessible name "Manage: <provider>"), to the section that edits the provider: the `connections` section in the system and an organization; in a project the section the card's "Manage" leads to (the `connections` section, which also holds the granted connections and their bind action, the Google Drive section or a module's section), or the card's reason when there is none. The setup page mounts no form: every setting has one place (decided by the owner on 2026-11-11). A provider that is planned, switched off, not offered in the scope or not usable for the member in the project shows "Not available" and no link. In the project's connections section mailboxes are grouped by mail server (`h3` "Mail server <host>", each group with "Add mailbox on this server"); the old connectors page keeps the flat list.

At 760 px and below, navigation moves to a focus-managed drawer with the same grouped rail and a five-item bottom bar (four entries chosen by priority from the enabled ones, plus More). Forms and inspectors stack; primary actions remain visible. Tab rows scroll without stretching the page. Schedule editing uses an accessible form rather than requiring drag and drop. The project timezone is displayed; datetime fields explicitly use browser-local time and submit UTC instants.

### Business record workspaces

The approved pattern places global navigation first, context navigation immediately beside it, and the workspace to the right. In list mode, the context column holds categories, groups or saved views and uses a tree where the domain has a hierarchy. The workspace holds the list or table above a height-adjustable quick-detail pane with a visible record identity and tabs. In full-record mode, the same context column holds record sections and the workspace holds the record header and complete editor. These are design requirements for applicable workspaces. Check the owning module's current contracts and implementation before exposing a control.

Business tables let members show and hide columns, reorder and resize them, sort in either direction and restore defaults. Save personal layouts by stable list and column IDs within the signed-in member's organization and project scope. Apply filtering and sorting to the full authorized result before pagination. Keep the selected record independent of row position and bulk selection, and restore the list context and focus on return. Quick and full editors share one record draft, validation and an explicit save flow. Keep drafts and business data out of preference storage.

Use the shared `compact` density for dense ERP split workspaces and tables. Put the page title, search, filters and table controls at the same workspace inset. Keep a single main-axis scroll region in each overflowing pane and place protected actions before or alongside the editable content. Respect effective Studio row dimensions and explicitly saved pane geometry. Choose the category rail default from the usable content width after the ERP sidebar, and keep an explicit personal context choice scoped to the current workspace and view. The full editor keeps its own section navigation.

Business partner quick details show General, Addresses and Contacts. More offers the available notes, histories and administrative sections in a grouped selector. The full record uses the same areas in its section rail and retains the selected section when moving between modes. When a source is unavailable, its history is omitted from new selections. If an open history loses access, the source panel reports the change.

The standard full Sales draft editors use one document heading with customer and
status, compact work tabs, direct Save and Save & close controls, and a disclosure
for secondary editor actions. Release and booking stay in the native Sales
workflow. Common conditions are editable above the positions. Address and
extended-condition overlays keep the grid in place and restore keyboard focus
when dismissed. The standard grid keeps one server-calculated total summary
with discount, net, tax and gross in its sticky intake area. Published layouts
retain their configured components and navigation.

At 760 px and below, the context or section chooser sits above the content and the record surfaces use a single column. Preserve the shell's 44 px touch targets, 16 px mobile form text and bottom navigation clearance. Keep tab scrolling within the tab strip and wide table scrolling within a labeled, keyboard-accessible region when the columns require side-by-side comparison. The table controls, tabs and pane resize interaction are keyboard operable. Keep focus visible and restore it to the originating row or a logical fallback when leaving the full record.

Use [`orbit-ui-ux`](../.agents/skills/orbit-ui-ux/SKILL.md#compose-business-record-workspaces) for implementation and verification details and [`orbit-erp-ui`](../.agents/skills/orbit-erp-ui/SKILL.md) for the Inventory article workspace and ERP domain rules.

#### ERP article reference

The [ODS 06 Inventory article pilot](evidence/ODS_06_ERP_PILOT.md) and its [ODS 06.1 hardening evidence](evidence/ODS_06_1_PILOT_HARDENING.md) cover the article list, Quick Edit and full detail in the actual Orbit shell. Use the list and editor as the implementation reference, with the synthetic workspace in `/design-system` for isolated examples. Adapt business behavior in the owning module and give each Studio surface a stable view or table key. Use the same code-owned presentation in the preview and product runtime, with synthetic preview data and the existing permission checks for product data and writes.

## Components and behavior

The code-owned UI primitives use shadcn-compatible composition (CVA Button variants, Radix Slot `asChild`, FieldGroup/Field, Input/Textarea, Alert, Badge, Skeleton, Empty) and Lucide outline icons. Native dialogs provide focus trapping, Escape behavior and an accessible title. Shared appearance values come from the typed token source and are loaded by the application stylesheet.

Every data view has loading, empty and API error states. Mutations have a pending lock, server-derived errors and success feedback. A project-scoped React context controls role presentation; server authorization remains authoritative. Viewer controls are read-only. Source/fact/policy/credential and brand-rights changes use owner controls matching API permissions.

No displayed conversion rate, spend limit or outcome is seeded or invented. Unknown values render as unavailable (`—`). Local storage contains only the interface locale, the appearance preference, the last selected project ID, the open business areas scoped to user, organization and project (`orbit.nav.business.v1`), the compact rail preference (`orbit.nav.compact.v2`), the id of the last opened chat conversation per user and chat (`orbit.chat.<user>.<project>`, `orbit.assistant.<user>.<personal space>`), the master–detail pane height, collapsed state and optional tab ID scoped to user, organization, project and view (`orbit.workspace.pane.v1`, `orbit.workspace.tab.v1`), the explicit article workspace context choice scoped to user, organization and project, and the per-user choice to hide the assistant button (`orbit.assistant.bubbleHidden.<user>`), never content, approvals or credentials. Every access is wrapped in try/catch; the UI works without storage.

### Sheet and the personal assistant (ADR 0022, WP3.8)

`platform/ui/sheet.tsx` is the only non-modal overlay primitive. On desktop it is a 420 px panel fixed to the right edge (`z-index` 38: above the 64 px header, below the phone drawer scrim); the page beside it stays usable. At 760 px and below it becomes a full-width sheet with 16 px top corners that ends above the bottom bar (`--mobile-nav-height` in `:root`), and Tab stays inside it. It is a `role="dialog"` with `aria-modal="false"`, named by its heading. Focus moves into it on open (the composer, or the sheet while the composer is disabled), Escape closes it, and focus returns to the element that opened it (else the Assistant launcher). Modal confirmation still uses the native `Modal`.

The personal assistant uses it for its panel. The shell's `AssistantProvider` sits at the root of both the project shell and the non-project frame (pickers, account, administration), outside the keyed workspace `<div>`, so the panel and a running reply survive navigation and project switches. The named launcher lives in the authenticated shell header. On desktop the shared shell reserves inline space for the personal Assistant when its sheet opens, so the adjacent workspace remains operable. On phones the sheet covers the workspace and uses the existing bottom navigation clearance where a bottom bar is present. A dot marks a running reply (amber) or a reply that finished while the panel was closed (red). Ctrl+K (⌘K on macOS) opens the panel from any page; the shell had no other global shortcut. The panel header holds new conversation, history, "open as full page" (`/assistant`) and close as 44 px icon buttons; below it a focus-project select, then the shared conversation view (`platform/assistant/conversation-view.tsx`) with streaming text in an `aria-live="polite"` region and progress lines from the run's `steps[]`. Its footer links "My context" (`/account/assistant`) and offers "Hide button".

Chat cards show a project badge (folder icon, name, truncated) and link into the card's project. A status card for an action request the member may decide from the card shows Approve and Reject (hash- and version-bound, the same decision as the approvals page); otherwise it links "Open approvals in <project>". Notices (`role: notice`) span the message column on the pale blue surface; "Remembered: …" carries Undo. A context proposal card offers Save, Edit and Dismiss. Switches are native checkboxes with `role="switch"` (`.switch`, 40 × 24 px inside a 44 px label row). The project chat page (`/p/:id/assistant`) keeps its layout and deep links; the home prompt opens the panel with the prompt as an unsent draft when the member has the assistant, else the project chat as before.

### State and a link (settings center, phase 5)

When the settings center manages something that a module page used to edit, the module page shows its state and one link to the center section, and offers no action control. The state uses the editor's own parts (the account row with its status badge, the "configured" or "not configured" badge), so a member recognizes it, and one `text-link` names where the setting is managed. A state the member may not read is never shown or guessed: a reader gets the read-only text and the link instead. The page keeps one heading. The settings center is the only place that edits these settings (there is no rollout flag and no old settings page since row 5.4), so the module page never carries the editor. Two places use it: the Social accounts page (`AccountsSummaryView`, live accounts and a link to the accounts section) and the Knowledge "GitHub App" tab (`GithubAppSummary`, an owner-only configured badge and a link to the GitHub section).

## Accessibility and reduced effects

- Visible 3 px focus outline and skip-to-content link.
- Semantic headings, tables, forms, labels and status/error regions.
- Keyboard tabs support Arrow, Home and End; dialogs support Escape.
- Mobile navigation traps focus while open and restores the triggering focus.
- Native validation plus server validation; no offline mutations.
- `prefers-reduced-motion` removes transitions, spinners and shimmer motion.
- `prefers-reduced-transparency` replaces blur/translucency with stable opaque surfaces.
- Forced-colors mode preserves boundaries and selected states.

## Concept prompts

The desktop prompt requested the full Overview, exact navigation, Observe banner, zero missions/decisions, unconfigured budget, readiness checklist and activity empty state in the original brand palette. The mobile prompt requested the complete 390 × 844 proportioned primary screen with project selection, objective, primary action, mode banner, metrics, mission empty state, readiness continuation and bottom navigation. The Knowledge prompt requested all six tabs, source list/search, source inspector, separate fetched/indexed/verified times and a clear boundary between facts, documents and marketing memory. All explicitly prohibited invented logos, live metrics, fictional charts and decorative agents.

## Editorial and operator additions

Content Studio includes private, labeled community question imports and lexical groups. A question group can be linked to a mission or answer draft; imported questions do not become approved facts and this flow never sends replies. Reviewed content can produce a draft social adaptation with parent/version lineage, retained current evidence and channel duplicate checks. Missions accept a conservative local brief proposal, require explicit unknown fields, and expose product/topics and a default-off owner live-publication allowance.

Marketing's editorial plan ("Redaktionsplan"/"Editorial plan", still at `/marketing/calendar` with the `/calendar` legacy path) plans content items by month and publishes nothing; it presents the owner's blocked periods ("Sperrzeiten") and flags scheduled content that overlaps them. With the Social module on, it links to the Social calendar, where posts are scheduled and published. Knowledge Health exposes owner index generations, explicit paid build/evaluation forms and guarded activation/rollback. Facts support versioned withdrawal. Analytics includes an aggregate Matomo import form. Operations offers an explicit workspace-wide pause/resume confirmation. Settings shows the API's readiness per capability.

Postiz write verification separates preparing a fixed package from approving its exact account/text/optional approved PNG and reconciling the outcome. The package surface includes instance/version, expiry, hash and cleanup disclosure. An accepted request is displayed as its real state, never as verified delivery. All operator errors remain server-derived; these UI surfaces do not create credentials, budgets or live authorization automatically.
