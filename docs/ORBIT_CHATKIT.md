# Orbit ChatKit presentation

Status: local implementation on `codex/orbit-chatkit`, based on main
`642b653d535d3616f8f490c38a47f446695673a7`. Production deployment and activation
were authorized by Mario on 2026-11-29; see the [release record](deployment/CHATKIT.md).

## Scope and architecture

The project chat, personal assistant page and personal side panel use the same
ChatKit presentation when enabled. Customer Support conversations are unchanged.
The implementation uses `@openai/chatkit-react` 1.6.1 and its pinned lockfile
resolution of `@openai/chatkit` 1.9.0. The React wrapper loads OpenAI's hosted web
component. No Python service, Agent Builder workflow or hosted ChatKit session is
created. Orbit's existing model routing, workers and durable chat tables remain
the execution and storage owners.

The Fastify adapter translates a deliberately limited ChatKit protocol into
`sendMessage`, `getConversation` and `getRun`. It projects existing messages as
Markdown, notices, progress and trusted cards. Model Markdown cannot supply
navigation, HTML or remote images; source links are opened through the existing
Orbit card review. Marketing contributes package descriptors through the module
contract; the platform does not import Marketing rendering or business logic.

Cards open **Details and actions**, containing the existing source, context,
proposal, ActionRequest, assignment, marketing-plan or package component. Its
existing version, hash, cost, permission and confirmation checks remain in force.
There is no client action that can approve, publish or execute arbitrary tool JSON.
Notices can open their existing details, including Undo for saved personal context.

The personal iframe stays mounted in the authenticated shell and is positioned at
its page or panel slot. Hiding a panel does not move or recreate the iframe. The
shell also keeps its provider through authenticated settings loading screens.
Drafts survive client navigation and panel reopen; a browser reload discards an
unsent SDK draft. The SDK does not expose a composer-change/read API, so drafts
are not copied into localStorage. Changing organization or signing out discards
the previous organization's iframe.

## Configuration and rollback

| Variable | Default | Meaning |
| --- | --- | --- |
| `ORBIT_CHATKIT` | `false` | Enables the presentation and protocol endpoint |
| `ORBIT_CHATKIT_DOMAIN_KEY` | unset | Public ChatKit domain key for the allowed application origin |

`.env.example` and both canonical/generated Compose configurations include these
variables. No active environment file was changed. The production key is obtained
from OpenAI's [domain allowlist](https://platform.openai.com/settings/organization/security/domain-allowlist).
It is a public frontend identifier, not an API credential. A loopback `APP_ORIGIN`
may use `domain_pk_localhost_dev`; a non-loopback installation with no domain key
returns `enabled: false` and uses the existing UI.

Turning the flag off and restarting the API restores the existing UI on reload.
A failed CDN/SDK load also offers **Previous chat view** without changing the
server flag. Stored conversations and runs are shared, so there is no data migration, database
rollback or second history to reconcile. A disconnected frame does not cancel a
run; the existing explicit Cancel action owns cancellation.

If the personal budget is unavailable, Orbit keeps its existing accessible
blocked composer and budget guidance. ChatKit has no disabled composer option for
an empty thread. An already mounted personal frame remains hidden so its draft
can survive a temporary blocked state.

## Session API

- `GET /api/projects/:projectId/chatkit/config`: authenticated, no-store; returns
  `{ enabled, domainKey? }` after project/personal-space authorization.
- `POST /api/projects/:projectId/chatkit`: authenticated same-origin JSON protocol.
  Streaming replies use SSE and close within the web proxy's 45-second limit.

Supported operations: `threads.create`, `threads.add_user_message`,
`threads.get_by_id`, `items.list`, `threads.list`,
`threads.custom_action` with only `orbit.resume`, and `input.transcribe`.
History, archive, explicit cancellation, review and confirmations continue to use
Orbit's existing REST routes. Model/tool selection, attachments, arbitrary client
tool results, destructive thread operations and SDK retry/regeneration are refused.

Both chat views accept up to 12,000 characters per typed message, measured as
UTF-16 code units. Longer messages receive `CHAT_MESSAGE_TOO_LONG` before a
chat run is created.

