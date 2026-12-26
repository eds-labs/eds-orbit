import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import { conversionV2 } from "../../../../../packages/analytics-store/src/conversion-report-v2.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  data,
  entity,
  update,
  audit,
  DomainError,
  hash,
} from "../../shared.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import {
  websiteAnalyticsBinding,
  canReadWebsiteAnalytics,
  readWebsiteAnalytics,
  websiteAnalyticsQuery,
} from "../../platform/analytics/providers.ts";
import { requireAnalyticsAccess } from "./gate.ts";
import { ANALYTICS_MANAGE, ANALYTICS_READ } from "./permissions.ts";
import { siteInput } from "./contract.ts";
import { SITE_KIND } from "./service.ts";
import { comparisonQuery } from "./comparison-contract.ts";
import { readAnalyticsComparison } from "./comparison.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import {
  assertCurrentProductionAcceptance,
  verifyProductionAcceptance,
} from "./production-acceptance.ts";

const fingerprintInput = z.string().regex(/^[a-f0-9]{64}$/);
const selectionInput = z.strictObject({
  version: z.int().positive(),
  selection: websiteAnalyticsBinding.nullable(),
  review: comparisonQuery
    .safeExtend({
      fingerprint: fingerprintInput,
      acknowledged: z.literal(true),
    })
    .optional(),
  productionAcceptance: z
    .strictObject({
      fingerprint: fingerprintInput,
      acknowledged: z.literal(true),
    })
    .optional(),
});
const productionReview = z.object({
  kind: z.literal("production-acceptance"),
  metricDefinition: z.literal("orbit-native-v2"),
  conversionDefinition: z.literal(conversionV2),
});

function requiresProductionAcceptance(
  siteId: string,
  state: Record<string, unknown>,
) {
  return (
    loadConfig().ANALYTICS_AP05_REQUIRED_SITE_ID === siteId.toLowerCase() ||
    state.productionAcceptance != null
  );
}

