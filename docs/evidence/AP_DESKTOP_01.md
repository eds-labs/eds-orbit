# AP DESKTOP 01 verification

The feature started on an isolated branch from AP DESKTOP 00's main revision
`9e3b87e7ad409e10182af90492fe86947201cef3`. The branch also incorporates
main revision `757d1078` with AP08-WF.06. See the
[foundation and handoff](../desktop/packtisch-foundation.md) and
[ADR 0032](../adr/0032-warehouse-execution-boundary.md).

## Reproduce

```sh
pnpm install --frozen-lockfile
pnpm --filter @orbit/desktop-packtisch lint
pnpm --filter @orbit/desktop-packtisch test
pnpm --filter @orbit/desktop-packtisch build
pnpm exec playwright install chromium webkit
pnpm --filter @orbit/desktop-packtisch test:browser
cargo fmt --all -- --check
pnpm --filter @orbit/desktop-packtisch tauri build --debug --no-bundle --features ipc-smoke
cargo test --locked --workspace
node apps/desktop-packtisch/tests/run-native-smoke.mjs
pnpm db:generate
pnpm lint
pnpm typecheck
pnpm --filter @orbit/web build
```

The feature-gated native smoke opens the real WebView from bundled assets with
the app's normal CSP and capability config. It checks station and scanner IPC,
rejects an ungranted plugin command and malformed print input, and opens an
order from the fixture queue. The smoke probe is compiled only when requested.
The Windows and macOS matrix runs native builds and smoke on the PR.

## Local evidence

| Check | Result |
| --- | --- |
| Desktop TypeScript, source guard and Vite | Passed with Node 24.18.0 and pnpm 11.19.0. Vite reports benign React Server Components directive warnings while building the client-only bundle. |
| Desktop component and browser coverage | Four desktop contract/auth tests and four Chromium/WebKit scenarios passed. The browser suite includes keyboard and touch targets, theme persistence, both views, offline recovery and axe checks. |
| macOS 27.0.1 ARM64 with Xcode 27.2 | Bundled WebView smoke passed. Rust checks cover device adapters, origin validation and positive and negative IPC authorization. |
| Web production build | Passed with a 6 GiB Node heap. |
| API client, Web component and ODS tests | 48 tests passed across seven suites. The ODS token check and report passed and the report contained no findings in the new desktop and shared ODS source scopes. |
| Analytics container | Local image build passed. |
| Core container and ERP integration | The local Docker VM ran out of disk on the initial attempt. Both container builds passed in CI. The isolated ERP retry passed 25 tests across the five dispatch, readiness, delivery and shipment suites. |
| Windows x64 | The pinned CI runner built the native app, passed all five Rust tests and launched the bundled WebView2 with mock IPC. |

The [Packtisch workflow](../../.github/workflows/orbit-packtisch.yml) records
the native, renderer, container and Web ODS visual/a11y statuses. The existing
[Orbit acceptance workflow](../../.github/workflows/orbit-ci.yml) covers
the broader ERP regression. No references were updated,
and the ODS gate remains in report mode.

The [first full Web parity run](https://github.com/eds-labs/eds-orbit/actions/runs/52102899503/job/161107871151)
passed 64 of 65 checks. The selected-category article screenshot differed
from the repository reference by one pixel. The
[isolated comparison](https://github.com/eds-labs/eds-orbit/actions/runs/52104244650/job/161112113970)
reproduced the difference on the exact PR base. The PR and base actual PNGs
were byte-identical (`3a6564380a2788d8eccc1772b33ed2734a0aec04b3adc2da1a25a8f788a5ebbf`).
Their diff PNGs were also byte-identical. The snapshot and tolerance are
unchanged and the existing screenshot mismatch still fails the visual check.

The second run also exposed an ambiguous label in the date-filter test when
the column visibility controls were present. The test now locates the named
date input and retains its accessible label and description assertions.
