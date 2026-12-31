import { validateActiveIndexEvaluation } from "../../../../../../packages/knowledge/src/index.ts";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { data, list } from "../../../shared.ts";
import {
  assignedPostizChannels,
  isAssignedPostizChannel,
} from "../publishing/postiz-assignment.ts";
import {
  effectiveAiStatus,
  publicOpenAiConfiguration,
  textModelReady,
} from "../../../platform/ai/openai-configuration.ts";
import { currentMarketingProfile } from "../brand/marketing-profile.ts";
import { actionReadiness } from "./action-readiness.ts";
import { loadConfig } from "../../../../../../packages/config/src/index.ts";
import {
  imageGenerationConfigurationSchema,
  imagePriceConfigured,
} from "../../../../../../packages/ai/src/index.ts";
import {
  driveReconnectRequired,
  publishingUsesDriveAssets,
} from "../brand/drive-readiness.ts";
import { connectionVerified } from "../../../platform/connections/connections.ts";
import { requireSpendMandate } from "../../../platform/ai/spend-mandate.ts";
import { publishingBackend } from "../publishing/backend.ts";
import { postizBacklog } from "../publishing/social-migration.ts";
import {
  channelPublishingReadiness,
  socialPublishingAvailable,
} from "../../social/contract.ts";

/**
 * Social's checks of the policy channels on a project on Social, as codes:
 * `draft` what stops a Social draft (the module, an account behind each
 * channel), `publish` what preflight raises for any post on them. An
 * account whose posting was not verified counts in test mode as well, as
 * the Postiz write verification always does.
 */
async function socialPublishing(tx: DbTx, scope: Scope, channels: string[]) {
  const active = await socialPublishingAvailable(tx, scope);
  const checked =
    active && channels.length
      ? await channelPublishingReadiness(tx, scope, channels)
      : [];
  const base = [
    ...(!active ? ["SOCIAL_DISABLED"] : []),
    ...(!channels.length ? ["POLICY_CHANNELS_REQUIRED"] : []),
  ];
  return {
    draft: [
      ...new Set([
        ...base,
        ...checked.flatMap((c) =>
          c.blockers.filter((code) => code === "SOCIAL_CHANNEL_NOT_MAPPED"),
        ),
      ]),
    ],
    publish: [
      ...new Set([
        ...base,
        ...checked.flatMap((c) => [
          ...c.blockers,
          ...c.warnings.filter(
            (code) => code === "SOCIAL_ACCOUNT_NOT_WRITE_VERIFIED",
          ),
        ]),
      ]),
    ],
  };
}

/**
 * The effective AI status; when a stored key cannot be opened (after a key
 * rotation, say), the project's own presence flags as before, so readiness
 * still answers and reports the models missing instead of failing.
 */
