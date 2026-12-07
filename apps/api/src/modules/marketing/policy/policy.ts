import { ownedPlanRefusal } from "../plans/execution.ts";
import { hasFactPlaceholder } from "./fact-placeholders.ts";
import {
  authorize,
  PROJECT_OWN,
} from "../../../platform/tenancy/permissions.ts";
import { activePolicyRecord } from "../../../platform/ai/spend-mandate.ts";
import { calendarConflicts } from "../publishing/calendar.ts";
import { isAssignedPostizChannel } from "../publishing/postiz-assignment.ts";
import {
  autopilotReleaseAllowedOnBackend,
  publishingBackend,
} from "../publishing/backend.ts";
import {
  accountForChannel,
  publishingBlockers,
  recentPublishedTexts,
} from "../../social/contract.ts";
import { closedDraftStatus } from "../approval-state.ts";
import { invalidateContent } from "../pipeline/content-invalidation.ts";
import {
  CONTENT_CLOSED,
  refuseClosedContent,
} from "../pipeline/content-decisions.ts";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import {
  compatibleBookingProfile,
  profileGuardrailProblems,
} from "../brand/marketing-profile.ts";
import type { BookingReview } from "../publishing/booking-review.ts";
import {
  channelLimitExceeded,
  finalPostText,
  MEDIA_REQUIRED,
  resolveChannelRules,
} from "../publishing/channel-rules.ts";
import { renditionComponentsHold } from "./rendition-rights.ts";
import { aiImageLabelsEnabled } from "../../../platform/provenance/image-provenance.ts";
import { aiLabelBlocker, labeledSourceHolds } from "../brand/ai-labels.ts";
import { assetBytes } from "../../assets.ts";
import { creativeStudioEnabled } from "../creative/flag.ts";
import { channelPostsNear } from "../agents/channel-posts.ts";
import { agentReviewAccepted, confirmedHash } from "../agents/agent-review.ts";
import {
  ASSIGNMENT_DELIVERS_POSTIZ_DRAFTS,
  confirmedDelivery,
  approvalModeOf,
  assignmentHash,
} from "../agents/assignments.ts";
import { actorScope } from "../../../platform/tenancy/member-scope.ts";
import { assertModuleEnabled } from "../../../platform/modules/enforcement.ts";
import { currentMarketingProfile } from "../brand/marketing-profile.ts";
import { factClaimMatches, loadBrandTerms } from "./fact-claims.ts";
import {
  DUPLICATE_DRAFT_SIMILARITY,
  draftSimilarity,
} from "../pipeline/draft-similarity.ts";
import {
  policy as policySchema,
  type Scope,
} from "../../../../../../packages/schemas/src/index.ts";
import {
  EDITORIAL_EVIDENCE_CHANGES,
  validateEvidence,
  validateActiveIndexEvaluation,
} from "../../../../../../packages/knowledge/src/index.ts";
import {
  data,
  entity,
  list,
  hash,
  DomainError,
  create,
  update,
  audit,
} from "../../../shared.ts";
export async function activePolicy(tx: DbTx, scope: Scope) {
  return activePolicyRecord(tx, scope);
}
/**
 * Whether a post under the policy mode needs the owner's approval of its
 * exact package: in assisted mode, and in autopilot on Social without the
 * owner's switch (Postiz and a Postiz drain keep their behaviour). So
 * turning the switch off holds pending autopilot posts at their claim, and
 * an owner's release records the approval it then needs.
 */
