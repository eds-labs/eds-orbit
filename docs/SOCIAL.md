# Social module (`social`)

The social module connects a project's social accounts and publishes posts to them directly, without a managed publishing service. It owns accounts, posts with one variant per account, media, the calendar, scheduling, publication state and technical metrics. Marketing keeps strategy, campaigns, generation and its own approvals and will publish through this module. Decision: [ADR 0020](adr/0020-social-module.md) (proposed). Programme plan: [superpowers/plans/2026-11-02-social-module.md](superpowers/plans/2026-11-02-social-module.md). Phase S1 plan: [superpowers/plans/2026-11-02-social-s1-module-skeleton.md](superpowers/plans/2026-11-02-social-s1-module-skeleton.md).

Daily social automation (branch `claude/familyplan-social-media-automation-d7ff4e`, 2026-11-07, not merged): Social sends nothing more than 30 minutes late, reuses one library asset per image and Marketing accepts `social:<accountId>` channels; see "Sending (S5)", "Media library (S3)" and "Marketing on Social (S9)", and [deployment/FAMILYPLAN_DAILY_SOCIAL.md](deployment/FAMILYPLAN_DAILY_SOCIAL.md).

State on 2026-11-02: **phases S1 (module skeleton), S2 (developer apps, OAuth, token vault, accounts, Telegram channels) and S3 (media library, public media URLs) on branches `claude/social-module-plan`, `claude/social-s2` and `claude/social-s3`, not merged.** `ORBIT_SOCIAL` is off. Accounts can be connected and images uploaded; nothing is published yet (S5). Postiz remains the publishing path for Marketing. Later phases on top: S4 posts and approvals, S5 sending, S6 calendar (`claude/social-s6`). Plans: [S2](superpowers/plans/2026-11-02-social-s2-accounts.md), [S3](superpowers/plans/2026-11-02-social-s3-media.md). Facebook sending (S5b) is on `claude/social-s5b` on top of S6.

## Switching it on

Three layers, as for Support, Finance, Work and Issues ([MODULE_ACTIVATION.md](MODULE_ACTIVATION.md)):

1. Installation: `ORBIT_SOCIAL=true` (default `false`). While off, every social route answers 404 `SOCIAL_DISABLED`.
2. Project: an owner enables the module in Settings → Modules (`enabled = true` row). The module is opt-in (`defaultEnabled: false`), so it stays off without that row even while `ORBIT_MODULES` is off.
3. Member: the permissions below; module roles may narrow them (`none` hides the module).

Switching it off deletes nothing.

## Permissions

| Key | Default roles | Purpose |
|---|---|---|
| `social.read` | owner, editor, viewer | Accounts, posts, calendar |
| `social.compose` | owner, editor | Create and edit posts and media |
| `social.publish` | owner, editor | Request scheduling or publication |
| `social.approve` | owner | Approve a publication |
| `social.accounts.manage` | owner (sensitive) | Connect, check, disconnect accounts |
| `social.analytics.read` | owner, editor, viewer | Metrics of published posts |
| `social.settings` | owner | Module settings |

## Settings

Stored in the module's `ProjectModule` row, versioned (`PUT /api/projects/:projectId/social/settings` with `{settings, version}`):

| Setting | Default | Meaning |
|---|---|---|
| `approval` | `owner_each` | `owner_each`: the owner approves every publication. `editor_each` (editors approve too, S-D9) is refused with 409 `SOCIAL_SETTING_NOT_AVAILABLE` for now: who decides is fixed per action type, and the platform has no per-project hook yet (S4 ruling). |
| `xMetrics` | `false` | X bills every read (about $0.005 per post read as of 2026-11); X figures are read only when the owner switches this on, at most once a day per post (S8). |
| `mcpOwnerPublishWithoutApproval` | `false` | An owner's direct MCP call may publish without a separate request. Saving `true` is refused with 409 `SOCIAL_SETTING_NOT_AVAILABLE` for now: the platform's direct-effect hook is shaped for support inboxes (S7 ruling); every MCP publication waits for the owner. |

## Data model

Migration `202611020001_social_core`: `SocialAccount`, `SocialPost`, `SocialPostVariant`, `SocialPostMedia`, `SocialPublication`, `SocialDeliveryAttempt`, `SocialAccountThrottle`, `SocialOAuthState`, `SocialMetricSnapshot`, `SocialProviderState`. Every table is project-scoped with forced row-level security and composite same-project keys. Publication idempotency keys are unique. A publication always delivers its variant to that variant's own account (composite key). Publications are deleted only with their project: the business role cannot delete one, and a post or variant that has publications cannot be deleted either (posts are archived instead). Delivery attempts and metric snapshots are append-only and deleted only by retention. Tokens are never stored here; they will be sealed `ConnectionSecret`s of project connections (ADR 0014).

## Boundaries

- Only direct platform adapters: `scripts/boundaries.json` → `forbiddenImportPrefixes` makes `pnpm lint` fail on any `@opencoredev/social-sdk/cloud…` import.
- Post media are private to the module (`files.privateToModule`).

## Routes

| Route | Permission |
|---|---|
| `GET /api/projects/:projectId/social/status` | `social.read` |
| `PUT /api/projects/:projectId/social/settings` | `social.settings` |
| `GET /api/projects/:projectId/social/accounts` | `social.read` |
| `POST /api/projects/:projectId/social/accounts/connect/:app` (`meta`, `x`) | `social.accounts.manage` |
| `GET /api/social/oauth/callback/:app` | the owner who started the flow (session) |
| `POST /api/projects/:projectId/social/accounts/telegram` `{botToken, chat}` | `social.accounts.manage` |
| `POST /api/projects/:projectId/social/accounts/:accountId/check` | `social.accounts.manage` |
| `POST /api/projects/:projectId/social/accounts/:accountId/disconnect` `{version}` | `social.accounts.manage` |
| `PATCH /api/projects/:projectId/social/accounts/:accountId` `{version, settings: {xLongPosts}}` | `social.accounts.manage` |
| `POST /api/callbacks/social/meta-data-deletion` | Meta's signed request; needs `ORBIT_PUBLIC_INGRESS` |
| `GET /api/public/social/data-deletion/:code` | anyone with the confirmation code; needs `ORBIT_PUBLIC_INGRESS` |

Later phases (S3–S12, see the programme plan) add media, posts, approvals, the dispatcher, the calendar, MCP tools, analytics, the Marketing integration and the Postiz migration.

## Accounts and tokens (S2)

