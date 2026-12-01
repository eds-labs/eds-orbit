# Business sidebar browser validation

Date: 2026-12-01. Local synthetic acceptance; no deployment or production writes.

## Reproduction

Run from the isolated worktree with its dependencies, generated Prisma client and
worktree-specific test database already prepared:

```sh
ORBIT_CONFIG_FILE=/absolute/path/to/local-runtime.env pnpm test:e2e:sidebar
```

The default browser is Playwright's installed Chromium. For a locally installed
Chrome, add `PLAYWRIGHT_CHANNEL=chrome`. Install the normal Playwright browser
before running in CI. The runner reserves local ports 4320/4321; an occupied port
fails explicitly rather than reusing another server. Stop other Next processes
using this worktree's `.next` before running. The runner starts the API and Next,
runs the dedicated acceptance and affected existing navigation/settings cases,
then stops only its child processes. It does not start a worker.

The fixture reads `.runtime/test.env` and requires both application and auth URLs
to point to the same local `orbit_test_*` database. External writes are disabled.
Two synthetic organizations, three projects, an owner, a viewer and one retained,
unscheduled Social draft exercise the real API and module access responses. The
second project enables Social, Customer Portal, Contracts and HR while Marketing,
Support, Finance and Work are explicitly off. The viewer has an explicit Sales
`none` override. No provider connection, approval, publication or delivery is made.
Fixture credentials are mode-0600 runtime files and are never logged. Graceful
shutdown deletes only the fixture's synthetic workspaces/users and matching
runtime identity files.

`business-sidebar.spec.ts` is gated by the dedicated config's
`E2E_BUSINESS_SIDEBAR` marker, so ordinary browser suites never attempt to load its
private fixture. `E2E_SEED` lets existing navigation/settings tests use the same
isolated owner without overwriting another acceptance account.

## Coverage

| Area | Browser assertions |
| --- | --- |
| Business structure | Eleven available areas, exactly two global levels, qualified direct labels, no nested module accordions or future module entries |
| Expansion | Only current area initially open; independent simultaneous areas; manual close survives unrelated renders/locale changes; navigation reveals active area |
| Persistence | Reload and separate user, organization and project scopes |
| Module independence | Social without Marketing, Portal without Support, Contracts without Finance, HR without Work; real server activation state |
| Authorization | Read-only project Administration follows `PROJECT_ANY`; owner-only module settings hidden; no owner/system capabilities; Sales direct API denied; organization module API concealed from nonowners |
| Local navigation | Marketing, Social, Ads, CMS, SEO, Knowledge, Issues; current route, reload, feature variants and Knowledge expert URLs; planned Ads entries absent |
| Compact mode | ArrowRight opens and focuses links; Escape restores trigger; pointer opening works without hover; 44px controls remain within rail at 761/2560; native project switching; mobile ignores compact preference |
| Mobile | Shared business drawer and bottom navigation; Escape restores More; native local-menu disclosure; German long-label draft list |
| Responsive | Light and dark at widths 320, 390, 759, 761, 1440, 2560; no page-level horizontal overflow; content uses available desktop width |
| Compatibility | Existing project/module URLs, aliases, query/hash, reload, breadcrumbs and mailbox-specific Work integration redirect |
| Failure/retry | Initial module availability failure leaves Overview usable, hides module destinations, exposes explicit retry and restores authorized links |
| Existing regressions | Project/organization pickers, established legacy URLs, mobile bar, support destinations and settings-center entries |

The feature-off checks intercept only the module response's advertised feature
booleans while preserving the real server's membership and module states. The
failure check deliberately supplies a synthetic 503 for that same read. All
independence and permission assertions use the actual local API.

## Results and evidence

The final consolidated `pnpm test:e2e:sidebar` execution passed **17/17**
browser cases: the dedicated nine-scenario suite in 1.8 minutes, followed by all
eight affected existing navigation/settings cases in 2.1 minutes. There were no
skips, failures or retries in this final run. Browser: Google Chrome
158.0.8127.38; runtime: Node 24.18.0. The command exited 0 after stopping its API
and Next processes and deleting both private fixture identity files.

The retained Support `Overview` label was corrected in the test after the earlier
7/8 regression run; the final run verifies that case end to end, including mobile
Tickets highlighting. No product code changed for this test correction. The
Next dev-generated type references were restored to the tracked production
`.next/types/` paths after shutdown. See the [complete final test log](business-sidebar/browser-tests.log).

Artifacts stay under `.runtime/business-sidebar-playwright/` and
`.runtime/playwright-results/`; the dedicated JSON report is
`.runtime/business-sidebar-results.json`. Server logs are `.runtime/sidebar-api.log`
and `.runtime/sidebar-web.log`. These logs contain only synthetic local activity.

Representative synthetic screenshots:

- [Desktop, expanded navigation, light](business-sidebar/desktop-light.png): brand,
  current module, local view, breadcrumb and a populated long-label draft.
- [Mobile drawer, dark](business-sidebar/mobile-drawer-dark.png): grouped
  navigation and reachable final controls at 390px.
- [Compact keyboard flyout](business-sidebar/compact-keyboard.png): visible focus
  and current destination with the 72px rail.
- [Populated mobile local navigation, dark](business-sidebar/mobile-populated-dark.png):
  320px German labels, native local disclosure and clear bottom-navigation spacing.

The 320px dark populated view, desktop light expanded view and compact flyout
were visually inspected in addition to the automated geometry assertions.

Initial exploratory runs corrected test assumptions about attention badge text,
German accessible names, project-route preservation, the deliberate organization
404 concealment policy and read-only project settings. No permission rule was
weakened. A fixture restart cleanup race was eliminated by waiting for owned
process shutdown and deleting only identity files matching that fixture.

## Supplemental WebKit check

The responsive shell and compact keyboard navigation scenarios also passed on
Playwright WebKit (two tests). The run covered the same six widths, both color
schemes, the mobile drawer, the compact flyout and the native project selector.
The initial compact test attempted a second navigation immediately after a
project change. It now waits for the selected project’s URL and value.

## Coverage limits

Browser acceptance used the local synthetic fixture. Physical devices, production
integrations and external providers were outside this navigation change.

## Coordinated repository gates

The coordinating agent completed these gates on the integrated change:

| Gate | Result |
| --- | --- |
| `pnpm lint` | Passed |
| `pnpm typecheck` | Passed |
| `pnpm build` | Passed before the final browser run |
| `pnpm framework:check` | Passed; 0 errors, 0 warnings |
| `python3 scripts/check-secrets.py` | Passed |
| `git diff --check` | Passed |
| Web + module-contracts Vitest suite | 212 files, 2,155 tests passed |
| Later focused routes/business-navigation/settings-center capabilities | 3 files, 73 tests passed; overlapping coverage, not an additional distinct total |

The `Business sidebar browser acceptance` step in
[orbit-ci.yml](../../.github/workflows/orbit-ci.yml) now prepares the isolated
worktree database and invokes `pnpm test:e2e:sidebar`. CI artifact collection
includes the dedicated screenshots and JSON results. This records the configured
CI coverage; the local results above do not assert that a remote CI run finished.