export async function packageApprovalRequired(
  tx: DbTx,
  scope: Scope,
  mode: unknown,
) {
  return (
    mode === "assisted" ||
    (mode === "autopilot" && !(await autopilotReleaseAllowedOnBackend(tx, scope)))
  );
}
export async function packageFor(tx: DbTx, scope: Scope, contentId: string) {
  const content = await entity(tx, scope, "content", contentId);
  const policy = await activePolicy(tx, scope);
  const asset = data(content).assetId
    ? await entity(tx, scope, "assets", data(content).assetId)
    : null;
  const evidence = await entity(
    tx,
    scope,
    "evidence",
    data(content).evidenceId,
  );
  const assignment = await contentAssignment(tx, scope, data(content));
  const humanEach = requiresHuman(data(content), assignment);
  // A project on Social (S9) binds the Social account behind the channel;
  // a Postiz project's input stays exactly as before.
  const social =
    (await publishingBackend(tx, scope)) === "social"
      ? { account: await accountForChannel(tx, scope, data(content).channel) }
      : null;
  const connector = social
    ? undefined
    : (await list(tx, scope, "connectors")).find(
        (x) =>
          data(x).provider === "postiz" &&
          (data(x).status === "write_verified" ||
            (humanEach && data(x).status === "read_verified")),
      );
  const profile = humanEach ? await currentMarketingProfile(tx, scope) : null;
  const packageData = {
    projectId: scope.projectId,
    ...(social
      ? {
          // The account, not its version: a health refusal and restore
          // must not re-block approved posts; Social re-checks at send.
          publishingBackend: "social",
          socialAccountId: social.account?.accountId ?? null,
        }
      : {
          connectorId: connector?.id ?? null,
          connectorVersion: connector?.version ?? null,
          connectorBaseUrl: connector ? data(connector).baseUrl : null,
        }),
    contentId,
    contentVersion: content.version,
    body: data(content).body,
    title: data(content).title,
    channel: data(content).channel,
    targetUrl: data(content).targetUrl ?? null,
    assetId: asset?.id ?? null,
    assetVersion: asset?.version ?? null,
    assetHash: asset ? hash(data(asset)) : null,
    scheduledAt: data(content).scheduledAt ?? null,
    evidenceId: evidence.id,
    evidenceVersion: evidence.version,
    evidenceHash: hash(data(evidence)),
    policyId: policy?.id ?? null,
    policyVersion: policy?.version ?? null,
    ...(humanEach
      ? {
          approvalMode: "human_each",
          assignmentHash: assignment ? assignmentHash(data(assignment)) : null,
          confirmedAssignmentHash: assignment
            ? (data(assignment).confirmation?.assignmentHash ?? null)
            : null,
          profileVersion: profile?.version ?? null,
        }
      : {}),
  };
  return {
    content,
    policy,
    evidence,
    packageData,
    packageHash: hash(packageData),
  };
}
export const ASSIGNMENT_HUMAN_APPROVAL_REQUIRED =
  "ASSIGNMENT_HUMAN_APPROVAL_REQUIRED";

async function contentAssignment(
  tx: DbTx,
  scope: Scope,
  content: Record<string, any>,
) {
  if (
    typeof content.assignmentId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(content.assignmentId)
  )
    return null;
  return tx.entity.findFirst({
    where: {
      id: content.assignmentId,
      kind: "assignments",
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    },
  });
}
const requiresHuman = (
  content: Record<string, any>,
  assignment: { data: unknown } | null,
) =>
  approvalModeOf(content) === "human_each" ||
  (assignment !== null && approvalModeOf(data(assignment)) === "human_each");

/** Shared decision for all external handoffs; missing legacy modes keep their original mandate. */
export async function assignmentNeedsHumanApproval(
  tx: DbTx,
  scope: Scope,
  content: Record<string, any>,
) {
  return requiresHuman(content, await contentAssignment(tx, scope, content));
}

/** Shared final gate for publication and every Postiz draft path. Never bypassed by ignoreApproval or agent flags. */
export async function assignmentHumanApprovalBlocker(
  tx: DbTx,
  scope: Scope,
  contentId: string,
  at = new Date(),
  publicationId?: string,
  checkedPackage?: Awaited<ReturnType<typeof packageFor>>,
) {
  const content = await entity(tx, scope, "content", contentId);
  const assignment = await contentAssignment(tx, scope, data(content));
  if (assignment) {
    const planRefusal = await ownedPlanRefusal(
      tx,
      scope,
      data(assignment),
      new Date(),
      at,
    );
    if (planRefusal) return planRefusal;
  }
  if (!requiresHuman(data(content), assignment)) return null;
  const pkg = checkedPackage ?? (await packageFor(tx, scope, contentId));
  if (!assignment || !confirmedHash(data(assignment)))
    return ASSIGNMENT_HUMAN_APPROVAL_REQUIRED;
  await assertModuleEnabled(tx, scope, "marketing");
  const publication = publicationId
    ? await tx.entity.findFirst({
        where: {
          id: publicationId,
          kind: "publications",
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        },
      })
    : null;
  const continuing =
    publication &&
    data(publication).status === "sending" &&
    data(publication).contentId === contentId &&
    data(publication).packageHash === pkg.packageHash;
  const approvals = (await list(tx, scope, "approvals")).filter((row) => {
    const a = data(row);
    return (
      a.contentId === contentId &&
      a.packageHash === pkg.packageHash &&
      (a.status === "approved" ||
        (continuing &&
          a.status === "consumed" &&
          a.publicationId === publicationId)) &&
      new Date(a.expiresAt) > at
    );
  });
  for (const row of approvals) {
    const actor = await actorScope(
      scope.workspaceId,
      scope.projectId,
      String(data(row).userId),
    );
    if (actor?.role === "owner") return null;
  }
  return ASSIGNMENT_HUMAN_APPROVAL_REQUIRED;
}