- **Developer apps** are system connections in global administration (Administration → Integrations): `social.app.meta` and `social.app.x`. The form asks for each key in its own field (Meta: app ID, app secret, configuration ID; X: client ID, client secret), shows the callback URL to copy and builds the stored JSON (`{"appId", "appSecret", "configId"}` / `{"clientId", "clientSecret"}`) itself; "Replace secret" asks the same way. The providers declare these fields (`secretFields`, `callbackPath`) and check the shape when a key is stored or replaced (`SOCIAL_APP_INVALID`, 422, never echoed). An administrator grants the app to the organization (purpose `social_oauth`) and, in the same dialog, to any of its projects; organization owners can grant further projects in the organization settings. An existing organization grant is kept when projects are added (a new one would end its project grants). The Meta app check reads the app with its app token; the X app cannot be checked without a user.
- **Accounts.** Every connected account (an X user, a Facebook Page, an Instagram professional account, a Telegram channel) owns a project connection `social.account.<platform>`. Its tokens exist only as that connection's sealed secret (key ring of ADR 0014); the business role reads it through the project grant, and only the platform service `platform/connections/project-secrets.ts` writes it (auth role, advisory lock per connection, system audit). These providers are `managedByModule`: neither the generic connector form nor the administration offers them.
- **X** uses the SDK's OAuth provider: authorization code with PKCE (S256), confidential client, scopes `tweet.read tweet.write users.read offline.access media.write`. Access tokens live two hours; a token that expires within five minutes is refreshed under the connection's lock (refresh tokens are single use). A refused refresh marks the account `reconnect_required`.
- **Meta** uses Facebook Login for Business (Graph API v26.0, `config_id`, no PKCE): code → short-lived user token → long-lived user token → `/me/accounts`. Every Page the person selected in Meta's dialog with a posting task (`CREATE_CONTENT` or `MANAGE`) becomes a `facebook` account. A selected Page can be missing from `/me/accounts`, so Orbit also reads the Pages named by the user token's `pages_manage_posts` granular scope (`/debug_token` with the app token, at most 25) by ID and connects each one that returns a Page token. The linked Instagram professional account of every connected Page becomes an `instagram` account; both store the Page token (which does not expire). A reconnect rotates the tokens; Pages no longer granted become `reconnect_required`.
- **Telegram** uses a separate publishing bot per channel or group (S-D3): the owner enters its token and the chat (`@name` or id). In a channel the bot must be an administrator allowed to post; in a group or supergroup a member allowed to write (not restricted). Private chats are refused (`SOCIAL_TELEGRAM_PRIVATE_CHAT`). The chat type is stored with the account; accounts from before groups count as channels. The project's own Orbit bot is refused (`SOCIAL_TELEGRAM_OWNER_BOT`). The social module never calls `getUpdates`, `setWebhook`, `deleteWebhook`, `logOut` or `close`.
- **Health.** "Check" reads with the stored credentials (X `users/me`, Meta `debug_token` incl. the publishing permission for this asset, Telegram `getChatMember`). A refusal marks the account `reconnect_required` (attention item for readers, a notification to the owners once); an outage is only recorded. The periodic task `social-account-health` checks every active account every six hours, at most 20 per project and run.
- **Disconnect** revokes the account's connection (and, for X, the token at X, best effort) and keeps the account row for the history.
- **Meta data deletion.** Meta's data-deletion request (`signed_request`, HMAC-SHA256 with the app secret) disconnects every account of that Meta user in every project and answers `{url, confirmation_code}`. The code proves itself: random bytes and the issue time, signed with a key derived from `AUTH_SECRET` (HKDF label `orbit-social-data-deletion-v1`), so nothing about the request is stored. The public page `/data-deletion?code=…` (no Orbit account needed) reads `GET /api/public/social/data-deletion/:code` and shows the request as completed with its date, what was removed (the connections and their tokens) and what stays (posts already published, the project's record of them and the account names); any other code is unknown. Rotating `AUTH_SECRET` makes earlier codes unknown.

## Media library (S3)

- **One copy per image:** `importOriginMedia` (Marketing hand-off) reuses an existing non-archived library asset of the same project with the same original sha256, so a Facebook and Instagram pair costs one asset against the project quota.
- **Images only** (PNG, JPEG, WebP up to the file storage's limit, default 20 MB); videos are refused (`SOCIAL_VIDEO_NOT_AVAILABLE`) until S3b. Needs the platform file storage (`ORBIT_FILES` and `FILES_ENCRYPTION_KEY`); the project quota (default 100 MB) applies.
- **From Google Drive** (2026-11-05): `POST /api/projects/:projectId/social/media/from-drive` `{ fileId, name? }` copies an image from the project's Drive folder into the library, checked like an upload (module enabled, `SOCIAL_COMPOSE`, upload rate limit). The platform Drive connection checks the project folder and the 20 MB cap; the Drive metadata decides the type before anything is downloaded (video → `SOCIAL_VIDEO_NOT_AVAILABLE`, anything but PNG, JPEG and WebP → `SOCIAL_MEDIA_TYPE`); the bytes then go through the same normalization as an upload, and the stored name is the Drive name with the stored type's extension. Drive is read once: the type check runs on the metadata inside the platform read, before the download. There is no duplicate detection: importing a file twice creates two entries. The composer's media picker has a "Google Drive" tab next to the library (a chosen image is imported and selected, at most ten per post), the library page an **Add from Google Drive** button, and the Drive page an **Add to Social media** action; all three appear only while the project's Drive is set up.
- **Normalization** (`packages/creative` `prepareSocialImage`, sharp): orientation applied, all metadata removed (EXIF, GPS), long side at most 4096 pixels; JPEG and every opaque image become a JPEG original (photos stay small); an image with transparency stays PNG while it is at most 10 MiB, else it becomes JPEG too (X takes no WebP). The name takes the stored type's extension. Every image also gets a **JPEG rendition** at most 1440 pixels wide in sRGB, the form Instagram accepts. Animated GIFs and images over 40 megapixels are refused; an animated WebP is read as its first frame. The type is taken from the bytes (PNG, JPEG or WebP signature), not from the declared type. At most two images are prepared at a time per process; more get 503 `SOCIAL_MEDIA_BUSY`. Removing an unused image checks its use, deletes the entry and marks both files deleted in one transaction (the file rows are locked against a post attaching them); the stored objects are purged after the commit.
- **Library entry** `SocialMediaAsset` (dimensions, sizes, alt text, both files); the bytes are encrypted platform files private to the module. Removing an image a post uses only archives it; otherwise both files are deleted.
- **Platform rules** (`media/rules.ts`): Instagram gets the JPEG rendition (4:5 to 1.91:1, at least 320 pixels wide, at most 8 MB; a carousel needs equal ratios, at most 10); X gets the original up to 5 MiB, else the rendition (at most 4 images); Facebook gets the original up to 4 MB (the Page photo limit), else the rendition, which must stay ≤ 4 MB (S5b); Telegram gets the original up to 10 MB (width + height ≤ 10000, ratio ≤ 20). The editor (S4) shows these as hints; publishing (S5) enforces them.
- **Public media URLs** for platforms that fetch media by URL: `GET /api/public/social/media/<token>`. The token names project, publication and file, expires after two hours and carries a 128-bit HMAC (key derived from `AUTH_SECRET`, label `orbit-social-media-v1`). The route serves only a rendition of a medium of a publication that is `claimed`, `sending` or `processing`, never lists, audits `social.media.public_served`, and answers the same 404 otherwise. It needs `ORBIT_PUBLIC_INGRESS` and `ORBIT_SOCIAL_MEDIA_PUBLIC` (both off).

| Route | Permission |
|---|---|
| `POST /api/projects/:projectId/social/media` (raw body, `x-file-name`, `x-file-type`) | `social.compose` |
| `GET /api/projects/:projectId/social/media` | `social.read` |
| `GET /api/projects/:projectId/social/media/:mediaId/content?rendition=original\|jpeg` | `social.read` |
| `PATCH /api/projects/:projectId/social/media/:mediaId` `{altText, version}` | `social.compose` |
| `DELETE /api/projects/:projectId/social/media/:mediaId` | `social.compose` |
| `GET /api/public/social/media/:token` | the signed token (public ingress) |
| `PUT /api/public/social/media-uploads/:token` (raw image body) | the signed one-time upload session (public ingress; see Media over MCP) |

## Posts, variants and approvals (S4)

- **A post** has a base text and base images (library images, up to 10) and one **variant** per account (up to 10 accounts). A variant inherits the base text and images until it gets its own; inheritance is stored (`inheritsText`, `inheritsMedia`, migration `202611020003_social_post_base`), so a later change of the base reaches only inheriting variants. Texts up to 25,000 characters; the title (up to 200) is only shown in Orbit.
- **Versions:** every change sends the current `version`; an old one gets 409 `SOCIAL_VERSION_CONFLICT`. Posts mirrored from Postiz are read-only (`SOCIAL_POST_READ_ONLY`).
- **Validation** (`posts/validation.ts`, no network): X text by the SDK's weighted 280 limit (links count 23), or up to 25,000 characters when the account allows long posts (`xLongPosts`, X Premium); Instagram needs an image and a caption ≤ 2,200 (SDK check); Facebook ≤ 63,206; Telegram ≤ 4,096, with images ≤ 1,024; the S3 media rules; options per platform (X `replySettings`, Telegram `disableLinkPreview`, `silent`); a disconnected account is an error, an account without tested posting a warning. Saving a draft never fails on validation; scheduling does (409 `SOCIAL_VALIDATION_FAILED` with the issues per account).
- **Time** (`posts/schedule-time.ts`, `platform/time/zoned-time.ts`): a local date and time in the project's zone (or another), or an instant. A time that does not exist because the clocks go forward is refused with the next valid one (`SOCIAL_SCHEDULE_TIME_GAP`); a time that exists twice needs `fold: earlier|later` (`SOCIAL_SCHEDULE_TIME_AMBIGUOUS`). At least two minutes ahead, at most 365 days.
- **Approval** (S-D6, S-D9): the owner's own schedule or publish-now is its approval. Anyone else's creates an ActionRequest (`social.post.schedule` or `social.post.publish_now`, W2, decided by the owner in Decisions, never mandatable, not proposable through MCP yet) and the post waits in `needs_approval`. The approval binds the package: every variant's account, text, options and images (by hash, in order) and the time, not the title. A change of the package returns the post to `draft` and withdraws a pending request; moving an approved post asks for approval again (an editor's move creates a new request, an owner confirms the new time). Deciding a request whose post changed answers 409 `SOCIAL_APPROVAL_STALE`; a time that came too close while the request waited answers `SOCIAL_SCHEDULE_TOO_SOON`.
- **States in S4:** `draft` → `needs_approval` → `scheduled` (at a time) or `approved` (publish now); `cancel` returns a waiting or approved post to `draft`; drafts and finished posts can be archived. Nothing is sent: publishing starts with S5.
- **Web:** Social → Posts lists the posts; the editor has a tab for all accounts and one per account (own text and images, preview cut at the platform's limit, character counts), the publication time with the time zone and the choices for clock changes, and the server's issues per account. The owner sees the request with every account's text and images in Decisions.
- **Origin** (WP3, 2026-11-10): every post view (detail, list, calendar, organization calendar, MCP `social_post_get` and `social_calendar`) carries `originRef: {module, type, id} | null`, read-only and built from the post's own columns (`originModule`, `originType`, `originId`; null for posts written in Orbit, through MCP or the assistant). `marketing`/`publication` is the Marketing publication behind a held or handed-over post, `marketing`/`draft_handoff` a Marketing draft hand-off, `postiz`/<kind> a mirrored Postiz record. The web says where a post came from instead of reading a missing approval: "Freigegeben über Marketing" / "Released through Marketing" with a link to the Marketing approvals (`/approvals?publication=<id>`, by route key, only while Marketing is open to the member), "Entwurf aus Marketing – Freigabe hier in Social" for a draft hand-off, and "Aus Postiz übernommen" for mirrors. For Marketing and Postiz origins the native approval is not shown: an announced post has no Social approval (`approvalState: "none"`) and a handed-over one carries the hand-off's (`approvedBy` of the worker), neither of which is the owner's decision, which was made in Marketing (owner release with its package hash). Only native decisions (posts written here, a draft hand-off's own approval) show their approval state. Nothing about approvals, `readOnly` or any write path changed.

