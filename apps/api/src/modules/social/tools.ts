import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { approvedOperation, readOperation } from "../../platform/tasks/operation-tools.ts";
import type { RequestedBy } from "../action-requests.ts";
import { SOCIAL_SCOPE } from "../../platform/mcp/scopes.ts";
import { data, DomainError, entity, hash } from "../../shared.ts";
import { listAccounts } from "./accounts/accounts.ts";
import { calendarItems } from "./calendar/calendar.ts";
import { SOCIAL_COMPOSE, SOCIAL_PUBLISH, SOCIAL_READ } from "./permissions.ts";
import { applyApprovedSchedule, proposedSchedule, type ProposedSchedule, type ProposedTime } from "./posts/approval.ts";
import {
  APPROVAL_BEARING,
  cancelPost,
  createPost,
  draftIssues,
  draftPreview,
  getPost,
  requireWritable,
  updatePost,
  type PostView,
} from "./posts/posts.ts";
import { TEXT_LIMITS, youtubeOptions } from "./posts/validation.ts";
import {
  preparedPublication,
  publicationInput,
  publicationTime,
  type PreparedPublication,
} from "./posts/create-and-publish.ts";
import { socialDriveFilesTool, socialMediaImportTool, socialMediaListTool, socialMediaUploadTool } from "./media/mcp-tools.ts";

// The social module's assistant and MCP tools (ADR 0020 §6.5, S7): reads of
// accounts, the calendar and posts, and a check that saves nothing. Every
// tool needs the module enabled, the member's permission and, over MCP, the
// explicit content scope orbit:social. Outputs carry no tokens, connection
// ids or file ids.

const shared = {
  module: "social",
  feature: "social" as const,
  mcpScopes: [SOCIAL_SCOPE],
};

const STATUSES = [
  "draft",
  "needs_approval",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "partially_published",
  "failed",
  "canceled",
  "archived",
] as const;
const PLATFORMS = ["x", "facebook", "instagram", "telegram", "linkedin", "youtube", "tiktok"] as const;
const ORIGINS = ["manual", "marketing", "mcp", "assistant", "legacy_postiz"] as const;
const CALENDAR_DAYS = 31;
// A UUID with a short pattern: id puts a long one into every tool
// schema the model receives (chat budget, S7).
const id = z.string().regex(/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/);
const CALENDAR_ITEMS = 200;

/** The longest text a post on the account may have. */
function textLimit(platform: string, settings: { xLongPosts: boolean }) {
  if (platform === "linkedin" || platform === "youtube" || platform === "tiktok") return TEXT_LIMITS[platform];
  if (platform === "x") return settings.xLongPosts ? TEXT_LIMITS.xLong : TEXT_LIMITS.x;
  return TEXT_LIMITS[platform as "instagram" | "facebook" | "telegram"];
}

const publicationOut = (p: PostView["publications"][number]) => ({
  accountId: p.accountId,
  platform: p.platform,
  status: p.status,
  permalink: p.permalink,
  publishedAt: p.publishedAt,
  blockedCode: p.blockedCode,
  lastErrorCode: p.lastErrorCode,
  test: p.test,
});

// ----------------------------------------------------------------- reads

export const socialAccountsTool = readOperation({
  ...shared,
  name: "social_accounts",
  agent: { title: { en: "Social accounts", de: "Social-Konten" }, summary: { en: "Reads available posting accounts.", de: "Liest verfügbare Social-Konten." } },
  description:
    "The project's social accounts (X, Facebook Pages, Instagram, Telegram channels): status, posting verified, longest text. Disconnected ones are only in archivedAccounts (no posting target).",
  input: z.object({}).strict(),
  permission: SOCIAL_READ,
  async run(tx, scope) {
    const { items } = await listAccounts(tx, scope);
    // Disconnected accounts stay for the history of their posts (WP4): they
    // are no posting target, so they are listed apart with their names only.
    const live = items.filter((a) => a.status !== "disabled");
    const archived = items.filter((a) => a.status === "disabled");
    return {
      items: live.map((a) => ({
        accountId: a.id,
        platform: a.platform,
        handle: a.handle,
        displayName: a.displayName,
        status: a.status,
        capability: a.capability,
        lastCheckCode: a.lastCheckCode,
        textLimit: textLimit(a.platform, a.settings),
      })),
      archivedAccounts: archived.map((a) => ({
        accountId: a.id,
        platform: a.platform,
        handle: a.handle,
        displayName: a.displayName,
        status: a.status,
        disabledAt: a.disabledAt,
      })),
    };
  },
});