export async function checkClaims(
  tx: DbTx,
  scope: Scope,
  contentId: string,
  at = new Date(),
  bookingReview?: BookingReview,
) {
  const content = await entity(tx, scope, "content", contentId),
    v = data(content),
    problems: string[] = [];
  if (
    (v.recoveredFromPublicationId ||
      requiresHuman(v, await contentAssignment(tx, scope, v))) &&
    v.humanReviewedBodyHash !== hash(v.body)
  )
    problems.push("HUMAN_CONTENT_REVIEW_REQUIRED");
  // The owner's review of exactly this text, or an agent review that stands in for it (spec §6).
  let reviewed: boolean | undefined;
  const contentReviewed = async () =>
    (reviewed ??=
      v.humanReviewedBodyHash === hash(v.body) ||
      (await agentReviewAccepted(tx, scope, v)));
  const evidence = await entity(tx, scope, "evidence", v.evidenceId);
  const validation = await validateEvidence(tx, scope, evidence.id, at);
  if ((validation as any).valid === false || (validation as any).ok === false)
    problems.push("EVIDENCE_INVALID");
  const e = data(evidence);
  if (e.status === "insufficient_evidence" || e.purpose !== "public")
    problems.push("INSUFFICIENT_PUBLIC_EVIDENCE");
  if (!v.claims?.length) problems.push("CLAIM_LEDGER_REQUIRED");
  if (hasFactPlaceholder(v.body)) problems.push("FACT_PLACEHOLDER_UNRESOLVED");
  // The mission CTA is owner-approved campaign copy, not a factual claim.
  // profileGuardrailProblems verifies it against the current profile and its
  // official link Fact, so a model-attached factId must not turn it into one.
  const mission = v.missionId
    ? await entity(tx, scope, "missions", v.missionId).catch((error) => {
        if (error instanceof DomainError) return null;
        throw error;
      })
    : null;
  const ctaText = (text: unknown) =>
    String(text)
      .replace(/[\s\p{P}]+$/u, "")
      .trim()
      .toLocaleLowerCase();
  const approvedCta =
    mission && typeof data(mission).targetAction === "string"
      ? ctaText(data(mission).targetAction)
      : null;
  // The profile's product words, read once and only for a fact claim (WP3.4).
  let brandTerms: readonly string[] | undefined;
  for (const claim of v.claims ?? []) {
    if (approvedCta && !claim.chunkId && ctaText(claim.text) === approvedCta) {
      if (!v.body.includes(claim.text)) problems.push("CLAIM_NOT_IN_CONTENT");
      continue;
    }
    if (claim.kind === "style") {
      if (!v.body.includes(claim.text)) problems.push("CLAIM_NOT_IN_CONTENT");
      if (
        !["Learn more.", "Mehr erfahren."].includes(claim.text) &&
        !(await contentReviewed())
      )
        problems.push("HUMAN_CONTENT_REVIEW_REQUIRED");
      continue;
    }
    if (!v.body.includes(claim.text)) problems.push("CLAIM_NOT_IN_CONTENT");
    if (claim.factId) {
      const fact = await tx.entity.findFirst({
        where: {
          id: claim.factId,
          kind: "facts",
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
        },
      });
      if (!fact) {
        problems.push("FACT_NOT_VERIFIED", "FACT_OUTSIDE_EVIDENCE");
        continue;
      }
      const f = data(fact);
      if (
        f.status !== "verified" ||
        f.publicUse !== true ||
        Date.parse(f.validFrom) > at.valueOf() ||
        (f.validUntil && Date.parse(f.validUntil) <= at.valueOf())
      )
        problems.push("FACT_NOT_VERIFIED");
      brandTerms ??= await loadBrandTerms(tx, scope);
      if (!factClaimMatches(claim.text, f, brandTerms))
        problems.push("FACT_VALUE_MISMATCH");
      if (
        !(e.facts ?? []).some(
          (item: any) => item.id === fact.id && item.version === fact.version,
        )
      )
        problems.push("FACT_OUTSIDE_EVIDENCE");
    } else if (claim.chunkId) {
      const chunk = await tx.knowledgeChunk.findFirst({
        where: { id: claim.chunkId, projectId: scope.projectId },
      });
      if (
        !chunk ||
        !chunk.text.includes(claim.text) ||
        !JSON.stringify(e).includes(claim.chunkId)
      )
        problems.push("QUOTE_NOT_SUPPORTED");
    } else problems.push("UNSUPPORTED_CLAIM");
  }
  // Arbitrary free text needs an explicit owner review; models cannot certify their own extra claims.
  const normalized = (s: string) => s.replace(/[\s\p{P}]/gu, "").toLowerCase();
  let remainder = v.body;
  for (const claim of [...(v.claims ?? [])].sort(
    (a: any, b: any) => b.text.length - a.text.length,
  )) {
    const position = remainder.indexOf(claim.text);
    if (position >= 0)
      remainder =
        remainder.slice(0, position) +
        remainder.slice(position + claim.text.length);
  }
  const covered = normalized(remainder) === "";
  // Generated drafts of one approved batch must differ from each other.
  if (v.jobId && v.missionId) {
    const mission = data(await entity(tx, scope, "missions", v.missionId));
    if (mission.batch)
      for (const other of await list(tx, scope, "content"))
        if (
          other.id !== content.id &&
          data(other).missionId === v.missionId &&
          data(other).jobId &&
          other.createdAt < content.createdAt &&
          draftSimilarity(v.body, String(data(other).body ?? "")) >=
            DUPLICATE_DRAFT_SIMILARITY
        ) {
          problems.push("DUPLICATE_MISSION_DRAFT");
          break;
        }
  }
  if (!covered && !(await contentReviewed()))
    problems.push("HUMAN_CONTENT_REVIEW_REQUIRED");
  if (
    v.type === "social" &&
    channelLimitExceeded(
      v.body,
      v.targetUrl,
      await resolveChannelRules(tx, scope, v.channel, v.type, !!v.assetId),
    )
  )
    problems.push("CHANNEL_LIMIT_EXCEEDED");
  problems.push(
    ...(await profileGuardrailProblems(
      tx,
      scope,
      v,
      at,
      bookingReview,
    )),
  );
  return { valid: problems.length === 0, problems: [...new Set(problems)] };
}
/** The same facts may be repeated on a channel after this many days. */
export const CLAIM_REPEAT_WINDOW_DAYS = 7;

