import { marketingWebsiteAnalyticsRoutes } from "./analytics/website-routes.ts";
import { matomoDataCoverage, matomoSyncStatus } from "./analytics/matomo-sync.ts";
import { matomoCoverageInput, matomoSyncDays } from "./analytics/matomo-sync-data.ts";
import { readMatomoTrend } from "./analytics/matomo.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { marketingReportRoutes } from "./analytics/report-routes.ts";
import { prepareContentNovelty, commitTopic } from "./agents/novelty.ts";
import { marketingPlanRoutes } from "./plans/routes.ts";
import { creativeRoutes } from "./creative/routes.ts";
import { z } from "zod";
import { jsonSafe, scoped } from "../../../../../packages/db/src/index.ts";
import * as schemas from "../../../../../packages/schemas/src/index.ts";
import { ConnectorError } from "../../../../../packages/connectors/src/index.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import {
  PROJECT_OWN,
  PROJECT_WRITE,
} from "../../platform/tenancy/permissions.ts";
import {
  audit,
  create,
  data,
  DomainError,
  entity,
  publicEntity,
  update,
} from "../../shared.ts";
import {
  assetBytes,
  brandAssetUploadInput,
  normalizeBrandAsset,
} from "../assets.ts";
import { driveContent } from "../../platform/connections/google-drive.ts";
import {
  brandAssets,
  importDriveFile,
  saveGeneratedAsset,
  uploadUserRaster,
} from "./brand/drive-assets.ts";
import { exportContentBundle } from "./pipeline/content-export.ts";
import { invalidateContent } from "./pipeline/content-invalidation.ts";
import {
  decideDraft,
  draftDecisionInput,
} from "./pipeline/content-decisions.ts";
import { withGenerationProvenance } from "./pipeline/content-provenance.ts";
import {
  assertContentCampaignContext,
  currentMarketingProfile,
  saveMarketingProfile,
} from "./brand/marketing-profile.ts";
import { generateProjectImage } from "./brand/image-generation.ts";
import {
  readUploadProvenance,
  recordUploadProvenance,
  uploadAssetFields,
} from "./brand/ai-labels.ts";
import { handleSlackInteraction } from "./publishing/slack.ts";
import {
  readMarketingSettings,
  saveMarketingSettings,
} from "./publishing/backend.ts";
import { channelDirectory } from "./publishing/channel-directory.ts";
import {
  mapPostizChannel,
  mirrorPostizHistory,
  socialMapping,
} from "./publishing/social-migration.ts";
import { agentsEnabled, setAssignmentStatus } from "./agents/assignments.ts";
import {
  assignmentStatusInput,
  draftDecisionHistory,
  draftsAwaitingOwner,
  listAssignments,
  upcomingAssignmentPosts,
  vetoInput,
} from "./agents/assignment-overview.ts";
import { assignmentDetail } from "./agents/assignment-detail.ts";
import { retryAssignmentRun } from "./agents/assignment-runs.ts";
import { agentActivity } from "./agents/agent-activity.ts";
import { vetoPublication } from "./agents/veto.ts";
import {
  releaseAssignmentDraft,
  releaseInput,
} from "./agents/owner-release.ts";
import { draftEditInput, editAssignmentDraft } from "./agents/owner-edit.ts";
import { cancelContentPackage } from "./agents/content-packages.ts";
import { attachPackageImage } from "./agents/package-image.ts";
import { cancelPackageSchedule } from "./agents/package-schedule.ts";
import { confirmProposal } from "./assistant/proposals.ts";

/**
 * Marketing's HTTP routes (WP2.1f), moved unchanged from server.ts and
 * registered at the same paths: Slack interactions, content export and
 * edit, the marketing profile, Orbit Agents, brand assets and images, and
 * content package controls. The Orbit Agents gate stays in the platform's
 * onRequest hook, keyed by these route patterns.
 */