| Route | Permission |
|---|---|
| `GET /api/projects/:projectId/social/posts?status&from&to&cursor&limit` | `social.read` |
| `POST /api/projects/:projectId/social/posts`, `PATCH …/posts/:postId` | `social.compose` |
| `GET /api/projects/:projectId/social/posts/:postId` | `social.read` |
| `POST …/posts/:postId/validate`, `…/cancel`, `…/archive` | `social.compose` |
| `POST …/posts/:postId/schedule`, `…/publish-now`, `…/reschedule` | `social.publish` (the owner decides the request) |

## Sending (S5)

- **One scheduler:** three queue classes on the Orbit worker, found through the outbox's `availableAt` (no BullMQ delays, no SDK timers). `social_dispatch` is enqueued when a post is approved (owner's own action or the owner's decision), due at the post's time (now for publish-now), keyed by the post version: editing, moving or canceling the post before then cancels it, and a job of an older version does nothing. When it runs it creates one `SocialPublication` per variant (unique idempotency key over post, variant, account and package hash), sets the post to `publishing` and enqueues one `social_deliver` per publication.
- **Exactly once:** `social_deliver` claims the publication in a transaction (row lock, new fence, attempts + 1) after checking again: account active, live mode with the platform switched on and a write-verified account (or a write verification post), Instagram with public media URLs, the package unchanged since the approval, the throttle. It marks the publication `sending` and commits before the provider call, sends outside any transaction, then writes one delivery attempt (no text, no token) and the result with the same fence. A duplicate or late worker finds another status or fence and does nothing. A lease that runs out while `sending` turns the publication into `outcome_unknown` (exception `SOCIAL_OUTCOME_UNKNOWN`), never into a second send.
- **Modes:** live sends need `EXECUTION_MODE=live`, `ENABLE_EXTERNAL_WRITES=true` and the platform in `ORBIT_SOCIAL_PLATFORMS` (comma list of `x`, `facebook`, `instagram`, `telegram`; empty by default). Otherwise publications are test publications (`externalPostId test:…`, marked "Test") without a provider call.
- **Adapters:** X and Instagram through the SDK 0.5.0 adapters' own publish path (X Premium texts above 280 characters go out unchanged; X images as Blobs ≤ 5 MiB, no alt text in 0.5.0). Instagram (Graph v25.0, the Page token) reads the daily quota first, creates containers from the signed media URLs and keeps its container flow in `SocialProviderState` (one workflow per publication, compare-and-set, 5-minute claim), so a retry or read-back continues it and never creates a second post. Telegram uses the account's own publishing bot through Orbit's connector: a text message (link preview on unless switched off, optionally silent), a photo, or an album of 2–10 photos with the caption on the first. Facebook Pages (S5b) use Orbit's own Graph calls (v26.0, the Page token; no SDK version ships Facebook): each image goes up unpublished as multipart bytes (`POST /{page}/photos`, `published=false`; invisible, Meta deletes unused ones after about a day, no public media URL needed), then exactly one `POST /{page}/feed` with `message` and `attached_media` creates the post; no call starts after 100 s, so the send stays inside the 180-second delivery lease. Only that call can publish: a failed upload is a plain failure that may be retried, while an unclear `/feed` answer is `outcome_unknown`.
- **Results:** published (with the permalink: `x.com/<handle>/status/<id>`, the Instagram permalink, `t.me/<name>/<id>` for public channels and supergroups, `facebook.com/<post id>`); processing (Instagram) → `social_reconcile` polls after 15 s, 30 s, 60 s … at most 15 minutes apart, 12 times, then `outcome_unknown`; a refusal where nothing was posted: rate limits are retried after `max(Retry-After, 60 s)`, at most 3 attempts; 401/403 (token or bot lost; Facebook by Graph code, see Throttles) blocks with `ACCOUNT_RECONNECT_REQUIRED` and marks the account; anything else fails for good. An unclear send (5xx or network error after the request left, a lost lease, a delivery stuck in `sending`) is `outcome_unknown`: after a provider answer, X, Facebook and Instagram are read back once after 2 minutes (recent posts matched by text from 5 minutes before the send; a Facebook post without text is never guessed) and confirmed when found; otherwise, and always for Telegram, the owner settles it ("It was published" / "It was not published"). Nothing is resent automatically.
- **Throttles** (per account, UTC windows): Telegram 20/minute per channel; X 6/minute and 300/day; Facebook 30/hour per Page; Instagram 50/day plus the live quota. Facebook error codes: 190 (token) and 10/200–299 (permission) ask for a reconnect, the throttle codes (4, 17, 32, 341, 613, 80001…) wait a minute, 368 (temporary block) waits an hour. A throttled publication waits for the next window.
- **Cancel, pause:** canceling a `publishing` post stops what was not sent (`canceled`, its jobs too). A claimed one that has not called the provider is dropped (`cancel_requested` → `canceled`). A send in flight stays `sending` with a stop marker: if it went out it is `published`, if unclear `outcome_unknown`, and a refusal or Instagram's processing ends as `canceled` instead of a retry. A paused project blocks deliveries and due dispatches (`PROJECT_PAUSED`); on resume only those due within the last 30 minutes go out (Instagram read-backs start again); approved posts whose time passed longer ago stay and show as the attention item `social_post_missed` until they get a new time.
- **Lateness:** a post is never sent more than 30 minutes after its reference time: `scheduledAt` for scheduled posts, `approvedAt` (else `createdAt`) for publish-now posts. A Marketing hand-off passes its slot (`submitOriginPost` `slotAt`); the reference is then the earlier of the slot and `approvedAt`, so a hand-off late inside Marketing's grace does not extend the limit. The slot travels on the dispatch job and is stored on each publication (`providerState.originSlotAt`, no schema change). The check runs at claim, on throttle waits and before an after-delay retry (a wait that would end past the limit fails at once). The publication fails with `SOCIAL_SLOT_EXPIRED` and is never retried or sent (`social/dispatch/lateness.ts`). `sending` publications keep the `outcome_unknown` path; the attention item `social_post_missed` still applies.
- **Stuck deliveries:** a periodic sweep settles publications still `sending` ten minutes after their claim as `outcome_unknown` (for example when writing the result failed after the provider call) and queues `claimed` ones again.
- **Write verification:** an owner asks for a test post with a text of their choice and, for Instagram (which posts nothing without one), a library image that fits the platform (`POST /accounts/:accountId/verify-write`, live mode only); approving the request (`social.account.verify_write`, W2, owner, never a mandate) creates a publish-now post of origin type `write_verification` that may go out before verification; once it is published live the account is `write_verified`. An unclear send (`outcome_unknown`) verifies the account too when the read-back finds the test post or the owner settles it as published (live only; P3).
- **Events and attention:** `social.publication.published|failed|outcome_unknown` (ids and platform only); the attention item `social_publication_problem` counts unclear and held back publications and, for a week and until the owner settled them, failed ones.
- **Worker fix:** a job whose outbox row was handed to BullMQ more than ten minutes ago, that is still `queued` or `retry_scheduled` and has no live BullMQ job (Redis lost it), gets a new outbox row (checked at most every five minutes per project).