/** A post's planned time, or its creation time when it has no slot. */
/** Drafts and posts count as equal when they differ only in case, spacing or punctuation. */
const duplicateKey = (v: string) =>
  v.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function postTime(content: Record<string, any>, createdAt: Date) {
  const planned = Date.parse(content.scheduledAt ?? "");
  return Number.isFinite(planned) ? planned : createdAt.valueOf();
}

export function withinClaimRepeatWindow(a: number, b: number) {
  return Math.abs(a - b) < CLAIM_REPEAT_WINDOW_DAYS * 86_400_000;
}

/**
 * The veto window of a publication an assignment run scheduled (spec §9,
 * R52): its deadline, a recorded stop and the run it belongs to. At intent
 * (`handoff: false`) the window has not started yet; at handoff it must have
 * passed.
 */
export type VetoWindow = {
  deadline: string;
  vetoedAt: string | null;
  assignmentRunId: string;
  handoff: boolean;
};

/**
 * Whether a veto window stands in for the package approval (assisted mode)
 * and the draft-only mission's test or live publishing right (R52, R53): the content's
 * agent review is accepted (spec §6), it belongs to the window's run, nothing
 * was stopped and, at handoff, the deadline has passed. At intent the
 * deadline is only checked to be valid; claimPublication enforces it (R4).
 */
async function releasedByVeto(
  tx: DbTx,
  scope: Scope,
  content: Record<string, any>,
  veto: VetoWindow | undefined,
) {
  if (!veto || veto.vetoedAt) return false;
  const deadline = Date.parse(veto.deadline);
  if (!Number.isFinite(deadline)) return false;
  if (veto.handoff && deadline > Date.now()) return false;
  if (
    typeof content.assignmentRunId !== "string" ||
    content.assignmentRunId !== veto.assignmentRunId
  )
    return false;
  return agentReviewAccepted(tx, scope, content);
}

/**
 * A mission's own publishing right for one content. An assignment mission's
 * right covers only the post the owner released (`publishAuthorizedBy`,
 * owner-release.ts, R70), never another text on the same mission.
 */
function missionMayPublish(
  mission: Record<string, any>,
  action: "publish_test" | "publish_live",
  contentId: string,
  contentVersion: number,
) {
  return (
    (mission.allowedActions ?? []).includes(action) &&
    (!mission.recoveryContentId ||
      (mission.recoveryContentId === contentId &&
        mission.recoveryContentVersion === contentVersion)) &&
    (!mission.assignmentRunId ||
      mission.publishAuthorizedBy?.contentId === contentId)
  );
}

/**
 * A live booking already passed publishing preflight. Corpus drift alone
 * may be disregarded for the exact scheduled package with a recorded owner
 * decision.
 */
async function ownerApprovedBooking(
  tx: DbTx,
  scope: Scope,
  publicationId: string,
  pkg: Awaited<ReturnType<typeof packageFor>>,
  at: Date,
): Promise<boolean> {
  const publication = await tx.entity.findFirst({
    where: {
      id: publicationId,
      kind: "publications",
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    },
  });
  if (!publication) return false;
  const booking = data(publication);
  const slot = Date.parse(booking.scheduledAt);
  if (
    booking.test !== false ||
    !["intent_created", "sending"].includes(booking.status) ||
    booking.vetoedAt ||
    booking.contentId !== pkg.content.id ||
    booking.packageHash !== pkg.packageHash ||
    slot !== Date.parse(pkg.packageData.scheduledAt ?? "") ||
    publication.createdAt.valueOf() >= slot
  )
    return false;

  const isOwner = async (userId: unknown) =>
    typeof userId === "string" &&
    (await actorScope(scope.workspaceId, scope.projectId, userId))?.role ===
      "owner";

  if (
    Date.parse(booking.ownerReleasedAt) <= slot &&
    (await isOwner(booking.ownerReleasedBy))
  )
    return true;

  for (const row of await list(tx, scope, "approvals")) {
    const approval = data(row);
    if (
      approval.contentId === booking.contentId &&
      approval.packageHash === booking.packageHash &&
      row.createdAt.valueOf() <= publication.createdAt.valueOf() &&
      Date.parse(approval.expiresAt) > at.valueOf() &&
      (approval.status === "approved" ||
        (booking.status === "sending" &&
          approval.status === "consumed" &&
          approval.publicationId === publicationId)) &&
      (await isOwner(approval.userId))
    )
      return true;
  }
  return false;
}