export const marketingRoutes: RoutesContribution = (context) => {
  marketingWebsiteAnalyticsRoutes(context);
  const { app, auth } = context;
  marketingPlanRoutes(context);
  marketingReportRoutes(context);
  creativeRoutes(context);
  app.get("/api/projects/:projectId/marketing/matomo-sync", async (req) => {
    const { projectId } = z.object({ projectId: schemas.id }).parse(req.params);
    const query = z.object({ days: z.coerce.number().optional() }).parse(req.query);
    const { days } = matomoCoverageInput.parse({ days: query.days });
    const scope = moduleScope(await scopeFor(auth, req, projectId), "marketing");
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "marketing");
      return { ...await matomoSyncStatus(tx, scope), coverage: await matomoDataCoverage(tx, scope, days) };
    });
  });
  app.get("/api/projects/:projectId/marketing/matomo-trend", async (req) => {
    const { projectId } = z.object({ projectId: schemas.id }).parse(req.params);
    const query = z.object({ days: z.coerce.number().optional() }).parse(req.query);
    const days = matomoSyncDays.optional().parse(query.days);
    const scope = moduleScope(
      await scopeFor(auth, req, projectId),
      "marketing",
    );
    return scoped(scope.workspaceId, scope.projectId, async (tx) => {
      await assertModuleEnabled(tx, scope, "marketing");
      return readMatomoTrend(tx, scope, days);
    });
  });
  app.post(
    "/api/slack/:workspaceId/:projectId/interactions",
    async (req, reply) => {
      const params = z
        .object({ workspaceId: schemas.id, projectId: schemas.id })
        .parse(req.params);
      try {
        await handleSlackInteraction({
          ...params,
          rawBody: z.string().max(1000000).parse(req.body),
          timestamp: z.string().parse(req.headers["x-slack-request-timestamp"]),
          signature: z.string().parse(req.headers["x-slack-signature"]),
        });
        return reply.code(200).send("");
      } catch (error) {
        if (error instanceof ConnectorError) {
          if (error.code === "SLACK_REPLAY") return reply.code(200).send("");
          throw new DomainError(
            error.code,
            error.code === "SLACK_PAYLOAD_INVALID" ? 400 : 403,
          );
        }
        throw error;
      }
    },
  );

  app.get("/api/projects/:projectId/content/:id/export", async (req, reply) => {
    const { projectId, id } = req.params as any,
      scope = await scopeFor(auth, req, projectId);
    const bundle = await exportContentBundle(scope, id);
    return reply
      .header("Content-Type", "application/json")
      .header(
        "Content-Disposition",
        'attachment; filename="orbit-article-bundle.json"',
      )
      .send(bundle);
  });

  app.get("/api/projects/:projectId/marketing-profile", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, async (tx) => {
      const profile = await currentMarketingProfile(tx, scope);
      return profile ? jsonSafe(profile) : null;
    });
  });

  app.put("/api/projects/:projectId/marketing-profile", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    // The editor sends the version it started from; older clients do not.
    const { expectedVersion, ...body } = (req.body ?? {}) as Record<
      string,
      unknown
    >;
    return scoped(scope.workspaceId, projectId, async (tx) =>
      jsonSafe(
        await saveMarketingProfile(
          tx,
          scope,
          body,
          expectedVersion === undefined
            ? undefined
            : z.number().int().min(0).parse(expectedVersion),
        ),
      ),
    );
  });

  // Marketing's settings (S9): the publishing backend, Postiz or Social.
  app.get("/api/projects/:projectId/marketing/settings", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, (tx) =>
      readMarketingSettings(tx, scope),
    );
  });
  app.put("/api/projects/:projectId/marketing/settings", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
    const { settings, version } = z
      .object({ settings: z.unknown(), version: z.number().int().min(1) })
      .strict()
      .parse(req.body ?? {});
    return scoped(scope.workspaceId, projectId, (tx) =>
      saveMarketingSettings(tx, scope, settings, version),
    );
  });

  // The channels content names, with name and platform (WP3): read-only,
  // the same access as reading content.
  app.get("/api/projects/:projectId/marketing/channels", async (req) => {
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return {
      items: await scoped(scope.workspaceId, projectId, (tx) =>
        channelDirectory(tx, scope),
      ),
    };
  });

  // Moving from Postiz to Social (S10): channel mapping and history mirror.
  app.get(
    "/api/projects/:projectId/marketing/social-migration",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId);
      return scoped(scope.workspaceId, projectId, (tx) =>
        socialMapping(tx, scope),
      );
    },
  );
  app.put(
    "/api/projects/:projectId/marketing/social-migration/mapping",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const input = z
        .object({
          integrationId: z.string().min(1).max(200),
          accountId: z.uuid().nullable(),
        })
        .strict()
        .parse(req.body ?? {});
      return scoped(scope.workspaceId, projectId, (tx) =>
        mapPostizChannel(tx, scope, input),
      );
    },
  );
  app.post(
    "/api/projects/:projectId/marketing/social-migration/mirror",
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const input = z
        .object({ dryRun: z.boolean() })
        .strict()
        .parse(req.body ?? {});
      return scoped(scope.workspaceId, projectId, (tx) =>
        mirrorPostizHistory(tx, scope, input),
      );
    },
  );

  // Orbit Agents for the web: assignments and their upcoming posts (404 while off).
  app.get("/api/projects/:projectId/assignments", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, (tx) =>
      listAssignments(tx, scope),
    );
  });

  // One assignment with its runs, deliverables and platform status (G7); any project member.
  app.get("/api/projects/:projectId/assignments/:id/detail", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId);
    const { run } = z.object({ run: z.uuid().optional() }).parse(req.query);
    return scoped(scope.workspaceId, projectId, (tx) =>
      assignmentDetail(tx, scope, z.uuid().parse(id), new Date(), run),
    );
  });

  // Pause and end are an editor's; resuming is the owner's (setAssignmentStatus).
  app.post("/api/projects/:projectId/assignments/:id/status", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    const input = assignmentStatusInput.parse(req.body);
    const saved = await scoped(scope.workspaceId, projectId, (tx) =>
      setAssignmentStatus(
        tx,
        scope,
        z.uuid().parse(id),
        input.status,
        input.version,
      ),
    );
    return { id: saved.id, version: saved.version, status: data(saved).status };
  });

  // The owner retries a failed run before its slot (G6): a new run for the same date.
  app.post(
    "/api/projects/:projectId/assignment-runs/:runId/retry",
    async (req) => {
      if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { projectId, runId } = req.params as {
        projectId: string;
        runId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      z.object({})
        .strict()
        .parse(req.body ?? {});
      return scoped(scope.workspaceId, projectId, (tx) =>
        retryAssignmentRun(tx, scope, z.uuid().parse(runId)),
      );
    },
  );

  app.get("/api/projects/:projectId/assignment-posts", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return {
      items: await scoped(scope.workspaceId, projectId, (tx) =>
        upcomingAssignmentPosts(tx, scope),
      ),
    };
  });

  // What the agents work on, what comes next and whether anything needs attention (overview).
  app.get("/api/projects/:projectId/agent-activity", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    return scoped(scope.workspaceId, projectId, (tx) =>
      agentActivity(tx, scope),
    );
  });

  // Stop in Orbit (spec §10 fallback): the same veto as the bot's Stop button.
  app.post("/api/projects/:projectId/publications/:id/veto", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    const input = vetoInput.parse(req.body);
    return scoped(scope.workspaceId, projectId, (tx) =>
      vetoPublication(
        tx,
        scope,
        z.uuid().parse(id),
        input.version,
        "orbit",
        input.reason,
      ),
    );
  });

  // Assignment drafts left for the owner (R70): the list, and the owner's release of one.
  app.get("/api/projects/:projectId/assignment-drafts", async (req) => {
    if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
    const { projectId } = req.params as { projectId: string };
    const scope = await scopeFor(auth, req, projectId);
    const query = z
      .object({ archived: z.enum(["true", "false"]).optional() })
      .passthrough()
      .parse(req.query ?? {});
    return scoped(scope.workspaceId, projectId, async (tx) => ({
      // Pending drafts and those whose slot passed (state `expired`).
      items: await draftsAwaitingOwner(tx, scope, { includeExpired: true }),
      // The owner's decisions of the last days; archived ones on request.
      history: await draftDecisionHistory(tx, scope, {
        includeHidden: query.archived === "true",
      }),
    }));
  });

  // The owner's reject, discard or archive of one draft (content-decisions.ts).
  app.post(
    "/api/projects/:projectId/assignment-drafts/:id/:decision",
    async (req) => {
      if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { projectId, id, decision } = req.params as {
        projectId: string;
        id: string;
        decision: string;
      };
      // Roles are checked first, as for the release.
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const parsed = z
        .enum(["reject", "discard", "archive"])
        .safeParse(decision);
      if (!parsed.success) throw new DomainError("NOT_FOUND", 404);
      const input = draftDecisionInput.parse(req.body);
      return scoped(scope.workspaceId, projectId, async (tx) => {
        const row = await entity(tx, scope, "content", z.uuid().parse(id));
        // Only assignment drafts go through this route; other content uses the actions.
        if (typeof data(row).assignmentRunId !== "string")
          throw new DomainError("NOT_FOUND", 404);
        return decideDraft(tx, scope, row.id, parsed.data, input);
      });
    },
  );

  // The owner's edit of a draft waiting for them (owner-edit.ts): it stays releasable.
  app.post(
    "/api/projects/:projectId/assignment-drafts/:id/edit",
    async (req) => {
      if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { projectId, id } = req.params as {
        projectId: string;
        id: string;
      };
      // Roles are checked first, as for the release.
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const input = draftEditInput.parse(req.body);
      return scoped(scope.workspaceId, projectId, (tx) =>
        editAssignmentDraft(tx, scope, z.uuid().parse(id), input),
      );
    },
  );

  app.post(
    "/api/projects/:projectId/assignment-drafts/:id/release",
    async (req) => {
      if (!agentsEnabled()) throw new DomainError("NOT_FOUND", 404);
      const { projectId, id } = req.params as {
        projectId: string;
        id: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const input = releaseInput.parse(req.body);
      return scoped(scope.workspaceId, projectId, (tx) =>
        releaseAssignmentDraft(tx, scope, z.uuid().parse(id), input.version),
      );
    },
  );

  app.post(
    "/api/projects/:projectId/assets/:assetId/drive-retry",
    async (req, reply) => {
      const { projectId, assetId } = req.params as {
        projectId: string;
        assetId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      return reply.send(
        publicEntity(
          await saveGeneratedAsset(scope, schemas.id.parse(assetId)),
        ),
      );
    },
  );

  app.post(
    "/api/projects/:projectId/assets/upload",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const input = brandAssetUploadInput.parse(req.body);
      const normalized = await normalizeBrandAsset(input);
      const stored = Buffer.from(normalized.base64, "base64");
      // ADR 0028 §6: what the original bytes declare (normalizing strips
      // their XMP and C2PA), with a label they carry checked on the stored
      // bytes; null with the label flag off.
      const upload = await readUploadProvenance(
        Buffer.from(input.base64, "base64"),
        stored,
      );
      const row = await scoped(scope.workspaceId, projectId, async (tx) => {
        const asset = await create(tx, scope, "assets", {
          ...normalized,
          ...uploadAssetFields(upload),
          assetStatus: "reference",
          usageApproved: false,
          uploadedBy: scope.userId,
          uploadedAt: new Date().toISOString(),
        });
        await recordUploadProvenance(tx, scope, {
          upload,
          stored,
          assetId: asset.id,
        });
        await audit(tx, scope, "asset.upload", asset.id, {
          type: normalized.type,
          sha256: normalized.sha256,
          bytes: normalized.bytes,
        });
        return asset;
      });
      return reply.code(201).send(publicEntity(row));
    },
  );

  app.get(
    "/api/projects/:projectId/assets/:assetId/content",
    async (req, reply) => {
      const { projectId, assetId } = req.params as {
        projectId: string;
        assetId: string;
      };
      const scope = await scopeFor(auth, req, projectId);
      const assetData = await scoped(scope.workspaceId, projectId, async (tx) =>
        data(await entity(tx, scope, "assets", schemas.id.parse(assetId))),
      );
      const content =
        assetData.driveFileId && !assetData.base64
          ? await driveContent(scope, assetData.driveFileId)
          : assetBytes(assetData);
      return reply
        .header("Content-Security-Policy", "default-src 'none'; sandbox")
        .header("X-Content-Type-Options", "nosniff")
        .type(content.mime)
        .send(content.bytes);
    },
  );

  app.post(
    "/api/projects/:projectId/images/generate",
    { config: { rateLimit: { max: 3, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      return reply.send(
        publicEntity(await generateProjectImage(scope, req.body)),
      );
    },
  );

  // Stops what has not started; the requester only.
  app.post("/api/projects/:projectId/chat/packages/:id/cancel", async (req) => {
    const { projectId, id } = req.params as { projectId: string; id: string };
    const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    return cancelContentPackage(scope, z.uuid().parse(id));
  });

  // Attaches the package's rights-approved image to chosen drafts; the requester only.
  app.post(
    "/api/projects/:projectId/chat/packages/:id/attach-image",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
      return attachPackageImage(scope, z.uuid().parse(id), req.body);
    },
  );

  // Cancels a package post's schedule before the handoff; the requester or an owner.
  app.post(
    "/api/projects/:projectId/chat/packages/:id/unschedule",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
      return cancelPackageSchedule(scope, z.uuid().parse(id), req.body);
    },
  );

  app.patch("/api/projects/:projectId/content/:id", async (req) => {
    const { projectId, id } = req.params as any,
      scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
    const input = z
      .object({ version: z.number().int(), data: schemas.content })
      .strict()
      .parse(req.body);
    return scoped(scope.workspaceId, projectId, async (tx) => {
      const row = await entity(tx, scope, "content", id);
      if (row.version !== input.version)
        throw new DomainError("VERSION_CONFLICT", 409);
      await entity(tx, scope, "evidence", input.data.evidenceId);
      await assertContentCampaignContext(tx, scope, input.data);
      const hold = await prepareContentNovelty(tx, scope, input.data, id);
      if (hold) await commitTopic(tx, scope, hold, id);
      await invalidateContent(tx, scope, id);
      return update(tx, scope, row, {
        ...withGenerationProvenance(data(row), input.data),
        status: "draft",
        origin: data(row).origin,
        synthetic: data(row).synthetic ?? false,
      });
    });
  });

  // A user confirms a campaign proposal into a draft-only mission (WP2.2).
  app.post(
    "/api/projects/:projectId/chat/proposals/:id/confirm",
    async (req) => {
      const { projectId, id } = req.params as { projectId: string; id: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_WRITE);
      return confirmProposal(scope, z.uuid().parse(id), req.body);
    },
  );

  // Brand assets from and into the project's Drive (WP2.5d), moved unchanged
  // from server.ts; the Drive connection itself stays with the platform.
  app.get("/api/projects/:projectId/google-drive/brand", async (req) => {
    const { projectId } = req.params as { projectId: string };
    return { files: await brandAssets(await scopeFor(auth, req, projectId)) };
  });
  app.post(
    "/api/projects/:projectId/google-drive/files/:fileId/import",
    async (req, reply) => {
      const { projectId, fileId } = req.params as {
        projectId: string;
        fileId: string;
      };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      const { type } = z
        .object({
          type: z
            .enum([
              "logo",
              "photo",
              "background",
              "banner",
              "icon",
              "screenshot",
              "product",
              "document",
              "other",
            ])
            .default("photo"),
        })
        .parse(req.body ?? {});
      return reply
        .code(201)
        .send(publicEntity(await importDriveFile(scope, fileId, type)));
    },
  );
  app.post(
    "/api/projects/:projectId/google-drive/upload",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      const scope = await scopeFor(auth, req, projectId, PROJECT_OWN);
      return reply
        .code(201)
        .send(publicEntity(await uploadUserRaster(scope, req.body)));
    },
  );
};