async function current(scope: Scope, manage = false) {
  const live = await actorScope(
    scope.workspaceId,
    scope.projectId,
    scope.userId,
  );
  if (!live) throw new DomainError("ANALYTICS_ACCESS_REVOKED", 403);
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    await requireAnalyticsAccess(
      tx,
      scope,
      manage ? ANALYTICS_MANAGE : ANALYTICS_READ,
    );
    await requireAnalyticsAccess(
      tx,
      live,
      manage ? ANALYTICS_MANAGE : ANALYTICS_READ,
    );
  });
  return live;
}
export async function readProviderSelection(scope: Scope, siteId: string) {
  const live = await current(scope);
  return scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await entity(tx, live, SITE_KIND, siteId),
      d = data(row);
    return {
      siteId,
      version: row.version,
      selection: websiteAnalyticsBinding
        .nullable()
        .parse(d.primaryAnalyticsProvider ?? null),
      canManage: can(moduleScope(live, "analytics"), ANALYTICS_MANAGE),
      acceptanceRequired: requiresProductionAcceptance(row.id, d),
      review: d.primaryAnalyticsReview ?? null,
    };
  });
}
export async function changeProviderSelection(
  scope: Scope,
  siteId: string,
  input: unknown,
) {
  const parsed = selectionInput.parse(input);
  let live = await current(scope, true);
  let review:
    | ((
        | { importId: string; kind?: undefined }
        | z.infer<typeof productionReview>
      ) & {
        fingerprint: string;
        startDate: string;
        endDate: string;
        reviewedAt: string;
        reviewedBy: string;
      })
    | null = null;
  if (parsed.selection?.provider === "native") {
    if (parsed.selection.siteId.toLowerCase() !== siteId.toLowerCase())
      throw new DomainError("ANALYTICS_PRIMARY_SITE_MISMATCH", 400);
    const initial = await scoped(scope.workspaceId, scope.projectId, (tx) =>
      entity(tx, live, SITE_KIND, siteId),
    );
    if (initial.version !== parsed.version)
      throw new DomainError("VERSION_CONFLICT", 409);
    const reviewMetadata = {
      reviewedAt: new Date().toISOString(),
      reviewedBy: live.userId,
    };
    if (requiresProductionAcceptance(initial.id, data(initial))) {
      if (!parsed.productionAcceptance)
        throw new DomainError("ANALYTICS_PRODUCTION_ACCEPTANCE_REQUIRED", 409);
      const verified = await verifyProductionAcceptance(
        scope,
        siteId,
        parsed.productionAcceptance.fingerprint,
      );
      if (
        verified.siteVersion !== parsed.version ||
        verified.fingerprint !== parsed.productionAcceptance.fingerprint
      )
        throw new DomainError("ANALYTICS_PRODUCTION_ACCEPTANCE_CHANGED", 409);
      review = {
        ...reviewMetadata,
        kind: "production-acceptance",
        metricDefinition: "orbit-native-v2",
        conversionDefinition: conversionV2,
        fingerprint: verified.fingerprint,
        startDate: verified.startDate,
        endDate: verified.endDate,
      };
    } else {
      if (!parsed.review)
        throw new DomainError("ANALYTICS_COMPARISON_REVIEW_REQUIRED", 409);
      const { fingerprint, acknowledged, ...query } = parsed.review;
      const comparison = await readAnalyticsComparison(scope, siteId, query);
      if (!comparison.gate.minimumWindowMet)
        throw new DomainError("ANALYTICS_SEVEN_DAY_COMPARISON_REQUIRED", 409);
      if (fingerprint !== comparison.fingerprint)
        throw new DomainError("ANALYTICS_COMPARISON_CHANGED", 409);
      review = { ...reviewMetadata, fingerprint, ...query };
    }
  }
  live = await current(scope, true);
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await entity(tx, live, SITE_KIND, siteId);
    const state = data(row);
    if (siteInput.parse(state.config).trafficClass === "test")
      throw new DomainError("ANALYTICS_TEST_SITE_REPORT_ONLY", 409);
    if (
      parsed.selection?.provider === "native" &&
      requiresProductionAcceptance(row.id, state) &&
      review?.kind !== "production-acceptance"
    )
      throw new DomainError("ANALYTICS_PRODUCTION_ACCEPTANCE_REQUIRED", 409);
    if (row.version !== parsed.version)
      throw new DomainError("VERSION_CONFLICT", 409);
    if (review?.kind === "production-acceptance") {
      if (live.role !== "owner")
        throw new DomainError("ANALYTICS_AP05_ACCESS_DENIED", 403);
      await assertCurrentProductionAcceptance(
        tx,
        live,
        row.id,
        review.fingerprint,
      );
    }
    if (
      parsed.selection &&
      (!(await canReadWebsiteAnalytics(tx, scope, parsed.selection)) ||
        !(await canReadWebsiteAnalytics(tx, live, parsed.selection)))
    )
      throw new DomainError("ANALYTICS_PROVIDER_ACCESS_DENIED", 403);
    await update(tx, live, row, {
      ...state,
      primaryAnalyticsProvider: parsed.selection,
      primaryAnalyticsReview: review,
    });
    await audit(tx, live, "analytics.primary_provider_selected", siteId, {
      provider: parsed.selection?.provider ?? null,
      reviewFingerprint: review?.fingerprint ?? null,
      ...(review?.kind === "production-acceptance" && {
        metricDefinition: review.metricDefinition,
        conversionDefinition: review.conversionDefinition,
      }),
    });
  });
  return readProviderSelection(scope, siteId);
}
const {
  provider: _provider,
  siteId: _siteId,
  connectionId: _connectionId,
  ...requestShape
} = websiteAnalyticsQuery.shape;
export const primaryReportQuery = z
  .strictObject(requestShape)
  .superRefine((value, ctx) => {
    const parsed = websiteAnalyticsQuery.safeParse({
      ...value,
      provider: "native",
      siteId: "00000000-0000-4000-8000-000000000001",
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ ...issue, code: "custom", message: issue.message });
  });
export async function readPrimaryAnalytics(
  scope: Scope,
  siteId: string,
  input: unknown,
) {
  const request = primaryReportQuery.parse(input),
    before = await readProviderSelection(scope, siteId);
  if (!before.selection)
    throw new DomainError("ANALYTICS_PRIMARY_PROVIDER_UNCONFIGURED", 409);
  const approval = productionReview.safeParse(before.review);
  const result = await readWebsiteAnalytics(scope, before.selection, {
    ...request,
    ...(before.selection.provider === "native" &&
      approval.success && {
        conversionDefinition: approval.data.conversionDefinition,
      }),
  });
  const after = await readProviderSelection(scope, siteId);
  if (hash(before) !== hash(after))
    throw new DomainError("ANALYTICS_PRIMARY_PROVIDER_CHANGED", 409);
  return { ...result, primarySiteId: siteId };
}