const EVIDENCE_REVISION_BLOCKERS = new Set([
  "EVIDENCE_INVALID",
  "FACT_NOT_VERIFIED",
  "FACT_VALUE_MISMATCH",
  "FACT_OUTSIDE_EVIDENCE",
  "QUOTE_NOT_SUPPORTED",
]);

/** Resolve the exact package approved at booking time. All other package inputs stay live. */
async function checkedBookingRevision(
  tx: DbTx,
  scope: Scope,
  pkg: Awaited<ReturnType<typeof packageFor>>,
  publicationId: string,
  at: Date,
) {
  const booking = await tx.entity.findFirst({
    where: {
      id: publicationId,
      kind: "publications",
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
    },
  });
  const b = data(booking);
  const marker = b.reviewAdvised as BookingReview | undefined;
  if (
    !marker ||
    b.contentId !== pkg.content.id ||
    b.contentVersion !== pkg.content.version ||
    b.evidenceId !== pkg.evidence.id
  )
    return null;

  const packageData = { ...pkg.packageData };
  if (marker.profileVersion !== undefined) {
    if (!(await compatibleBookingProfile(tx, scope, marker.profileVersion)))
      return null;
    if ("profileVersion" in packageData)
      packageData.profileVersion = marker.profileVersion;
  }
  if (marker.evidenceVersion !== undefined) {
    const prior = await tx.entityVersion.findFirst({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        entityId: pkg.evidence.id,
        version: marker.evidenceVersion,
      },
    });
    if (!prior) return null;
    const {
      status: currentStatus,
      gaps: currentGaps,
      ...current
    } = data(pkg.evidence);
    const {
      status: originalStatus,
      gaps: originalGaps,
      ...original
    } = data(prior);
    const addedGaps = (currentGaps ?? []).filter(
      (gap: string) => !(originalGaps ?? []).includes(gap),
    );
    if (
      originalStatus !== "ready" ||
      currentStatus !== "invalidated" ||
      hash(current) !== hash(original) ||
      !addedGaps.length ||
      addedGaps.some(
        (gap: string) =>
          !(EDITORIAL_EVIDENCE_CHANGES as readonly string[]).includes(gap),
      ) ||
      !(
        await validateEvidence(tx, scope, pkg.evidence.id, at, {
          approvedEditorialRevision: true,
        })
      ).valid
    )
      return null;
    packageData.evidenceVersion = marker.evidenceVersion;
    packageData.evidenceHash = hash(prior.data);
  }
  const candidate = { ...pkg, packageData, packageHash: hash(packageData) };
  return (await ownerApprovedBooking(tx, scope, publicationId, candidate, at))
    ? { pkg: candidate, marker }
    : null;
}

