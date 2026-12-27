# AP DESKTOP 01 verification

The feature runs on an isolated branch from AP DESKTOP 00's main revision
`9e3b87e7ad409e10182af90492fe86947201cef3`. See the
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