async function aiStatus(tx: DbTx, scope: Scope) {
  try {
    return await effectiveAiStatus(tx, scope);
  } catch {
    const own = publicOpenAiConfiguration(
      await tx.entity.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          kind: "openai_configuration",
        },
      }),
    );
    return {
      textKeyConfigured: own.textKeyConfigured,
      imageKeyConfigured: own.imageKeyConfigured,
      anthropicKeyConfigured: own.providers.anthropic.keyConfigured,
      verifiedModels: own.verifiedModels,
      effectiveRoutes: own.effectiveRoutes,
      imageGeneration: imageGenerationConfigurationSchema.parse(
        own.imageGeneration ?? {},
      ),
    };
  }
}
export async function readiness(tx: DbTx, scope: Scope) {
  const project = await tx.project.findUniqueOrThrow({
      where: { id: scope.projectId },
    }),
    sources = await list(tx, scope, "sources"),
    facts = await list(tx, scope, "facts"),
    connectors = await list(tx, scope, "connectors"),
    policies = await list(tx, scope, "policies");
  const active = policies.find((p) => data(p).active),
    p = data(active),
    now = Date.now();
  const knowledge =
    sources.some(
      (s) =>
        data(s).status === "active" &&
        data(s).publicUse &&
        data(s).lastSuccessfulSyncAt &&
        now - Date.parse(data(s).lastSuccessfulSyncAt) <=
          data(s).maxAgeHours * 3600000,
    ) &&
    facts.some(
      (f) =>
        data(f).status === "verified" &&
        data(f).publicUse &&
        Date.parse(data(f).validFrom) <= now &&
        (!data(f).validUntil || Date.parse(data(f).validUntil) > now),
    );
  const policy = Boolean(
      active && Date.parse(p.startAt) <= now && Date.parse(p.endAt) > now,
    ),
    // The paid budget is the spend mandate (ADR 0015): the platform's
    // spending authority, else this policy's budget fields.
    mandate = await requireSpendMandate(tx, scope).catch(() => null),
    limits = mandate?.limits,
    budget = Boolean(
      limits &&
      Date.parse(limits.startAt) <= now &&
      Date.parse(limits.endAt) > now &&
      limits.approvedPaidTests &&
      limits.dailyBudgetMicros > 0 &&
      limits.monthlyBudgetMicros > 0 &&
      limits.perRunBudgetMicros > 0,
    );
  // What calls would use now, central profiles and granted keys included
  // (ADR 0014); presence flags only.
  // A text model counts only with a key of the provider its routes use: an
  // image-only key or a Claude key behind OpenAI routes is not enough.
  const openAi = await aiStatus(tx, scope),
    model = textModelReady(openAi),
    evaluation = await validateActiveIndexEvaluation(tx, scope),
    evals = evaluation.valid;
  const publisher = connectors.find(
      (c) =>
        data(c).provider === "postiz" && data(c).status === "write_verified",
    ),
    matomo = connectors.find(
      (c) =>
        data(c).provider === "matomo" && data(c).status === "read_verified",
    );
  const driveConnection = (await list(tx, scope, "drive_connection"))[0],
    driveStorage = (await list(tx, scope, "drive_storage"))[0];
  // Recorded refresh state only; readiness never calls Google. Asset usage is
  // checked only when the connection is known to be broken.
  const driveReconnect = driveReconnectRequired(driveConnection),
    drivePublishing =
      driveReconnect && (await publishingUsesDriveAssets(tx, scope));
  // Readiness mirrors what preflight checks on the project's backend
  // (policy.ts): `postiz` exactly as before. `social`: Social's checks of
  // the policy channels replace the Postiz connector and channel checks.
  // `postiz_draining`: preflight and dispatch still run on Postiz for what
  // was approved before (packageFor binds the connector, publisher.ts
  // routes there) and new work goes nowhere (refuseWhileDraining) until the
  // owner switches to Social, so the Postiz checks stay and the drain is a
  // blocker of its own, with the backlog Postiz still holds.
  const backend = await publishingBackend(tx, scope),
    backlog = await postizBacklog(tx, scope),
    postizChecks = backend !== "social",
    social =
      backend === "social"
        ? await socialPublishing(tx, scope, p.channels ?? [])
        : null;
  const blockers = [
    ...(!knowledge ? ["CURRENT_PUBLIC_KNOWLEDGE_REQUIRED"] : []),
    ...(!policy ? ["OWNER_POLICY_REQUIRED"] : []),
    ...(!budget ? ["APPROVED_PAID_BUDGET_REQUIRED"] : []),
    ...(!model ? ["VERIFIED_OPENAI_MODELS_REQUIRED"] : []),
    ...(!evals ? ["LIVE_RAG_EVAL_REQUIRED"] : []),
    ...(postizChecks && !publisher
      ? ["PUBLISHER_WRITE_VERIFICATION_REQUIRED"]
      : []),
    ...(social?.publish ?? []),
    ...(process.env.ENABLE_EXTERNAL_WRITES !== "true"
      ? ["EXTERNAL_WRITES_DISABLED"]
      : []),
    ...(postizChecks &&
    publisher &&
    (!p.channels?.length ||
      !p.channels.every(
        (id: string) =>
          isAssignedPostizChannel(data(publisher), id) &&
          (data(publisher).writeVerifiedIntegrationIds ?? []).includes(id),
      ) ||
      data(publisher).writeVerifiedInstanceId !==
        process.env.PUBLISHER_INSTANCE_ID)
      ? ["CHANNEL_WRITE_VERIFICATION_REQUIRED"]
      : []),
    ...(backend === "postiz_draining" ? ["PUBLISHING_BACKEND_DRAINING"] : []),
    ...(drivePublishing ? ["GOOGLE_DRIVE_RECONNECT_REQUIRED"] : []),
    ...(project.paused ? ["PROJECT_PAUSED"] : []),
  ];
  const image = openAi.imageGeneration;
  const config = loadConfig();
  const postizConnector = connectors.find((c) => data(c).provider === "postiz");
  const postiz =
    postizConnector && connectionVerified(data(postizConnector).status);
  // A bound connection's channels are the ones its organization assigned.
  const assignedChannels = postizConnector
    ? assignedPostizChannels(data(postizConnector))
    : [];
  const actions = actionReadiness({
    paused: project.paused,
    executionMode: process.env.EXECUTION_MODE,
    externalWritesEnabled: process.env.ENABLE_EXTERNAL_WRITES === "true",
    currentPublicKnowledge: knowledge,
    liveKnowledgeEvaluation: evals,
    activePolicy: policy,
    paidMandate: budget,
    policyHasChannelsAndTypes: Boolean(
      policy && p.channels?.length && p.contentTypes?.length,
    ),
    marketingProfile: Boolean(await currentMarketingProfile(tx, scope)),
    textModelVerified: textModelReady(openAi),
    imageKeyConfigured: openAi.imageKeyConfigured,
    imagePricingCurrent: imagePriceConfigured(image),
    imageModelVerified: Boolean(
      image.model && openAi.verifiedModels.includes(image.model),
    ),
    driveConfigured: Boolean(
      config.GOOGLE_DRIVE_CLIENT_ID && config.GOOGLE_DRIVE_CLIENT_SECRET,
    ),
    driveConnected: Boolean(
      driveConnection && data(driveConnection).encryptedRefreshToken,
    ),
    driveRootConfigured: Boolean(
      driveStorage &&
      data(driveStorage).rootFolderId &&
      data(driveStorage).enabled === true,
    ),
    driveReconnectRequired: driveReconnect,
    publishingUsesDriveAssets: drivePublishing,
    postizConnected: Boolean(postiz),
    postizChannelsAssigned: assignedChannels.length > 0,
    postizDraftsEnabled: process.env.ENABLE_POSTIZ_DRAFTS === "true",
    postizWriteVerified: Boolean(publisher),
    postizChannelWriteVerified: Boolean(
      publisher &&
      p.channels?.length &&
      p.channels.every(
        (id: string) =>
          isAssignedPostizChannel(data(publisher), id) &&
          (data(publisher).writeVerifiedIntegrationIds ?? []).includes(id),
      ) &&
      data(publisher).writeVerifiedInstanceId ===
        process.env.PUBLISHER_INSTANCE_ID,
    ),
    matomoReadVerified: Boolean(matomo),
    publishingBackend: backend,
    socialDraftBlockers: social?.draft ?? [],
    socialPublishBlockers: social?.publish ?? [],
  });
  return {
    actions,
    state:
      blockers.length === 0
        ? "live_ready"
        : knowledge && policy
          ? "test_ready"
          : sources.length
            ? "draft_ready"
            : "not_configured",
    blockers,
    capabilities: {
      knowledge: {
        state: knowledge
          ? "test_ready"
          : sources.length
            ? "draft_ready"
            : "not_configured",
      },
      generation: {
        state:
          model && budget && evals
            ? "live_ready"
            : knowledge
              ? "test_ready"
              : "not_configured",
      },
      social: {
        state:
          blockers.length === 0
            ? "live_ready"
            : policy && knowledge
              ? "test_ready"
              : "draft_ready",
      },
      blog: {
        state: knowledge ? "draft_ready" : "not_configured",
        liveBlocker: "BLOG_TARGET_NOT_CONFIGURED",
      },
      newsletter: {
        state: "draft_ready",
        liveBlocker: "MAIL_PROVIDER_NOT_CONFIGURED",
      },
      ads: {
        state: "draft_ready",
        liveBlocker: "ADS_WRITE_MANDATE_NOT_CONFIGURED",
      },
      analytics: { state: matomo ? "live_ready" : "draft_ready" },
      slack: {
        state: connectors.some(
          (c) =>
            data(c).provider === "slack" && data(c).status === "write_verified",
        )
          ? "live_ready"
          : "not_configured",
      },
    },
    // Where approved posts go, and how many records Postiz still holds
    // unsettled (what a drain is finishing).
    publishing: { backend, postizBacklog: backlog },
  };
}