| Route | Permission |
|---|---|
| `POST /api/projects/:projectId/social/posts/:postId/cancel` (also for `publishing` posts) | `social.compose` |
| `POST /api/projects/:projectId/social/publications/:publicationId/resolve` `{resolution, permalink?, version}` | `social.approve` (owner) |
| `POST /api/projects/:projectId/social/accounts/:accountId/verify-write` `{version, text}` | `social.accounts.manage` (owner) |

## Calendar (S6)

Social → Calendar shows the posts that have a time, in the project's time zone; unplanned drafts stay in Social → Posts. Plan: [superpowers/plans/2026-11-03-social-s6-calendar.md](superpowers/plans/2026-11-03-social-s6-calendar.md).

- **Views:** month (whole weeks from Monday, up to three posts per day and "+N more", which opens that week), week (a time column and seven days of half hours: 48 rows, 50 in the week the clocks go back with the repeated hour marked "2nd"; in the week they go forward the Sunday's skipped half hours are empty cells) and a list (the project's posts with the same filters, 50 at a time with "Load more"). Each post shows its time, platforms, title or text, status and markers for unclear sends, test publications and posts from Postiz. The view, period, scope and filters are in the address, so a calendar can be shared and back/forward work.
- **Filters:** accounts, platforms, status and origin; in the organization scope projects instead of accounts.
- **Organization scope:** members with more than one project in the organization can switch to "All projects": the posts of up to 20 of their projects where the social module is on and they may read Social (module role not `none`), each with its project name. Other projects' posts are read-only there and link to their project; projects the member cannot read are not mentioned at all. There is no organization page of its own: the switch is on the project's calendar.
- **Preview:** a post opens in a panel with its time (and its own zone when it differs), status, approval, the preview per account, its publications and the link to the editor.
- **Moving** (drag and drop with pointer, touch or keyboard, or "Move to…" in the panel; S-D6): a draft moves at once. An approved or waiting post needs a new approval: an owner confirms "Moving an approved post approves the new time", an editor confirms that the post goes back to approval (an ActionRequest the owner decides). Posts being sent or finished, read-only posts and other projects' posts never move; viewers move nothing. A month drop keeps the post's time of day; a week drop takes the slot's time (the repeated hour sends `fold`). A time the clocks skip offers the next valid time, a time that exists twice asks for earlier or later, and a calendar that is out of date (someone else changed the post) shows a notice and reloads; nothing is overwritten silently. After a move the month and week grids stay on screen while the range reloads, and the list starts again from its first page (P3).
- **Limits:** at most 62 days and 500 posts per calendar request, and in the organization scope at most 20 projects (the view says when a period or the organization has more; narrow with the project filter).

| Route | Permission |
|---|---|
| `GET /api/projects/:projectId/social/calendar?from&to&accountIds&platforms&statuses&origins` | `social.read` |
| `GET /api/organizations/:workspaceId/social/calendar?from&to&projectIds&…` | organization member; per project `social.read` and the module on |

## Analytics (S8)

Technical figures of published posts, not marketing analysis. Plan: [superpowers/plans/2026-11-03-social-s8-analytics.md](superpowers/plans/2026-11-03-social-s8-analytics.md).