export const socialCalendarTool = readOperation({
  ...shared,
  name: "social_calendar",
  description:
    "Posts timed between from and to (ISO, at most 31 days) with status, approval, accounts and publications; at most 200 (see truncated).",
  input: z
    .object({
      from: z.iso.datetime({ offset: true }),
      to: z.iso.datetime({ offset: true }),
      accountIds: z.array(id).max(20).optional(),
      platforms: z.array(z.enum(PLATFORMS)).max(4).optional(),
      statuses: z.array(z.enum(STATUSES)).max(10).optional(),
      origins: z.array(z.enum(ORIGINS)).max(5).optional(),
    })
    .strict(),
  permission: SOCIAL_READ,
  async run(tx, scope, args) {
    if (Date.parse(args.to) - Date.parse(args.from) > CALENDAR_DAYS * 86_400_000)
      throw new DomainError("SOCIAL_RANGE_TOO_LARGE", 422);
    const csv = (values?: readonly string[]) => (values?.length ? values.join(",") : undefined);
    const { items, truncated } = await calendarItems(
      tx,
      scope,
      {
        from: args.from,
        to: args.to,
        accountIds: csv(args.accountIds),
        platforms: csv(args.platforms),
        statuses: csv(args.statuses),
        origins: csv(args.origins),
      },
      CALENDAR_ITEMS,
    );
    return {
      items: items.map((i) => ({
        postId: i.id,
        title: i.title,
        excerpt: i.excerpt,
        status: i.status,
        origin: i.origin,
        originRef: i.originRef,
        at: i.schedule.at,
        local: i.schedule.local,
        timeZone: i.schedule.timeZone,
        approvalState: i.approvalState,
        version: i.version,
        accounts: i.accounts,
        publications: i.publications,
      })),
      truncated,
    };
  },
});

export const socialPostGetTool = readOperation({
  ...shared,
  name: "social_post_get",
  description:
    "One post: text per account, images, schedule, approval, check results, version, publications with links.",
  input: z.object({ postId: id }).strict(),
  permission: SOCIAL_READ,
  async run(tx, scope, args) {
    const post = await getPost(tx, scope, args.postId);
    return {
      postId: post.id,
      title: post.title,
      status: post.status,
      origin: post.origin,
      // Marketing's publication or hand-off (or the Postiz record) behind the
      // post; its approval came from there, not from a Social approval.
      originRef: post.originRef,
      readOnly: post.readOnly,
      version: post.version,
      schedule: post.schedule,
      approval: { state: post.approval.state, approvedAt: post.approval.approvedAt },
      baseText: post.baseText,
      variants: post.variants.map((v) => ({
        accountId: v.accountId,
        platform: v.platform,
        handle: v.handle,
        body: v.body,
        media: v.media.map((m) => ({ mediaId: m.mediaId, width: m.width, height: m.height, altText: m.altText })),
        options: v.options,
        issues: v.issues,
      })),
      publications: post.publications.map(publicationOut),
    };
  },
});

export const socialPostStatusTool = readOperation({
  ...shared,
  name: "social_post_status",
  description:
    "Status and publication links for up to 20 posts; unknown IDs under missing. Use the postId from the execution receipt. Report each target's publication status, and label test results as simulated.",
  input: z.object({ postIds: z.array(id).min(1).max(20) }).strict(),
  permission: SOCIAL_READ,
  async run(tx, scope, args) {
    const items = [];
    const missing: string[] = [];
    for (const postId of new Set(args.postIds as string[])) {
      const found = await tx.socialPost.findFirst({ where: { id: postId, projectId: scope.projectId }, select: { id: true } });
      if (!found) {
        missing.push(postId);
        continue;
      }
      const post = await getPost(tx, scope, postId);
      items.push({ postId, status: post.status, publications: post.publications.map(publicationOut) });
    }
    return { items, missing };
  },
});

const optionsInput = z
  .object({
    replySettings: z.enum(["everyone", "following", "mentionedUsers"]).optional(),
    disableLinkPreview: z.boolean().optional(),
    silent: z.boolean().optional(),
  })
  .strict();
