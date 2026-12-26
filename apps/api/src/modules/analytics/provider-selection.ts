import { z } from "zod";
import { scoped } from "../../../../../packages/db/src/index.ts";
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
const selectionInput = z.strictObject({
  version: z.int().positive(),
  selection: websiteAnalyticsBinding.nullable(),
  review: comparisonQuery
    .safeExtend({
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      acknowledged: z.literal(true),
    })
    .optional(),
});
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
  let review: {
    fingerprint: string;
    importId: string;
    startDate: string;
    endDate: string;
    reviewedAt: string;
    reviewedBy: string;
  } | null = null;
  if (parsed.selection?.provider === "native") {
    if (parsed.selection.siteId.toLowerCase() !== siteId.toLowerCase())
      throw new DomainError("ANALYTICS_PRIMARY_SITE_MISMATCH", 400);
    if (!parsed.review)
      throw new DomainError("ANALYTICS_COMPARISON_REVIEW_REQUIRED", 409);
    const { fingerprint, acknowledged, ...query } = parsed.review;
    const comparison = await readAnalyticsComparison(scope, siteId, query);
    if (!comparison.gate.minimumWindowMet)
      throw new DomainError("ANALYTICS_SEVEN_DAY_COMPARISON_REQUIRED", 409);
    if (fingerprint !== comparison.fingerprint)
      throw new DomainError("ANALYTICS_COMPARISON_CHANGED", 409);
    review = {
      fingerprint,
      importId: query.importId,
      startDate: query.startDate,
      endDate: query.endDate,
      reviewedAt: new Date().toISOString(),
      reviewedBy: live.userId,
    };
  }
  live = await current(scope, true);
  await scoped(scope.workspaceId, scope.projectId, async (tx) => {
    const row = await entity(tx, live, SITE_KIND, siteId);
    if (siteInput.parse(data(row).config).trafficClass === "test")
      throw new DomainError("ANALYTICS_TEST_SITE_REPORT_ONLY", 409);
    if (row.version !== parsed.version)
      throw new DomainError("VERSION_CONFLICT", 409);
    if (
      parsed.selection &&
      (!(await canReadWebsiteAnalytics(tx, scope, parsed.selection)) ||
        !(await canReadWebsiteAnalytics(tx, live, parsed.selection)))
    )
      throw new DomainError("ANALYTICS_PROVIDER_ACCESS_DENIED", 403);
    await update(tx, live, row, {
      ...data(row),
      primaryAnalyticsProvider: parsed.selection,
      primaryAnalyticsReview: review,
    });
    await audit(tx, live, "analytics.primary_provider_selected", siteId, {
      provider: parsed.selection?.provider ?? null,
      reviewFingerprint: review?.fingerprint ?? null,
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
  const result = await readWebsiteAnalytics(scope, before.selection, request);
  const after = await readProviderSelection(scope, siteId);
  if (hash(before) !== hash(after))
    throw new DomainError("ANALYTICS_PRIMARY_PROVIDER_CHANGED", 409);
  return { ...result, primarySiteId: siteId };
}
