# Orbit Packtisch foundation

AP DESKTOP 01 is the local, synthetic implementation of
[ADR 0032](../adr/0032-warehouse-execution-boundary.md) on the AP DESKTOP 00
baseline `9e3b87e7ad409e10182af90492fe86947201cef3`. The app version is `0.1.0`.
UI strings in the initial station fixture are German.

## Run locally

Use Node 24.18.0, pnpm 11.19.0 and the pinned Rust toolchain. On macOS use
Xcode or Command Line Tools with a usable SDK. On Windows use the MSVC C++
toolchain and WebView2.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @orbit/desktop-packtisch tauri dev
```

Open DEMO-101 from the queue or enter its code. Scan Adapter A twice and
Verbindungskabel once using the test scanner or enter the codes displayed next
to the articles. Assign scans to one or more pieces, enter weights or read the
mock scale, review the shipment and request a simulated print receipt. DEMO-103
demonstrates a competing claim. Disconnect the station to exercise paused
input. Station data is synthetic and ephemeral. Local storage contains only
the appearance preference under the application's isolated origin.

The Vite preview uses browser-side device fixtures. Native desktop builds call
the Rust fixtures through the main WebView's explicit IPC grant. Keep named
renderer operations in the desktop app. The reusable Rust core owns mock
scanner, scale, print execution, secure storage availability and connection
ports. Secure credential reads and writes belong behind Rust's secure-store
implementation in the later station-auth package.

`@orbit/api-client` accepts a transport at composition and preserves the
existing JSON request defaults and error contract for Web. AP01 exercises the
port with synthetic queue and claim operations. Future Core operations will be
mapped by name to native requests. Rust constructs the actual URL and headers
from an approved server profile. It will validate responses, map protocol and
transport errors, and handle bounded artifact transfer without exposing tokens,
paths, printer addresses or label bytes to the renderer.

The Web ODS re-exports and Packtisch import the same Button, tokens and
appearance implementation from `@orbit/design-system`. Web retains the
Tailwind aliases and responsive PostCSS plugin. Desktop loads the plain CSS
and opts into the touch density under its station root. The design inventory
now includes these two source areas and still evaluates the existing Web scope
and report policy. Desktop excludes Studio, per-project layouts and
application shell imports.

## Native authorization and isolation

- Ship the bundled UI under one local WebView with window label `main`. Build
  the custom commands into Tauri's app manifest and grant only the four fixture
  operations. Validate each input with a Rust enum or boolean and parse native
  responses in TypeScript. The release CSP permits bundled assets and Tauri
  IPC. Remote navigations and new windows are denied. A separate dev profile
  permits the fixed loopback Vite origin and HMR.
- Propose a statically registered Orbit Packtisch public client, with an
  OAuth resource distinct from MCP, an external system-browser flow, PKCE S256
  and state, and a single-use ephemeral loopback callback bound to
  `127.0.0.1`. Reuse Orbit's user sign-in and MFA. Issue a short-lived access
  credential to Rust memory and store a rotating, revocable refresh grant in
  an OS credential store. The callback and issuer/profile are tied to the
  pending request. Test cancellation, timeout, logout, station reassignment,
  refresh reuse and revocation before real sign-in.
- The current Better Auth OAuth plugin can issue PKCE grants. Orbit's MCP
  hooks restrict those grants to the MCP resource and bind the MCP consent.
  Isolate the desktop OAuth resource, client registration, consent, token
  verifier and narrow proxy route. AP PACK 01 must prove issuer/resource
  routing, ephemeral port behavior and cross-audience rejection before
  choosing the shared provider instance versus a separate first-party issuer
  adapter. Browser cookies, existing project API keys and MCP grants have
  separate trust domains. See [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html)
  and [the current provider wiring](../../apps/api/src/platform/mcp-auth/plugins.ts).
- The synthetic auth test binds a real ephemeral loopback socket and checks
  the PKCE authorization parameters, wrong state and replay handling. It
  does not send an authorization request to an issuer or mint credentials.
- Enrollment binds the installation to an approved station, warehouse and
  project. Establish actor and workspace from authenticated claims and verify
  current membership, workstation assignment, actor permissions, entitlement
  and lease on the server. Persist through project-scoped transactions and
  reuse every owner-module check. The Packtisch grant is independently
  expressed as `module:packtisch` through the existing entitlement port.
  Installation, license, project activation, station access and the
  Sales/Inventory/Logistics authorization are cumulative. The prototype
  rejects wrong synthetic scope. Real grants, user data and persistence are
  outside this foundation.
- The main risk is widening renderer authority or creating parallel pack
  ownership. Test allowed, ungranted, invalid, wrong-WebView and
  remote-origin invocations. Treat device input as untrusted and constrain
  adapter destinations at integration. Keep synthetic data, zero external
  writes and no credential provisioning for AP01. Roll back by reverting
  the feature changes and discarding the local app and its appearance data.

## Follow-up handoff

See [Packtisch device management](packtisch-hardware.md) for the AP DESKTOP 02 implementation and compatibility evidence.

| Package | Inputs from AP01 | Acceptance work |
| --- | --- | --- |
| AP DESKTOP 02 | TypeScript and Rust ports, mock fault contracts, app identity, CI targets and fixture UI | Choose Windows x64 reference station and macOS support profile. Verify scanner framing and focus, scale readings and units, approved PDF print/spool path, observed versus physical outcomes, and hot-plug behavior. Record the device, driver, runtime, and label dimensions. |
| AP PACK 01 | ADR 0032 ownership, named transport operations, OAuth and tenant design, fixture queue/claim error cases | Implement the versioned station API, a single durable session and lease model, scope and entitlement enforcement, audited takeover and expiry, revision-safe observations, and exact Sales and Logistics receipts. Test concurrency including Web deliveries and lost-response replay. Align the future print claim/ack contract with the same station scope and artifact binding. |

Proposed API namespace is `/api/desktop/v1/projects/{projectId}/packtisch`.
The follow-up owns the exact OpenAPI contract. Carry opaque scope, session,
generation, draft revision and request/observation IDs explicitly where
required. Persist finalization and print intents separately. Use the existing
Sales delivery approval and replay protections and the Logistics shipment and
label workflow. The first pilot uses manual shipping with an approved external
PDF. Production signing, publication and updates require their own approval.

## Internal installed Beta

AP DESKTOP 03 adds the [Packtisch distribution workflow](desktop-distribution.md)
and [isolated ERP acceptance](packtisch-test-environment.md). OS signing and
in-app updates follow the separate [release-management gate](desktop-release-management.md).