- **Collected** by the periodic task `social-metrics` on the worker every six hours: live publications (no test publications) at most 30 days old on active accounts, at most 50 provider calls per project and run, least recently read first. Runs are at least five minutes apart and start no call after 30 s (10 s per call), so a backlog is read in paced batches. Every attempt leaves a row (`orbit_read`: 1 read, 0 failed, also when the account's credentials cannot be read), so a post that fails is tried again only at its next interval and does not starve the others; a provider error never stops the run, and the task never marks an account for a reconnect (the health task does).
- **Figures** (lifetime counters, one `SocialMetricSnapshot` row per metric and read): Facebook `reactions`, `comments`, `shares` (`pages_read_engagement`); Instagram `likes`, `comments` (`instagram_basic`; reach and saves would need `instagram_manage_insights`, not requested); X `likes`, `reposts`, `replies`, `quotes`, `impressions`, `bookmarks` (only with the setting `xMetrics`, at most once a day, up to 100 posts per call); Telegram's Bot API offers none ("not available").
- **Shown** in Social → Analytics (posts of the last 30 days, newest first, at most 100) and in the calendar's panel of a published post, with the time of the last read; X posts say "figures off" while `xMetrics` is off (P3).

| Route | Permission |
|---|---|
| `GET /api/projects/:projectId/social/posts/:postId/metrics` | `social.analytics.read` |
| `GET /api/projects/:projectId/social/analytics?days` (1–30) | `social.analytics.read` |

## Marketing on Social (S9)

A project can let Marketing publish through Social instead of Postiz. Plan: [superpowers/plans/2026-11-03-social-s9-marketing.md](superpowers/plans/2026-11-03-social-s9-marketing.md).

- **Switch:** Marketing's project setting `publishingBackend` (`postiz` by default; `GET/PUT /api/projects/:projectId/marketing/settings` with `{settings: {publishingBackend, socialAutopilot?}, version}`, owner only, versioned, audited `marketing.publishing_backend_changed`). `social` needs `ORBIT_SOCIAL` and the social module on for the project (`SOCIAL_DISABLED`, 409). `socialAutopilot` is the owner's switch that lets live autopilot publish through Social without per-post approval (docs/AUTONOMY_POLICY.md); leaving Social turns it off.
- **Channels:** Marketing keeps its channel references; Social resolves them to an account by `SocialAccount.legacyPostizIntegrationId` (or `social:<accountId>`). An unmapped channel blocks with `SOCIAL_CHANNEL_NOT_MAPPED`. Setting the mapping is part of the Postiz migration (S10).
- **What stays Marketing's:** missions, reviews, owner and agent approvals, the package hash, the veto window, Telegram Stop and the full preflight at the slot. The package of a project on Social binds `publishingBackend` and the Social account (not its version: a health refusal and restore must not re-block approved posts; Social re-checks at send) instead of the Postiz connector fields, so switching the backend makes every pending post fail its package check (`PACKAGE_CHANGED`) instead of going out by the other path. A Postiz project's package input is unchanged (pinned by a test).
- **Announcement (hold):** when a post is released, the worker announces it in Social within seconds (`submitOriginPost` mode `hold`, run by the `social-hold-sync` pass of every worker visit): one post per account with origin `marketing`, its final text, image and account, status `scheduled` at the slot, no approval and no dispatch job. It appears in the calendar and is closed to changes in Social (`heldByOrigin`, `readOnly` in the views); nothing can send it. What Social would refuse (for example Instagram without an image) is recorded on the publication (`socialHold`, `SOCIAL_HOLD_FAILED`) hours before the slot and retried on later passes. The pass also takes an announcement back as `canceled` when its publication was stopped, and blocks a publication nobody claimed within 30 minutes of its slot with `SLOT_EXPIRED` instead of catching it up. It is idempotent, so publications that existed before it ran are picked up by the next pass, and a restart continues where it stopped. Marketing keeps the send decision: the hand-off below releases exactly the announced post.
- **Live posts:** at the slot Marketing claims the publication and runs its final preflight (Social's blockers instead of the Postiz write checks: module, mapping, account active and write-verified, platform switched on, text rules; also Social's published texts for duplicates), then, in one transaction, releases the announced Social post, or creates one if there is no announcement, as an origin-authorized post that keeps its slot in the calendar (origin `marketing`, `originType: "publication"`, the Marketing package hash recorded in the audit `social.post.approved` with channel `origin_authorized`) and records it on the publication (`scheduled_remote`, `remoteId` = Social post id, `publishingBackend: "social"`). Social sends it at once with its own gates; Marketing's reconciliation reads its status (`published` with the link, `failed`, `outcome_unknown`, `canceled`). A refusal before that commit is a plain failure, never an unknown outcome; a temporary error or a worker restart gives the claim back (the approvals it consumed count again) and the job retries within the slot's grace. The same publication never makes a second Social post, and a redelivered job leaves a handed-over publication alone (dispatch follows the backend recorded on the publication, not the current setting). A pause, a calendar block, an invalidated source or a late stop takes a handed-over post back in Social while it has not gone out (`cancelOriginPost`; the publication becomes `canceled`); if it already left, the publication keeps `cancellation_required`/`reconciliation_required` until Social's outcome is known (a published one raises `REMOTE_CANCELLATION_REQUIRED`). A delivery Social holds for a person (reconnect, pause) raises `SOCIAL_DELIVERY_BLOCKED` once and is polled every 15 minutes for two days; a post someone took back to a draft in Social becomes `canceled` (`SOCIAL_POST_WITHDRAWN`). The duplicate check leaves out the content's own handed-over posts.
- **Assignment drafts** (`delivery: "postiz_draft"`): the draft becomes a Social draft timed at the slot (origin `marketing`, `originType: "draft_handoff"`), with the run image, under the same human-approval and image rules; a person schedules and approves it in Social. The owner's notice says "Entwurf in Social angelegt".
- **Contract** (`modules/social/contract.ts`, the only Social file Marketing may import; `scripts/boundaries.json`): `socialPublishingAvailable`, `accountForChannel`, `publishingBlockers`, `importOriginMedia`, `submitOriginPost`, `originPostStatus`, `recentPublishedTexts`, `recentPosts`, `postMetrics`.
- **`social:<accountId>` channels:** with `publishingBackend: social`, policy and assignment channels may be `social:<accountId>` (lowercase only, `SOCIAL_CHANNEL_NOT_LOWERCASE`). They are validated through the Social contract (account of this project, not disabled, platform enabled, else `SOCIAL_PLATFORM_NOT_AVAILABLE`); a Postiz project refuses them (`SOCIAL_CHANNEL_REQUIRES_SOCIAL_BACKEND`). Native accounts are listed in `marketing_policy_get` options; there is no web picker (the editor is free text). Marketing's `historyDays` (14 to 60) history includes native Social posts through the contract's `recentPosts`, marked by `social.coverage`.
- **Not yet:** projects without Postiz channels, the analytics specialist tool and the channel history sync (still Postiz), Marketing's channel metadata (posting times, names) still read from the stored Postiz connector entity.

## Moving from Postiz (S10)

Runbook: [SOCIAL_POSTIZ_MIGRATION.md](SOCIAL_POSTIZ_MIGRATION.md). Plan: [superpowers/plans/2026-11-03-social-s10-postiz-migration.md](superpowers/plans/2026-11-03-social-s10-postiz-migration.md).

- **Mapping** (owner): each Postiz channel of Marketing to the Social account of its platform (`x`, `facebook`, `instagram`/`instagram-standalone`, `telegram`; others stay Postiz-only), stored as `SocialAccount.legacyPostizIntegrationId`; one channel per account; unmapping is refused while Marketing publishes through Social (`SOCIAL_MAPPING_IN_USE`). Suggestions by platform and name.
- **History mirror** (owner, dry run first): Marketing's publications handed to Postiz and drafts Postiz accepted, on mapped channels, become read-only Social posts (origin `legacy_postiz`, one publication with `legacyEntityId`; drafts without one). Statuses: published, failed, canceled, outcome_unknown, and in-flight ones as `accepted`. Re-runs update what changed in the source; nothing is ever sent, and the source is never changed.
- **Draining:** `publishingBackend: postiz_draining` refuses new Postiz work (`PUBLISHING_BACKEND_DRAINING`) while Postiz finishes; the package input stays the Postiz one.
- **Switch guard:** the server refuses `social` (`PUBLISHING_BACKEND_NOT_READY`) while an assigned channel is unmapped or on a platform Social does not have, or Postiz holds unsettled posts or drafts. Mirrored history is read-only everywhere in Social: no edit, schedule, move, cancel or settle, no attention items, no metric reads (Postiz's id stays in the provider state, `originModule: "postiz"`). A disconnected account no longer stands for its channel; mapping the channel to another account moves it.
- **Inventory:** counts of what Postiz still holds and whether the switch is safe (`readyToSwitch`), in the panel and as `scripts/postiz-inventory.ts`.

| Route | Permission |
|---|---|
| `GET /api/projects/:projectId/marketing/social-migration` | project member |
| `PUT /api/projects/:projectId/marketing/social-migration/mapping` `{integrationId, accountId \| null}` | owner |
| `POST /api/projects/:projectId/marketing/social-migration/mirror` `{dryRun}` | owner |

## Assistant and MCP tools (S7)

Orbit Chat (feature `social`, while the module is on for the project) and outside MCP clients (explicit, initially unchecked scope `orbit:social`) get the same tools. Plan: [superpowers/plans/2026-11-03-social-s7-mcp.md](superpowers/plans/2026-11-03-social-s7-mcp.md).

| Tool | Kind | Permission | What it does |
|---|---|---|---|
| `social_accounts` | read | `social.read` | Live accounts (`items`) with status, posting verified and the longest text; disconnected ones only in `archivedAccounts`; no tokens or connection ids |
| `social_calendar` | read | `social.read` | Posts timed in at most 31 days (filters: accounts, platforms, statuses, origins), at most 200 with `truncated`; each with `originRef` |
| `social_post_get` | read | `social.read` | One post: text per account, image metadata, schedule, approval, check results, version, publications, and `originRef` (the Marketing publication, hand-off or Postiz record behind it, else null) |
| `social_post_status` | read | `social.read` | Status and publications of up to 20 posts; unknown ids under `missing` |
| `social_validate` | read | `social.compose` | Checks a draft against the platform rules without saving it or calling a platform |
| `social_draft_create`, `social_draft_update` | proposal W0 | `social.compose` | A draft (origin `mcp` or `assistant`) or new content for a post; the owner sees the exact texts per account |
| `social_cancel` | proposal W0 | `social.compose` | A planned or approved post back to a draft |
| `social_schedule`, `social_publish_now` | proposal W2 | `social.publish` | Publish an existing post at a time or right away |
| `social_create_and_publish` | proposal W2 | `social.compose` and `social.publish` | Create and schedule a complete new post, or hand it to the publishing worker immediately, with one owner decision |
| `social_media_list` | read | `social.read` | The media library: name search, type and MIME filters, newest/oldest, cursor pages (≤ 100); media id, dimensions, sizes, alt text and an Orbit preview link |
| `social_drive_files` | read (MCP only) | `social.compose` | Folders and images of the project's Google Drive folder (Orbit's own connection, inside the root), with the `driveFileId` for the import; a subfolder by `folderId` (id or Drive folder link) or `path` (folder names from the root, `A/B`); name query per folder, sort, pages |
| `social_media_import` | internal write (W0, MCP only) | `social.compose` | An image into the library from the project's Google Drive, an HTTPS URL or an Orbit file; returns the media id |
| `social_media_upload` | internal write (W0, MCP only) | `social.compose` | A new image: inline base64 (≤ 160 KB), a client-held file (download URL) or a one-time upload session; returns the media id |

- **Archived accounts (2026-11-10):** `social_accounts` lists only accounts that are not disconnected in `items`. A disconnected account (status `disabled`) keeps its row for the history of its posts but is no posting target (drafts and checks refuse it with `SOCIAL_ACCOUNT_NOT_ACTIVE`); it is listed apart in the additive `archivedAccounts` with `accountId`, `platform`, `handle`, `displayName`, `status` and `disabledAt` only. Reconnecting the same account in the same project makes it live again. The REST list `GET …/social/accounts` still returns every account with `disabledAt`; the Accounts page shows disconnected ones in a collapsed "Archived accounts" section without actions.
- **Approvals.** Every proposal creates an ActionRequest (S-D9). An agent mandate can cover an eligible W0 proposal at zero cost. W2 always requires an explicit owner decision. For an existing draft, a schedule or publish-now proposal stores the exact package for Decisions and leaves the post in its current state while the proposal is pending. A package change makes the approval stale (`SOCIAL_APPROVAL_STALE`). A schedule less than two minutes away at approval is refused (`SOCIAL_SCHEDULE_TOO_SOON`).
- **Proposals over MCP** need `ORBIT_MCP_TASKS` and the gateway's proposals switch, like Support, Finance and Work; idempotency keys work as there (same key and arguments: the same request; other arguments: `IDEMPOTENCY_KEY_CONFLICT`).
- **Chat budget:** the original eleven chat tools add about 10 KB to a Claude chat's fixed part (tool schemas use a short UUID pattern for this reason); `social_media_list` is about 0.9 KB of it. Import and upload are not offered to Orbit Chat.

### One owner approval for a new publication (SOCIAL-SAF-01)

Use `social_accounts` to choose connected targets and `social_media_list` to reuse
project library IDs. Prepare any new images in that library. Call
`social_create_and_publish` once when the post, target accounts and publication
timing are ready. Keep `social_draft_create` for draft-only work and
`social_schedule` or `social_publish_now` for a post that already exists.

```json
{
  "projectId": "00000000-0000-4000-8000-000000000001",
  "title": "FamilyPlan iOS Update",
  "baseText": "Die neue Version ist verfügbar!",
  "baseMedia": ["00000000-0000-4000-8000-000000000002"],
  "variants": [
    { "accountId": "00000000-0000-4000-8000-000000000003" },
    {
      "accountId": "00000000-0000-4000-8000-000000000004",
      "text": "Individueller Instagram-Text"
    }
  ],
  "publication": { "mode": "schedule", "local": "2027-01-05T18:00", "timeZone": "Europe/Berlin" },
  "idempotencyKey": "familyplan-ios-update-2027-01-05"
}
```

Replace the example IDs with the project's IDs, and choose a future date.
MCP requires `projectId` when the connection has access to multiple projects.
Orbit Assistant uses the current project.

| Field | Contract |
|---|---|
| `title`, `baseText`, `baseMedia` | Optional title (up to 200 characters), shared text (up to 25,000 characters), and an ordered array of up to 10 project media UUIDs. Use an empty media array if all targets accept text-only posts. |
| `variants[]` | One to ten distinct target accounts. Each entry has an `accountId` UUID, plus optional `text` (up to 25,000 characters), ordered `media` (up to 10 UUIDs), and platform `options`. Omit text or media to inherit the shared values. Alt text comes from the Media Library. |
| `publication` | `{"mode":"now"}` queues the worker on approval. `{"mode":"schedule", "at":"…"}` uses an ISO 8601 instant with offset and displays it in the project timezone. Alternatively use `local` (YYYY-MM-DDTHH:mm), optional IANA `timeZone` (defaults to the project zone) and `fold: "earlier" \| "later"` for a duplicated local time. Exactly one of `at` and `local` is required for scheduling. |
| `idempotencyKey` | A string of 1–128 characters. Reuse the same key and arguments for retries of one intent. Use a new key for changed arguments after resolving the prior request. |

Platform options follow the same rules as the Social editor. X accepts
`replySettings`, Telegram accepts `disableLinkPreview` and `silent`, and
YouTube requires its `title`, `privacy` and `madeForKids` values.

1. The tool validates the full package and returns `actionRequestId`,
   `approveUrl`, `status`, `requiresApproval` and `deduplicated`. Pending
   proposals contain the immutable preview and package hash. A post,
   publication record and dispatch job are first created after approval.
2. The owner opens Decisions to review the target accounts, full texts, ordered
   media and alt text, options, resolved timing and validation. Approving
   rechecks the requester and request, including current MCP consent, target
   accounts, media content and schedule. The same schedule rules apply on
   approval (two-minute minimum lead time, 365-day horizon, and explicit DST
   disambiguation). A stale package or slot fails the decision without
   scheduling a replacement. Rejecting leaves no post. The card includes
   the current validation mode (live or test).
3. After approval, an external client reads `orbit_get_action_result` with
   `projectId` and `actionRequestId` to get the execution receipt and
   `postId`. A consumed request's result includes `postId`, post `version`,
   post `status` and per-account `publications`. In Orbit Assistant, repeat
   the original call with the same key to read the existing request and its
   result. A scheduled post appears in the Social calendar. Use
   `social_post_status` to follow delivery. For immediate publication,
   `approved` means queued, `publishing` means underway and `published` means
   complete. Check the publication record for each account before claiming
   success and report records with `test: true` as simulations.

The post's canonical package includes its reserved ID, title, display time and
time zone, target identities, options and effective per-account content. Each
media row binds the original and selected rendition content digests as well as
its format and dimensions. The worker verifies the persisted package and
rendition before a provider send, including after any originating work-order
history has been purged. Existing posts retain their existing hash format.

The operation uses the existing proposal flags and OAuth scopes
`orbit:propose` and `orbit:social`. Receipt and status reads use
`orbit:read` and retain their existing content and project checks. After
deployment, clients that fetch `tools/list` dynamically see the additive
definition. In ChatGPT or other clients with cached tool definitions, refresh
the connector's tool list or reload the connection. Reauthorize only if the
connection lacks the required scopes or project access.

**Release and rollback.** This operation uses the existing ActionRequest,
Social and dispatch records, with no database migration. Release the API,
MCP gateway, existing worker and web renderer together. Before reverting,
coordinate with requesters to stop submitting new proposals. Resolve or expire
pending `social.mcp.social_create_and_publish` requests. Let approved dispatches
finish on the compatible worker or cancel the remaining schedules through
Social before reverting that worker. A worker from before this release cannot
verify the new package format and will refuse to dispatch these posts. Cancel
and obtain fresh approval on the reverted release if a pending schedule must
be recreated. The existing admission switch
`ORBIT_MCP_PROPOSALS` can stop new external MCP proposals and applies to
all modules. Use the calendar, job state and per-target publication records to
confirm the rollback state and reconcile any unknown provider outcome.

### Media over MCP (2026-11-07)

The four media tools use the library above (`media/library.ts`, `media/mcp-tools.ts`); there is no second store. Use a returned `mediaId` in `baseMedia` or `variants[].media` when proposing a draft, updating a draft, or preparing a publication. Facebook and Instagram can carry different images. `social_validate` checks platform rules for draft content.

- **Scopes and rights.** `social_media_list` needs `orbit:read` + `orbit:social` and `social.read` (viewers too); `social_drive_files` the same scopes and `social.compose` (it serves the import). Import and upload are the gateway's first `W0_internal` tools: `orbit:write` + `orbit:social` and `social.compose` (owners, editors), the module on in the project. A library image is internal and private, so no ActionRequest is created (like the native upload); `orbit:write` is the explicit consent. A client connected before this change reconnects and ticks the scopes. Discovery (`tools/list`) assumes `orbit:write` like the content scopes, so a client that asks only for the scopes its listed tools declare (ChatGPT) sees import and upload with `orbit:write` + `orbit:social` in their security schemes; a call without `orbit:write` answers `INSUFFICIENT_SCOPE` with a step-up challenge and stores nothing. `orbit:propose` is not assumed.
- **Idempotency.** Every write takes `idempotencyKey`. The same member, client, tool and key with the same arguments return the first result (`deduplicated: true`, nothing is fetched again); other arguments answer 409 `IDEMPOTENCY_KEY_CONFLICT`. Receipts are `Entity` rows of kind `social_media_receipt` (ids and an argument hash only; like upload sessions, left out of the project export and not readable through the generic collection API). Independently, an image whose normalized bytes match a live library image returns that image (`duplicate: true`) instead of a second copy. Simultaneous calls in the same gateway process for the same key and arguments share the first request's work, including its image decoder slot. The database rechecks the receipt and normalized image under the project lock across processes. A duplicate image's extra files are deleted. A retry after a gateway timeout is safe with the same key.
- **Retention.** The hourly periodic task `social-media-mcp-cleanup` deletes upload sessions a day after they were opened (a finished session can be read back by `sessionId` until then) and receipts after 30 days (the retry window); library images stay.
- **Google Drive** (`source: "drive"`, `driveFileId`: an id or a pasted Drive link; `social_drive_files` lists them). Read through Orbit's own per-project Drive connection (OAuth scope `https://www.googleapis.com/auth/drive`, Settings → Google Drive) and only inside the project's configured Drive folder (`GOOGLE_DRIVE_FILE_OUTSIDE_ROOT` otherwise). No "anyone with the link" sharing is needed. A Google Drive connection of ChatGPT or Claude does not authorize Orbit; its file ids still work when the file lies in the project's folder. Without an Orbit Drive connection the import answers the Drive connection's own error. `social_drive_files` treats a `folderId` Google cannot read as a folder name or path below the root (clients often pass the name they saw) and otherwise answers `SOCIAL_DRIVE_FOLDER_NOT_FOUND` (404); a path level with several equal names answers `SOCIAL_DRIVE_FOLDER_AMBIGUOUS` (409).
- **HTTPS URL** (`source: "url"`). Port 443 only, no credentials; the connectors' SSRF-safe transport resolves the host once, refuses loopback, private, link-local and other non-public addresses and pins the checked address; at most three redirects, each checked again (an `http:` target is refused); 20 s, body capped at `FILES_MAX_BYTES`. Codes: `SOCIAL_MEDIA_URL_NOT_ALLOWED`, `SOCIAL_MEDIA_URL_INVALID`, `SOCIAL_MEDIA_URL_REDIRECTS`, `SOCIAL_MEDIA_URL_UNREACHABLE`, `SOCIAL_MEDIA_TOO_LARGE`.
- **Orbit file** (`source: "orbit_file"`, `fileId`). A file of the library itself returns that image. Any other platform file must be readable by the member through `GET /files/:fileId` (same rule, `readMemberFile`); files of modules with their own MCP consent (Support, Finance, Work, Issues) and the platform's own files are refused (`SOCIAL_MEDIA_SOURCE_NOT_ALLOWED`). Marketing's brand and generated images live in Drive or `Entity` data: use the Drive source for them (Social does not read Marketing).
- **Upload.** `data` (base64 or a `data:` URL, ≤ 160 KB decoded, inside the gateway's 256 KB request limit); `file` `{download_url, file_id, mime_type?, file_name?}`, which ChatGPT fills with a file of the conversation (`_meta["openai/fileParams"]`; see **ChatGPT files** below); or, without either, an **upload session**: `status: "upload_required"` with `upload.url`, `method: "PUT"`, the `Content-Type` to send, `maxBytes` and `expiresAt`. The client PUTs the raw bytes within 15 minutes and gets `201 {mediaId, …}`; `social_media_upload` with `sessionId` reads the result. Sessions are `Entity` rows of kind `social_media_upload` bound to the member, client and declared type; the URL `/api/public/social/media-uploads/<token>` carries a 128-bit HMAC over project, session and expiry (key derived from `AUTH_SECRET`, label `orbit-social-upload-v1`). The token is checked before the body is read; then the session (pending, unexpired, claimed once by a versioned write), the member's current membership, module role and the module, the declared and the sniffed type. A failed upload leaves the session pending until it expires; a used, expired or forged one answers 404. The route needs `ORBIT_PUBLIC_INGRESS` (`SOCIAL_UPLOAD_SESSION_UNAVAILABLE` otherwise) and is exempt from the browser Origin check: the signed URL is the credential.
- **ChatGPT files.** The tool publishes `file` over MCP as the plain file object the Apps SDK requires (`mcpParameters`: `download_url` and `file_id` required, `mime_type` and `file_name` declared and optional, no nullable union); after a change to this shape, ChatGPT must refresh the connector's tools. `file` alone is enough: `name` falls back to `file_name`, and without an `idempotencyKey` the file id is the key. The download URL is short-lived and differs on every retry, so the idempotency check uses the file id, not the URL. The download runs like the HTTPS URL import (SSRF-safe transport, `FILES_MAX_BYTES`, `SOCIAL_MEDIA_TOO_LARGE`), and the bytes decide the type (PNG, JPEG, WebP, otherwise `SOCIAL_MEDIA_TYPE`), whatever `mimeType`, `mime_type` or the server's header says. A `video/*` `mime_type` is refused before the download (`SOCIAL_VIDEO_NOT_AVAILABLE`); a `download_url` that is not `https:`, such as a sandbox path `/mnt/data/…`, answers `SOCIAL_MEDIA_FILE_REFERENCE_INVALID`.
- **Audit and logs.** `social.media.uploaded` records type, size and source (`drive`, `url`, `orbit_file`, `mcp_upload`, `mcp_upload_session`); `social.media.mcp_stored`, `social.media.upload_session_opened` and `social.media.upload_session_completed` record ids, tool and duplicate only. The gateway's call log keeps only an argument hash, so base64 data, URLs and tokens are not logged.
- **Limits.** PNG, JPEG, WebP (videos `SOCIAL_VIDEO_NOT_AVAILABLE`); `FILES_MAX_BYTES` (default 20 MB) and the project quota `FILES_PROJECT_QUOTA_BYTES` (default 100 MB; every image is stored twice, original and rendition); two images prepared at a time per process (`SOCIAL_MEDIA_BUSY`); the gateway's request limits per grant, user and client; 60 upload PUTs per minute per address.

## Setting up the developer apps (for the owner of the installation)

1. **Meta:** create a Meta app of type Business. Add Facebook Login for Business and create a configuration with a *user access token* and the permissions `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`; note its configuration id. Valid OAuth redirect URI: `<Orbit address>/api/social/oauth/callback/meta`. People with a role on the app can connect their own Pages without App Review (Standard Access). **While the app is in development mode, only app members see its posts**; before public posting (S5) the app must be Live, which needs a privacy policy URL and the data-deletion callback URL `<Orbit address>/api/callbacks/social/meta-data-deletion` (requires `ORBIT_PUBLIC_INGRESS`).
2. **X:** create a project and app in the X developer portal with OAuth 2.0, type *confidential client* (web app), callback `<Orbit address>/api/social/oauth/callback/x`. An existing X app (for example the one Postiz uses) works too: add the Orbit callback next to the existing one and use its OAuth 2.0 client id and secret, not the API key. Orbit cannot check the X app on its own (X needs a signed-in account), so the administration offers no "Check" for it; the accounts page says when the app is missing or its keys are not valid, and the first connection is the real check. X bills per use (as of 2026-11-02: a post $0.015, a post with a link $0.20); set a spending cap there.
3. In Orbit: create both apps as system connections with the JSON secrets above, grant them to the organization and then to the projects.
4. **Telegram:** create a bot with @BotFather for publishing only (not the project's Orbit bot) and make it an administrator of the channel with the right to post, or add it to the group as a member allowed to write.

## Platform constraints known so far

| Platform | Constraint | Phase |
|---|---|---|
| Instagram | Images JPEG only, aspect ratio 4:5 to 1.91:1, at most 8 MB, at a public URL; at most 50 API posts per 24 h (read `content_publishing_limit` at runtime); captions ≤ 2200 characters, ≤ 30 hashtags | S3, S5 |
| Facebook | Posts of an app in development mode are visible only to app members; Page photos JPEG/PNG ≤ 4 MB; unpublished photos expire after about 24 h; text up to 63,206 characters | S5, S5b |
| X | `POST /2/tweets` 100 per 15 min per user; images ≤ 5 MB, up to 4 per post; refresh tokens rotate; text 280 weighted characters, X Premium accounts up to 25,000 (the SDK 0.5.0 `prepareTarget` knows only 280, so long posts are checked by Orbit and S5 calls the adapter's `publishTarget` directly) | S4, S5 |
| Telegram | ~20 messages per minute in a group or channel (documented for groups), 1 per second per chat; photo uploads ≤ 10 MB, captions ≤ 1024 characters | S5 |

## EDS Labs company channels

Use the Social accounts view in the EDS-Labs project. Configure each approved developer app as a system connection and grant it for `social_oauth` to the organization, then only to the intended project. The system connection pins the target identity. Its account row and OAuth credentials remain project scoped.

| Provider | System connection | Target and prerequisites |
|---|---|---|
| LinkedIn | `social.app.linkedin` | Numeric Company Page ID and an approved Company Page administrator. Enable Community Management with `r_organization_admin` and `w_organization_social`. The adapter uses LinkedIn Marketing API version `202610`. |
| YouTube | `social.app.youtube` | Canonical `UC…` channel ID. Enable YouTube Data API v3 and configure Google web OAuth with `youtube.upload` and `youtube.readonly`. During consent, select the channel's identity. |
| TikTok inbox | `social.app.tiktok` | Optional. Set the official `@username` and obtain approval for `user.info.basic`, `user.info.profile` and `video.upload`. |

The corresponding OAuth redirect paths end in `/api/social/oauth/callback/linkedin`, `/youtube` and `/tiktok` on the Orbit web origin. Keep credentials in central connections. Configure `ORBIT_SOCIAL_PLATFORMS` one provider at a time when ready. The `tiktok` flag only enables uploading a draft to the inbox with an authorized account.

- LinkedIn posts text with up to one image. Verify writing with an approved Company Page post before enabling routine publication.
- Upload pilot videos from Social → Media with S3-compatible file storage enabled. One vertical H.264 MP4 per variant, up to 60 seconds and the smaller of 20 MiB and `FILES_MAX_BYTES`. Orbit checks container metadata, stores the bytes encrypted and serves authorized downloads. Drive and MCP uploads still accept images only.
- YouTube requires explicit title, description (the variant text), visibility and made-for-kids choice. Verify writing with a private video first. Orbit resumes the same upload session after a confirmed partial transfer and reads video processing before confirming publication.
- Add a TikTok profile manually to use the download workflow. At the approved slot, download the video and copy its caption from the post. A configured inbox connection can send the video and leaves publication to the account owner. Record the canonical video URL from the same profile to close the publication in Orbit.
- For EDS-Labs Marketing, use the [project migration runbook](SOCIAL_POSTIZ_MIGRATION.md#per-project) for the existing X mapping, history mirror, drain and switch. Select LinkedIn by its native account after write verification and channel-policy approval. YouTube and TikTok use Social's composer.

Treat provider OAuth and outbound writes as high-risk. The main threats are token substitution, cross-project asset access and duplicate publication after transport failure. Grant only the expected identities, keep approved media and options bound to the existing package hash, and reconcile unknown outcomes before considering a new approval. For rollout, validate the additive migration in isolated PostgreSQL and obtain production approval for the schema hash, credentials and provider flags. To stop outbound writes during a problem, disable the affected platform in the installation allowlist and reconcile any already accepted upload before re-enabling the flag. TikTok can continue using its manual workflow.