export async function preflight(
  tx: DbTx,
  scope: Scope,
  contentId: string,
  options: {
    test: boolean;
    at?: Date;
    ignoreApproval?: boolean;
    // Set only by the watch and the dispatch path of a stored publication.
    publicationId?: string;
    // Only the owner release transaction can set this when creating a booking.
    ownerRelease?: true;
    // Only for a publication scheduled by an assignment run (R52).
    veto?: VetoWindow;
  } = {
    test: true,
  },
) {
  const at = options.at ?? new Date();
  const current = await packageFor(tx, scope, contentId);
  const approvedRevision =
    !options.test && options.publicationId
      ? await checkedBookingRevision(
          tx,
          scope,
          current,
          options.publicationId,
          at,
        )
      : null;
  const pkg = approvedRevision?.pkg ?? current;
  const c = data(pkg.content);
  // On Social (S9) Social's checks replace the Postiz write checks.
  const onSocial = "publishingBackend" in pkg.packageData;
  const blockers: string[] = [];
  // Rejected or archived content never goes out (owner decision or review).
  if (closedDraftStatus(c)) blockers.push(CONTENT_CLOSED);
  const humanBlocker = await assignmentHumanApprovalBlocker(
    tx,
    scope,
    contentId,
    at,
    options.publicationId,
    pkg,
  );
  if (humanBlocker) blockers.push(humanBlocker);
  let released: boolean | undefined;
  const vetoReleased = async () =>
    (released ??= await releasedByVeto(tx, scope, c, options.veto));
  const project = await tx.project.findUniqueOrThrow({
    where: { id: scope.projectId },
  });
  if (project.paused) blockers.push("PROJECT_PAUSED");
  // An assignment that delivers Postiz drafts never publishes (R73): its
  // owner publishes in Postiz. Read from the delivery stamped on the draft
  // when it was written and the assignment's confirmed delivery, never its
  // live row, so an unconfirmed change neither lifts nor adds the block (I1).
  if (c.delivery === "postiz_draft")
    blockers.push(ASSIGNMENT_DELIVERS_POSTIZ_DRAFTS);
  else if (
    typeof c.assignmentId === "string" &&
    /^[0-9a-f-]{36}$/i.test(c.assignmentId)
  ) {
    const assignment = await tx.entity.findFirst({
      where: {
        id: c.assignmentId,
        kind: "assignments",
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
      },
    });
    if (assignment && confirmedDelivery(data(assignment)) === "postiz_draft")
      blockers.push(ASSIGNMENT_DELIVERS_POSTIZ_DRAFTS);
  }
  if (!c.synthetic && (!c.missionId || !c.campaignType || !c.profileVersion))
    blockers.push("CAMPAIGN_MISSION_REQUIRED");
  if (c.missionId) {
    const mission = await entity(tx, scope, "missions", c.missionId),
      m = data(mission);
    if (at < new Date(m.startAt) || at >= new Date(m.endAt))
      blockers.push("MISSION_EXPIRED");
    if (!m.channels.includes(c.channel) || m.contentType !== c.type)
      blockers.push("MISSION_SCOPE_NOT_ALLOWED");
    if (
      options.test &&
      m.allowedActions &&
      !missionMayPublish(m, "publish_test", contentId, pkg.content.version) &&
      !(await vetoReleased())
    )
      blockers.push("MISSION_TEST_WRITE_NOT_AUTHORIZED");
  }
  if (c.type === "social")
    for (const previous of await list(tx, scope, "content")) {
      const d = data(previous);
      if (
        previous.id === contentId ||
        d.channel !== c.channel ||
        previous.createdAt >= pkg.content.createdAt ||
        !["reviewed", "draft"].includes(d.status)
      )
        continue;
      const exact = duplicateKey(d.body ?? "") === duplicateKey(c.body ?? "");
      const ownClaims = (c.claims ?? [])
          .filter((v: any) => v.kind !== "style")
          .map((v: any) => v.factId ?? v.chunkId),
        priorClaims = new Set(
          (d.claims ?? []).map((v: any) => v.factId ?? v.chunkId),
        );
      const overlap =
        ownClaims.length > 0 &&
        ownClaims.every((id: string) => priorClaims.has(id)) &&
        // Reusing verified facts is allowed. A duplicate also needs substantially
        // the same wording; fact identity alone does not establish an angle.
        draftSimilarity(String(c.body ?? ""), String(d.body ?? "")) >=
          DUPLICATE_DRAFT_SIMILARITY &&
        withinClaimRepeatWindow(
          postTime(c, pkg.content.createdAt),
          postTime(d, previous.createdAt),
        );
      if (
        (exact || overlap) &&
        (await validateEvidence(tx, scope, d.evidenceId, at)).valid
      ) {
        blockers.push(exact ? "DUPLICATE_CONTENT" : "CLAIM_OVERLAP_DUPLICATE");
        break;
      }
    }
  if (c.type === "social" && !blockers.includes("DUPLICATE_CONTENT")) {
    // Posts Postiz already published on the channel, also those Orbit did not make.
    const ownTexts = new Set(
      [c.body, finalPostText(c.body ?? "", c.targetUrl)].map(duplicateKey),
    );
    const same = (
      await channelPostsNear(
        tx,
        scope,
        c.channel,
        postTime(c, pkg.content.createdAt),
        CLAIM_REPEAT_WINDOW_DAYS,
      )
    ).filter((post) => post.text && ownTexts.has(duplicateKey(post.text)));
    // Only a post with the same text needs the content's own publications (its own remote copy).
    const own = same.length
      ? new Set(
          (
            await tx.entity.findMany({
              where: {
                workspaceId: scope.workspaceId,
                projectId: scope.projectId,
                kind: "publications",
                data: { path: ["contentId"], equals: contentId },
              },
              select: { data: true },
            })
          ).map((row) => data(row).remoteId),
        )
      : new Set();
    if (same.some((post) => !own.has(post.remoteId)))
      blockers.push("DUPLICATE_CONTENT");
  }
  // On Social also what Social published on the channel's account (S9),
  // except this content's own handed-over posts.
  if (c.type === "social" && onSocial && !blockers.includes("DUPLICATE_CONTENT")) {
    const account = await accountForChannel(tx, scope, c.channel);
    const ownTexts = new Set(
      [c.body, finalPostText(c.body ?? "", c.targetUrl)].map(duplicateKey),
    );
    const ownPosts = account
      ? (
          await tx.entity.findMany({
            where: {
              projectId: scope.projectId,
              kind: "publications",
              AND: [
                { data: { path: ["contentId"], equals: contentId } },
                { data: { path: ["publishingBackend"], equals: "social" } },
              ],
            },
          })
        )
          .map((row) => data(row).remoteId)
          .filter((id): id is string => typeof id === "string")
      : [];
    if (
      account &&
      (
        await recentPublishedTexts(
          tx,
          scope,
          [account.accountId],
          CLAIM_REPEAT_WINDOW_DAYS,
          { excludePostIds: ownPosts },
        )
      ).some((text) => ownTexts.has(duplicateKey(text)))
    )
      blockers.push("DUPLICATE_CONTENT");
  }

  if ((await calendarConflicts(tx, scope, c.channel, at)).length)
    blockers.push("MANUAL_CALENDAR_BLOCK");
  if (!pkg.policy) blockers.push("POLICY_REQUIRED");
  const p = pkg.policy
    ? policySchema.parse(
        Object.fromEntries(
          Object.entries(data(pkg.policy)).filter(
            ([k]) => !["active", "activatedAt", "activatedBy"].includes(k),
          ),
        ),
      )
    : null;
  if (p) {
    if (at < new Date(p.startAt) || at >= new Date(p.endAt))
      blockers.push("POLICY_EXPIRED");
    if (!p.channels.includes(c.channel) || !p.contentTypes.includes(c.type))
      blockers.push("SCOPE_NOT_ALLOWED");
    if (c.targetUrl && !p.allowedOrigins.includes(new URL(c.targetUrl).origin))
      blockers.push("LINK_NOT_ALLOWED");
    if (c.risk !== "routine" || ["ad"].includes(c.type))
      blockers.push("SENSITIVE_REQUIRES_SEPARATE_APPROVAL");
    if (!options.test && p.mode === "observe")
      blockers.push("OBSERVE_FORBIDS_EXTERNAL_WRITE");
    if (!options.test && c.synthetic)
      blockers.push("SYNTHETIC_CONTENT_NO_LIVE_WRITE");
    const hour = Number(
      new Intl.DateTimeFormat("en", {
        hour: "numeric",
        hourCycle: "h23",
        timeZone: project.timezone,
      }).format(at),
    );
    if (
      p.quietStart !== undefined &&
      p.quietEnd !== undefined &&
      (p.quietStart <= p.quietEnd
        ? hour >= p.quietStart && hour < p.quietEnd
        : hour >= p.quietStart || hour < p.quietEnd)
    )
      blockers.push("QUIET_HOURS");
    if (
      !options.ignoreApproval &&
      (await packageApprovalRequired(tx, scope, p.mode))
    ) {
      const approval = (await list(tx, scope, "approvals")).find(
        (x) =>
          data(x).packageHash === pkg.packageHash &&
          data(x).status === "approved" &&
          new Date(data(x).expiresAt) > at,
      );
      if (!approval && !(await vetoReleased()))
        blockers.push("APPROVAL_REQUIRED");
    }
  }
  const claims = await checkClaims(
    tx,
    scope,
    contentId,
    at,
    approvedRevision?.marker,
  );
  const claimBlockers =
    approvedRevision?.marker.evidenceVersion === undefined
      ? claims.problems
      : claims.problems.filter((code) => !EVIDENCE_REVISION_BLOCKERS.has(code));
  blockers.push(...claimBlockers);
  if (c.assetId) {
    const asset = await entity(tx, scope, "assets", c.assetId);
    if (
      !data(asset).usageApproved ||
      data(asset).assetStatus !== "approved" ||
      data(asset).mime !== "image/png" ||
      (!data(asset).base64 && !data(asset).driveFileId) ||
      // A creative rendition counts only while its components stay approved
      // and unchanged (R36); banners (bound to a run) keep their own rule.
      (typeof data(asset).boundTo?.creativeId === "string" &&
        !(await renditionComponentsHold(tx, scope, data(asset)))) ||
      // A labelled derivative (ADR 0028) counts only while its source stays
      // approved with the bytes it was labelled from.
      (data(asset).labeledFrom !== undefined &&
        !(await labeledSourceHolds(tx, scope, data(asset))))
    )
      blockers.push("ASSET_NOT_APPROVED_OR_UNSUPPORTED");
    else if (aiImageLabelsEnabled() && typeof data(asset).base64 === "string") {
      // The AI label gate on the exact stored bytes (ADR 0028 §4). Preflight
      // only informs (it also runs for UI previews), so it writes no audit
      // record; the outbound export/publish gates audit their blocks.
      let bytes: Buffer | null = null;
      try {
        bytes = assetBytes(data(asset)).bytes;
      } catch {
        blockers.push("ASSET_NOT_APPROVED_OR_UNSUPPORTED");
      }
      const refused = bytes
        ? await aiLabelBlocker(tx, scope, data(asset), bytes, "marketing.preflight", {
            audit: false,
          })
        : null;
      if (refused) blockers.push(refused);
    }
  } else if (
    c.type === "social" &&
    // Only with the Creative Studio on (R64); off, the check is as before.
    creativeStudioEnabled() &&
    (await resolveChannelRules(tx, scope, c.channel, c.type, false))
      .mediaRequired
  )
    // Instagram rejects a post without an image.
    blockers.push(MEDIA_REQUIRED);
  if (c.status !== "reviewed") blockers.push("REVIEW_REQUIRED");
  if (!options.test) {
    if (c.type !== "social")
      blockers.push("LIVE_CONTENT_PROVIDER_CAPABILITY_NOT_CONFIGURED");
    else if (
      !onSocial &&
      !(await resolveChannelRules(tx, scope, c.channel, c.type, !!c.assetId))
        .liveCapabilityKnown
    )
      blockers.push("CHANNEL_CAPABILITY_UNVERIFIED");
    if (process.env.ENABLE_EXTERNAL_WRITES !== "true")
      blockers.push("EXTERNAL_WRITES_DISABLED");
    const liveEvaluation = await validateActiveIndexEvaluation(tx, scope, at);
    if (!liveEvaluation.valid) {
      // A project owner can release a specific assignment draft to Social
      // when only the corpus changed and the post's own claims still hold.
      const ownerReleasesDraft =
        options.ownerRelease === true &&
        onSocial &&
        scope.role === "owner" &&
        !options.ignoreApproval &&
        !options.veto &&
        typeof c.assignmentRunId === "string" &&
        typeof c.body === "string" &&
        c.humanReviewedBodyHash === hash(c.body) &&
        Date.parse(pkg.packageData.scheduledAt ?? "") === at.valueOf();
      const canProceed =
        c.type === "social" &&
        claimBlockers.length === 0 &&
        liveEvaluation.reasons.length === 1 &&
        liveEvaluation.reasons[0] === "INDEX_EVALUATION_CORPUS_CHANGED" &&
        (options.publicationId
          ? await ownerApprovedBooking(tx, scope, options.publicationId, pkg, at)
          : ownerReleasesDraft);
      if (!canProceed) blockers.push("LIVE_RAG_EVAL_REQUIRED");
    }
    const connector = (await list(tx, scope, "connectors")).find(
      (x) =>
        data(x).provider === "postiz" && data(x).status === "write_verified",
    );
    if (c.missionId) {
      const mission = await entity(tx, scope, "missions", c.missionId);
      if (
        !missionMayPublish(
          data(mission),
          "publish_live",
          contentId,
          pkg.content.version,
        ) &&
        !(await vetoReleased())
      )
        blockers.push("MISSION_LIVE_WRITE_NOT_AUTHORIZED");
    }
    if (onSocial)
      blockers.push(
        ...(await publishingBlockers(tx, scope, c.channel, {
          text: finalPostText(c.body, c.targetUrl),
        })),
      );
    else if (!connector) blockers.push("PUBLISHER_WRITE_VERIFICATION_REQUIRED");
    else if (
      !isAssignedPostizChannel(data(connector), c.channel) ||
      !(data(connector).writeVerifiedIntegrationIds ?? []).includes(
        c.channel,
      ) ||
      data(connector).writeVerifiedInstanceId !==
        process.env.PUBLISHER_INSTANCE_ID
    )
      blockers.push("CHANNEL_WRITE_VERIFICATION_REQUIRED");
  }
  if (!options.test && c.assetId && !onSocial) {
    const connector = (await list(tx, scope, "connectors")).find(
      (x) =>
        data(x).provider === "postiz" && data(x).status === "write_verified",
    );
    if (
      !(data(connector).writeVerifiedMediaIntegrationIds ?? []).includes(
        c.channel,
      )
    )
      blockers.push("CHANNEL_MEDIA_VERIFICATION_REQUIRED");
  }
  return {
    ...pkg,
    policyInput: p,
    allowed: blockers.length === 0,
    blockers: [...new Set(blockers)],
  };
}
/** An owner's approval of one exact package; it lasts 24 hours unless a scheduled post needs it until its slot. */
export async function approve(
  tx: DbTx,
  scope: Scope,
  input: { contentId: string; version: number; packageHash: string },
  expiresAt = new Date(Date.now() + 86400000),
) {
  authorize(scope, PROJECT_OWN, "OWNER_REQUIRED");
  const p = await packageFor(tx, scope, input.contentId);
  refuseClosedContent(data(p.content));
  if (
    p.content.version !== input.version ||
    p.packageHash !== input.packageHash
  )
    throw new DomainError("STALE_APPROVAL", 409);
  const existing = (await list(tx, scope, "approvals")).find(
    (x) =>
      data(x).packageHash === p.packageHash &&
      data(x).status === "approved" &&
      new Date(data(x).expiresAt) > new Date(),
  );
  if (existing) return existing;
  await audit(tx, scope, "approve", p.content.id, {
    packageHash: p.packageHash,
  });
  return create(tx, scope, "approvals", {
    contentId: p.content.id,
    packageHash: p.packageHash,
    status: "approved",
    userId: scope.userId,
    expiresAt: expiresAt.toISOString(),
  });
}