Every write has a client request UUID. A first thread ID is derived from that UUID
and the authenticated organization/project/user. Creation and enqueue share the
existing user-scoped transaction. Identical retries return the same durable run.
A frontend ledger preserves the envelope on an ambiguous HTTP failure until a
definitive response is received. It never automatically resends a paid message.
After a stream disconnect, recovery reloads saved items and attaches to the
existing run via `orbit.resume`; going online retries this read-only attachment.
A visible Reconnect control also reloads saved state.

The adapter rechecks session, membership and personal gates while streaming. It
uses existing RLS and conversation ownership, never a scope supplied by the SDK.
Private source/action cards keep the existing readers and authorization checks.
The route admits at most 120 requests/minute; dictation has a separate 20/minute
limit, validates the existing 2 MiB and audio-format limits and calls the existing
budgeted STT service. Transport backpressure is observed. No prompt, transcript,
recording or widget payload is added to application logs.

## Voice and presentation

Dictation is available only for a ready personal voice configuration. The SDK
adds its transcript to the composer; sending remains manual. The Auto-send
setting is hidden while ChatKit is enabled, without deleting its fallback value.
Read aloud and Auto-read still use Orbit's existing TTS service and budget gates.
Only saved assistant messages can be spoken, and unavailable TTS controls are
omitted. Project chats do not gain voice access.

English/German labels, Orbit light/dark appearance, blue accents, responsive
layouts, existing history controls and message templates are retained. ChatKit's
scheme-based surface defaults keep composer text readable. The hosted renderer
uses the custom surface foreground as the composer background. Cancellation and
readable failure/budget messages remain outside the iframe. Existing dialogs
continue to provide full action previews. Panel focus enters the composer and
returns to the opener on close; Tab sentinels connect the external frame to the
panel controls. Escape within the cross-origin frame is controlled by ChatKit;
the panel close button remains available.

## External dependency and release acceptance

The script and iframe are served from
`https://cdn.platform.openai.com/deployments/chatkit/`. The hosted implementation
can read the content rendered inside it; same-origin API cookies and provider
credentials stay in Orbit's parent/server transport. This is a third-party
presentation dependency and must be included in the production origin/CSP and
data-flow review. npm versions are pinned; the hosted runtime can change
independently, so the real-SDK browser tests are release checks.

OpenAI's [ChatKit guide](https://developers.openai.com/api/docs/guides/chatkit)
announces Agent Builder shutdown on 2026-11-30 while keeping ChatKit available.
This integration uses the custom-server path. The protocol was checked against
the official [Python protocol types](https://github.com/openai/chatkit-python/blob/main/chatkit/types.py)
and [JavaScript SDK](https://github.com/openai/chatkit-js).

Production activation remains a separate step: register the real origin/key,
review the external frame dependency, deploy with the flag off, then explicitly
enable and check real authentication, budgets, voice and action reviews. Paid
provider calls, microphone hardware and production browser/domain acceptance are
not established by local synthetic tests.

## Local verification

See [ChatKit validation](evidence/CHATKIT_VALIDATION.md) for observed results.
Run unit/integration tests against the worktree's own test database:

```sh
node scripts/test-db-for-worktree.ts
node --env-file=/path/to/local-test.env ./node_modules/vitest/vitest.mjs run
```

The repository setup loads `.runtime/test.env` over the local test configuration.
For the real CDN client and the full app, use the explicit synthetic fixture API:

```sh
CHATKIT_E2E=true node --env-file=/path/to/local-test.env --import tsx scripts/chatkit-e2e.mjs
ORBIT_API_ORIGIN=http://127.0.0.1:4341 pnpm --dir apps/web exec next dev --port 4340
CHATKIT_E2E=true PLAYWRIGHT_BASE_URL=http://localhost:4340 PLAYWRIGHT_CHANNEL=chrome pnpm test:e2e apps/web/tests/chatkit.spec.ts
```

The fixture refuses a non-local/non-worktree test database, strips provider
variables, starts no worker, and completes only its own synthetic workspace's
runs. Its generated account stays in ignored mode-0600 runtime storage. Stop it
with SIGINT/SIGTERM to remove its own account/workspace and runtime account file.
The opt-in browser suite is skipped by ordinary E2E runs.