/** A draft as the tools take it: one text and images for all accounts, overrides per account. */
export const draftInput = z
  .object({
    title: z.string().trim().max(200).optional(),
    baseText: z.string().max(25_000),
    baseMedia: z.array(id).max(10),
    variants: z
      .array(
        z
          .object({
            accountId: id,
            text: z.string().max(25_000).optional(),
            media: z.array(id).max(10).optional(),
            options: optionsInput.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();

export const socialValidateTool = readOperation({
  ...shared,
  name: "social_validate",
  agent: { title: { en: "Check social draft", de: "Social-Entwurf prüfen" }, summary: { en: "Checks platform requirements without publishing.", de: "Prüft Plattformvorgaben ohne Veröffentlichung." } },
  description:
    "Check a draft (same input as social_draft_create) against each account's platform rules without saving it.",
  input: draftInput,
  permission: SOCIAL_COMPOSE,
  async run(tx, scope, args) {
    return { variants: await draftIssues(tx, scope, args) };
  },
});

// ------------------------------------------------------------ proposals

const proposal = {
  ...shared,
  // S-D9: the owner decides every MCP write; nothing happens before.
  deciderRole: "owner" as const,
  mcpProjectRequired: true,
  // Nothing spends money or needs a marketing publishing policy.
  policyRequired: false,
  requires: [] as const,
};
/** Internal changes only (ADR 0019): an owner may let agents do them without asking. */
const internal = { riskClass: "W0" as const, mandate: { maxCostMicrosPerAction: 0 } };

const originOf = (requester?: RequestedBy) => (requester?.kind === "mcp" ? "mcp" : "assistant");

async function postFor(tx: DbTx, scope: Scope, postId: string) {
  const post = await tx.socialPost.findFirst({ where: { id: postId, projectId: scope.projectId } });
  if (!post) throw new DomainError("NOT_FOUND", 404);
  return post;
}

const updateInput = draftInput.extend({ postId: id, version: z.int().min(1) }).strict();
const cancelInput = z.object({ postId: id, version: z.int().min(1) }).strict();

/**
 * The approval's view of a draft change: the texts per account, with
 * handles, and for an update the post as it is now: a change to a planned
 * or approved post ends its approval, and the owner must see that.
 */
const draftSummary =
  (change: "create" | "update") => (args: { title?: string }, context?: { variants?: unknown; current?: unknown; title?: string | null }) => ({
    operation: {
      kind: "social_draft",
      change,
      // An update without a title keeps the post's own (see run below).
      title: args.title ?? context?.title ?? null,
      variants: context?.variants ?? [],
      ...(context?.current ? { current: context.current } : {}),
    },
  });

export const socialDraftCreate = approvedOperation({
  ...internal,
  ...proposal,
  name: "social_draft_create",
  agent: { title: { en: "Prepare social draft", de: "Social-Entwurf vorbereiten" }, summary: { en: "Proposes a saved draft for approval; does not publish.", de: "Legt einen gespeicherten Entwurf zur Freigabe vor; veröffentlicht nicht." } },
  description:
    "Propose a draft only: baseText and baseMedia (media IDs) for all accounts, with optional text, media and options per account. For a new post ready for publication, use social_create_and_publish.",
  input: draftInput,
  permission: SOCIAL_COMPOSE,
  summary: draftSummary("create"),
  // The accounts and images as the service would take them, before asking.
  async validate(tx, scope, args) {
    await draftIssues(tx, scope, args);
  },
  approvalContext: async (tx, scope, args) => ({ variants: await draftPreview(tx, scope, args) }),
  async run(tx, scope, args, requester) {
    const post = await createPost(tx, scope, args, { origin: originOf(requester) });
    return { postId: post.id, version: post.version };
  },
});

export const socialDraftUpdate = approvedOperation({
  ...internal,
  ...proposal,
  name: "social_draft_update",
  description:
    "Propose new content for a post (with the version read); an approved or planned post becomes a draft again. Without title the post keeps its title.",
  input: updateInput,
  permission: SOCIAL_COMPOSE,
  summary: draftSummary("update"),
  async validate(tx, scope, args) {
    requireWritable(await postFor(tx, scope, args.postId), args.version);
    await draftIssues(tx, scope, { title: args.title, baseText: args.baseText, baseMedia: args.baseMedia, variants: args.variants });
  },
  approvalContext: async (tx, scope, args) => {
    const post = await getPost(tx, scope, args.postId);
    return {
      variants: await draftPreview(tx, scope, { title: args.title, baseText: args.baseText, baseMedia: args.baseMedia, variants: args.variants }),
      title: post.title ?? null,
      current: {
        status: post.status,
        local: post.schedule.local,
        timeZone: post.schedule.timeZone,
        approvalEnds: APPROVAL_BEARING.includes(post.status),
      },
    };
  },
  async run(tx, scope, args) {
    const { postId, ...content } = args as z.infer<typeof updateInput>;
    // Without a title the update keeps the post's own (it is a full content replace otherwise).
    const title = content.title ?? (await postFor(tx, scope, postId)).title ?? undefined;
    const post = await updatePost(tx, scope, postId, { ...content, ...(title ? { title } : {}) });
    return { postId: post.id, version: post.version };
  },
});

export const socialCancel = approvedOperation({
  ...internal,
  ...proposal,
  name: "social_cancel",
  description:
    "Propose to take a planned or approved post back to a draft (with the version read).",
  input: cancelInput,
  permission: SOCIAL_COMPOSE,
  summary: (args, context?: Record<string, unknown>) => ({ operation: { kind: "social_cancel", postId: args.postId, ...context } }),
  async validate(tx, scope, args) {
    const post = await postFor(tx, scope, args.postId);
    requireWritable(post, args.version, post.status === "publishing" ? ["publishing"] : APPROVAL_BEARING);
  },
  approvalContext: async (tx, scope, args) => {
    const post = await getPost(tx, scope, args.postId);
    return { title: post.title, status: post.status, at: post.schedule.at, local: post.schedule.local, timeZone: post.schedule.timeZone };
  },
  async run(tx, scope, args) {
    const post = await cancelPost(tx, scope, args.postId, args.version);
    return { postId: post.id, version: post.version, status: post.status };
  },
});

const scheduleInput = z
  .object({
    postId: id,
    version: z.int().min(1),
    at: z.iso.datetime({ offset: true }).optional(),
    local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
    timeZone: z.string().max(64).optional(),
    fold: z.enum(["earlier", "later"]).optional(),
  })
  .strict();
const publishInput = z.object({ postId: id, version: z.int().min(1) }).strict();

const whenOf = (args: { at?: string; local?: string; timeZone?: string; fold?: "earlier" | "later" } | null): ProposedTime =>
  args ? { mode: "at", at: args.at, local: args.local, timeZone: args.timeZone, fold: args.fold } : { mode: "now" };

/** The approval shows the exact package, like a native social post request (S4 renderer). */
const postSummary = (_args: unknown, context?: ProposedSchedule) => ({
  operation: context
    ? { kind: "social_post", mode: context.mode, at: context.at, local: context.local, timeZone: context.timeZone, variants: context.variants }
    : { kind: "social_post_unreadable" },
});

/**
 * Scheduling or publishing at once (W2, public): the owner decides the MCP
 * request, which is the post's approval; the run applies exactly the stored
 * package (a changed post makes it stale) and never asks a second time.
 */
function publishing(name: "social_schedule" | "social_publish_now", timed: boolean) {
  const input = timed ? scheduleInput : publishInput;
  type Args = z.infer<typeof scheduleInput>;
  const when = (args: Args) => whenOf(timed ? args : null);
  return approvedOperation({
    ...proposal,
    riskClass: "W2",
    name,
    description: timed
      ? "Propose to publish a post (with the version read) at `at` (ISO) or `local` (YYYY-MM-DDTHH:MM, optional IANA timeZone)."
      : "Propose to publish a post (with the version read) right after approval.",
    input,
    permission: SOCIAL_PUBLISH,
    summary: postSummary,
    async validate(tx, scope, args) {
      await proposedSchedule(tx, scope, args.postId, args.version, when(args));
    },
    approvalContext: (tx, scope, args) => proposedSchedule(tx, scope, args.postId, args.version, when(args)),
    async revalidateContext(tx, scope, args, saved) {
      const now = await proposedSchedule(tx, scope, args.postId, args.version, when(args));
      if (now.packageHash !== (saved as ProposedSchedule | undefined)?.packageHash)
        throw new DomainError("SOCIAL_APPROVAL_STALE", 409);
    },
    async run(tx, scope, args, _requester, request) {
      const row = await entity(tx, scope, "action_requests", request!.actionRequestId);
      const stored = data(row);
      if (typeof stored.decision?.userId !== "string") throw new DomainError("SOCIAL_APPROVAL_STALE", 409);
      const post = await applyApprovedSchedule(tx, scope, args.postId, args.version, when(args), {
        packageHash: (stored.payload.approvalContext as ProposedSchedule).packageHash,
        requestId: row.id,
        deciderId: stored.decision.userId,
      });
      return { postId: post.id, version: post.version, status: post.status };
    },
  });
}

export const socialSchedule = publishing("social_schedule", true);
export const socialPublishNow = publishing("social_publish_now", false);

// Keep a finite, strict schema for MCP and Assistant while the account's
// platform validator checks which options the target actually accepts.
const publicationOptions = optionsInput.extend({
  title: youtubeOptions.shape.title.optional(),
  privacy: youtubeOptions.shape.privacy.optional(),
  madeForKids: youtubeOptions.shape.madeForKids.optional(),
});
const createAndPublishInput = draftInput.extend({
  variants: z.array(draftInput.shape.variants.element.extend({ options: publicationOptions.optional() })).min(1).max(10),
  publication: publicationInput,
}).strict();

function publicationReceipt(post: PostView) {
  return {
    postId: post.id,
    version: post.version,
    status: post.status,
    publications: post.publications.map(publicationOut),
  };
}

export const socialCreateAndPublish = approvedOperation({
  ...proposal,
  humanApprovalOnly: true,
  riskClass: "W2",
  name: "social_create_and_publish",
  description:
    "Use for a complete new post: shared text and library media, per-account overrides, and publication mode schedule or now. One owner approval creates the post and queues dispatch. After approval, read the execution receipt with orbit_get_action_result (MCP) or retry with the same key (Assistant). Use social_post_status for actual publication results.",
  input: createAndPublishInput,
  permission: SOCIAL_PUBLISH,
  summary: (_args, context?: PreparedPublication) => ({
    operation: context
      ? {
          kind: "social_post",
          ...context,
          variants: context.variants.map((v) => ({
            ...v,
            media: v.media.map(({ mediaId, rendition, mime, width, height, altText }) =>
              ({ mediaId, rendition, mime, width, height, altText })),
          })),
        }
      : { kind: "social_post_unreadable" },
  }),
  async approvalContext(tx, scope, { publication, ...content }) {
    return preparedPublication(tx, scope, randomUUID(), content, publicationTime(publication));
  },
  async revalidateContext(tx, scope, { publication, ...content }, saved) {
    const context = saved as PreparedPublication | undefined;
    if (!context?.postId) throw new DomainError("SOCIAL_APPROVAL_STALE", 409);
    const current = await preparedPublication(tx, scope, context.postId, content, publicationTime(publication));
    if (hash(current) !== hash(context)) throw new DomainError("SOCIAL_APPROVAL_STALE", 409);
  },
  async run(tx, scope, { publication, ...content }, requester, request) {
    const row = await entity(tx, scope, "action_requests", request!.actionRequestId);
    const stored = data(row);
    const context = stored.payload.approvalContext as PreparedPublication;
    const post = await createPost(tx, scope, content, { reservedPublicationId: context.postId, origin: originOf(requester) });
    return publicationReceipt(await applyApprovedSchedule(tx, scope, post.id, post.version, publicationTime(publication), {
      packageHash: context.packageHash,
      requestId: row.id,
      deciderId: stored.decision.userId,
    }));
  },
  async executionResult(tx, scope, receipt: ReturnType<typeof publicationReceipt>) {
    return publicationReceipt(await getPost(tx, scope, receipt.postId));
  },
});

const reads = [socialAccountsTool, socialCalendarTool, socialPostGetTool, socialPostStatusTool, socialValidateTool, socialMediaListTool, socialDriveFilesTool];
const proposals = [socialDraftCreate, socialDraftUpdate, socialCancel, socialSchedule, socialPublishNow, socialCreateAndPublish];
// Library writes (media/mcp-tools.ts): internal, MCP only, need orbit:write.
const internalWrites = [socialMediaImportTool, socialMediaUploadTool];

export const socialTools = [...reads, ...proposals.map((p) => p.tool), ...internalWrites];
export const socialMcpActionTypes = Object.fromEntries(proposals.map((p) => [p.actionType, p.action]));

export const socialInstructions = [
  "Social: read connected accounts with social_accounts and existing posts with social_calendar or social_post_get. For a new post with complete content, targets and timing, prefer social_create_and_publish. Use social_draft_create for a draft only, or social_schedule / social_publish_now for an existing post.",
  "Images: reuse IDs from social_media_list in baseMedia or per-account media. Use the project's media library for new assets (external MCP: social_media_import or social_media_upload). Use social_validate for draft checks.",
  "For social_create_and_publish, give the owner the approveUrl for one decision in Orbit. To read the execution receipt, retry the same arguments and idempotencyKey. Use its postId with social_post_status to confirm each published target. Label any test result as simulated. Never open a second approval for the same post.",
];
