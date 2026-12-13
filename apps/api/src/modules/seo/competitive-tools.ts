import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  SEO_READ_SCOPE,
  SEO_RESEARCH_SCOPE,
  SEO_WRITE_SCOPE,
} from "../../platform/mcp/scopes.ts";
import {
  approvedOperation,
  readOperation,
} from "../../platform/tasks/operation-tools.ts";
import { DomainError } from "../../shared.ts";
import {
  competitorStatus,
  competitorWrite,
  nativeCompetitiveRequest,
  trackingSave,
  trackingTerms,
} from "./competitive-contract.ts";
import {
  estimateCompetitiveResearch,
  estimateStoredTracking,
  estimateTracking,
  getCompetitiveResearch,
  listCompetitiveResearch,
  requestCompetitiveResearch,
  runTracking,
  saveTracking,
  setTrackingState,
} from "./competitive-research.ts";
import {
  listCompetitors,
  listRankHistory,
  listTracking,
  rankSummary,
  saveCompetitor,
} from "./competitive-store.ts";
import { SEO_MANAGE, SEO_READ } from "./permissions.ts";

const site = z.strictObject({ websiteId: z.uuid() });
const identifier = site.extend({ id: z.uuid() });
const list = site.extend({
  limit: z.int().min(1).max(15).default(10),
  offset: z.int().min(0).max(10_000).default(0),
});
const market = { country: z.string(), language: z.string() };
const research = site.extend({
  request: z.union([
    z.strictObject({
      capability: z.literal("serpAnalysis"),
      input: z.strictObject({
        ...market,
        keyword: z.string(),
        engine: z.literal("google"),
        device: z.enum(["desktop", "mobile"]),
        depth: z.number(),
        location: z.number().nullable().optional(),
      }),
    }),
    z.strictObject({
      capability: z.literal("competitorIntelligence"),
      input: z.strictObject({
        ...market,
        mode: z.enum(["discover", "keywords", "pages", "shared", "exclusive"]),
        limit: z.number().nullable().optional(),
        competitorId: z.string().nullable().optional(),
      }),
    }),
  ]),
});
function requestedResearch(args: z.output<typeof research>) {
  const { capability, input } = args.request;
  return nativeCompetitiveRequest.parse({
    capability,
    input: Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== null),
    ),
  });
}
const tracked = site.extend({ terms: trackingTerms, id: z.uuid().optional() });
const competitor = site.extend({ record: competitorWrite });
const read = {
  module: "seo",
  feature: "seo",
  permission: SEO_READ,
  mcpProjectRequired: true,
  mcpScopes: [SEO_READ_SCOPE],
} as const;
const write = {
  ...read,
  permission: SEO_MANAGE,
  riskClass: "W0",
  policyRequired: false,
  serializeProposalIdempotency: true,
  mcpScopes: [SEO_READ_SCOPE, SEO_WRITE_SCOPE],
} as const;
const paid = {
  ...write,
  riskClass: "W1",
  mcpScopes: [SEO_READ_SCOPE, SEO_WRITE_SCOPE, SEO_RESEARCH_SCOPE],
} as const;
const catalog = (en: string, de: string, cost: "none" | "paid" = "none") => ({
  title: { en, de },
  summary: { en, de },
  cost,
  dataClass: "customer_personal" as const,
});

function paginated(items: unknown[], total: number, offset: number) {
  return {
    items,
    total,
    nextOffset: offset + items.length < total ? offset + items.length : null,
  };
}

const researchEvidence = async (
  tx: DbTx,
  scope: Scope,
  websiteId: string,
  id: string,
) => {
  const { result, comparison, insights, ...summary } =
    await getCompetitiveResearch(tx, scope, websiteId, id);
  const changes =
    comparison?.kind === "serp"
      ? {
          entered: comparison.entered.length,
          exited: comparison.exited.length,
          moved: comparison.moved.length,
        }
      : comparison?.kind === "competitors"
        ? { comparedDomains: comparison.moves.length }
        : null;
  const evidence =
    result?.kind === "serp"
      ? {
          kind: result.kind,
          measuredDepth: result.verifiedDepth,
          features: result.features.slice(0, 30),
          competitionDensity: result.competitionDensity,
          market: {
            country: result.country,
            language: result.language,
            device: result.device,
            location: result.location,
          },
        }
      : result
        ? {
            kind: result.kind,
            mode: result.mode,
            count: result.items.length,
            providerTotal: result.totalCount,
            market: { country: result.country, language: result.language },
          }
        : null;
  return { ...summary, evidence, changes, insights };
};

export const competitiveReadTools = [
  readOperation({
    ...read,
    input: list,
    name: "seo_competitive_tracking_list",
    description:
      "Read a paginated list of a website's saved rank tracking configurations and their schedule state.",
    agent: catalog("Read rank tracking", "Ranking-Messpläne lesen"),
    async run(tx, scope, args: z.output<typeof list>) {
      const result = await listTracking(tx, scope, args.websiteId, args);
      return paginated(result.items, result.total, args.offset);
    },
  }),
  readOperation({
    ...read,
    input: list.extend({ trackingId: z.uuid().optional() }),
    name: "seo_competitive_rank_history",
    description:
      "Read derived rank movement and Top 3/10/20/100 evidence for the website's authorized tracking configurations with separate dated measurement contexts. Vendor result bodies are kept in Orbit.",
    agent: catalog("Read rank movement", "Ranking-Verlauf lesen"),
    async run(
      tx,
      scope,
      args: z.output<typeof list> & { trackingId?: string },
    ) {
      const result = await listRankHistory(tx, scope, args.websiteId, args);
      return paginated(
        result.items.map(
          ({
            id,
            trackingId,
            keyword,
            provider,
            observedAt,
            context,
            top,
            comparable,
            delta,
          }) => ({
            id,
            trackingId,
            keyword,
            provider,
            observedAt,
            context,
            top,
            comparable,
            delta,
          }),
        ),
        result.total,
        args.offset,
      );
    },
  }),
  readOperation({
    ...read,
    input: site,
    name: "seo_competitive_rank_summary",
    description:
      "Read cumulative Top 3/10/20/100 counts for the last measured tracking contexts, including unresolved coverage.",
    agent: catalog("Read rank distribution", "Ranking-Verteilung lesen"),
    run: (tx, scope, args: z.output<typeof site>) =>
      rankSummary(tx, scope, args.websiteId),
  }),
  readOperation({
    ...read,
    input: list.extend({ status: competitorStatus.optional() }),
    name: "seo_competitive_competitors",
    description:
      "Read the website's project-managed competitor strategy, including suggested and dismissed domains.",
    agent: catalog("Read website competitors", "Wettbewerber lesen"),
    async run(
      tx,
      scope,
      args: z.output<typeof list> & {
        status?: z.output<typeof competitorStatus>;
      },
    ) {
      const result = await listCompetitors(tx, scope, args.websiteId, args);
      return paginated(
        result.items.map(({ evidence: _evidence, ...row }) => row),
        result.total,
        args.offset,
      );
    },
  }),
  readOperation({
    ...read,
    input: list,
    name: "seo_competitive_research_list",
    description:
      "Read paginated Orbit research run metadata. See seo_competitive_research_status for derived SERP, competitor and gap evidence.",
    agent: catalog(
      "List competitive research",
      "Wettbewerbsrecherchen auflisten",
    ),
    async run(tx, scope, args: z.output<typeof list>) {
      const result = await listCompetitiveResearch(
        tx,
        scope,
        args.websiteId,
        args,
      );
      return paginated(result.items, result.total, args.offset);
    },
  }),
  readOperation({
    ...read,
    input: identifier,
    name: "seo_competitive_research_status",
    description:
      "Read a saved research run and its derived SERP, competitor, coverage and keyword-gap evidence. Raw provider observations stay in Orbit.",
    agent: catalog(
      "Read competitive research evidence",
      "Wettbewerbsnachweise lesen",
    ),
    run: (tx, scope, args: z.output<typeof identifier>) =>
      researchEvidence(tx, scope, args.websiteId, args.id),
  }),
];

type CompetitiveQuote = Awaited<ReturnType<typeof estimateCompetitiveResearch>>;
const quoteCheck = z.object({
  quoteBinding: z.string().regex(/^[a-f0-9]{64}$/),
  estimatedCostMicros: z.int().positive(),
});
function paidTerms<A extends { websiteId: string }>(
  quoteFor: (tx: DbTx, scope: Scope, args: A) => Promise<CompetitiveQuote>,
) {
  return {
    approvalContext: quoteFor,
    spendCeiling: async (tx: DbTx, scope: Scope, args: A, saved: unknown) =>
      saved === undefined
        ? (await quoteFor(tx, scope, args)).estimatedCostMicros
        : quoteCheck.parse(saved).estimatedCostMicros,
    async revalidateContext(tx: DbTx, scope: Scope, args: A, saved: unknown) {
      if (
        (await quoteFor(tx, scope, args)).quoteBinding !==
        quoteCheck.parse(saved).quoteBinding
      )
        throw new DomainError("SEO_APPROVAL_SOURCE_CHANGED", 409);
    },
  };
}

function proposalSummary(
  args: { websiteId: string; id?: string },
  saved: CompetitiveQuote,
) {
  const { capability, provider, pricingVersion, review } = saved;
  return {
    operation: {
      websiteId: args.websiteId,
      capability,
      provider,
      pricingVersion,
      ...review,
      ...(args.id ? { trackingId: args.id } : {}),
    },
  };
}

export const competitiveOperations = [
  approvedOperation({
    ...write,
    input: competitor,
    name: "seo_competitive_competitor_save_propose",
    description:
      "Request owner approval to save a competitor or decide whether to activate or dismiss a website competitor suggestion. This does not query any provider.",
    agent: catalog(
      "Propose competitor change",
      "Wettbewerberänderung vorschlagen",
    ),
    summary: (args: z.output<typeof competitor>) => ({
      operation: { websiteId: args.websiteId, ...args.record },
    }),
    run: (tx, scope, args: z.output<typeof competitor>) =>
      saveCompetitor(tx, scope, args.websiteId, args.record),
  }),
  approvedOperation({
    ...write,
    input: identifier,
    name: "seo_competitive_track_pause_propose",
    description:
      "Request owner approval to pause a recurring rank-tracking configuration. Existing observations stay available.",
    agent: catalog("Propose tracking pause", "Ranking-Pause vorschlagen"),
    summary: (args: z.output<typeof identifier>) => ({
      operation: { websiteId: args.websiteId, trackingId: args.id },
    }),
    run: (tx, scope, args: z.output<typeof identifier>) =>
      setTrackingState(tx, scope, args.websiteId, args.id, false),
  }),
  approvedOperation({
    ...paid,
    input: research,
    name: "seo_competitive_research_propose",
    description:
      "Request owner approval for one paid SERP or competitor query. Only explicitly provided terms may be sent. This queues one run against the site's approved connected provider and budgets.",
    agent: catalog(
      "Propose paid competitive research",
      "Kostenpflichtige Wettbewerbsrecherche vorschlagen",
      "paid",
    ),
    ...paidTerms<z.output<typeof research>>((tx, scope, args) =>
      estimateCompetitiveResearch(
        tx,
        scope,
        args.websiteId,
        requestedResearch(args),
      ),
    ),
    summary: proposalSummary,
    run(tx, scope, args: z.output<typeof research>, _requestedBy, approval) {
      if (!approval) throw new DomainError("ACTION_APPROVAL_REQUIRED", 403);
      return requestCompetitiveResearch(
        tx,
        scope,
        args.websiteId,
        requestedResearch(args),
        {
          approvedEstimateMicros: approval.costCeilingMicros,
          quoteBinding: quoteCheck.parse(approval.approvalContext).quoteBinding,
          idempotencyKey: approval.actionRequestId,
        },
      );
    },
  }),
  approvedOperation({
    ...paid,
    input: tracked,
    name: "seo_competitive_track_save_propose",
    description:
      "Request a standing owner decision to create or change recurring paid rank tracking. The exact keyword, search market, device, depth, competitor set, interval and per-run ceiling are bound to owner approval and project/organization budget limits.",
    agent: catalog(
      "Propose scheduled rank tracking",
      "Regelmäßige Ranking-Messung vorschlagen",
      "paid",
    ),
    ...paidTerms<z.output<typeof tracked>>((tx, scope, args) =>
      estimateTracking(tx, scope, args.websiteId, args.terms),
    ),
    summary: proposalSummary,
    run(tx, scope, args: z.output<typeof tracked>, _requestedBy, approval) {
      if (!approval) throw new DomainError("ACTION_APPROVAL_REQUIRED", 403);
      return saveTracking(
        tx,
        scope,
        args.websiteId,
        trackingSave.parse({
          ...args.terms,
          id: args.id,
          enabled: true,
          approvedEstimateMicros: approval.costCeilingMicros,
          quoteBinding: quoteCheck.parse(approval.approvalContext).quoteBinding,
        }),
      );
    },
  }),
  approvedOperation({
    ...paid,
    input: identifier,
    name: "seo_competitive_track_run_propose",
    description:
      "Request owner approval for one paid measurement of a saved tracking configuration within applicable budgets.",
    agent: catalog(
      "Propose one rank measurement",
      "Einzelne Ranking-Messung vorschlagen",
      "paid",
    ),
    ...paidTerms<z.output<typeof identifier>>((tx, scope, args) =>
      estimateStoredTracking(tx, scope, args.websiteId, args.id),
    ),
    summary: proposalSummary,
    run(tx, scope, args: z.output<typeof identifier>, _requestedBy, approval) {
      if (!approval) throw new DomainError("ACTION_APPROVAL_REQUIRED", 403);
      return runTracking(tx, scope, args.websiteId, args.id, {
        approvedEstimateMicros: approval.costCeilingMicros,
        quoteBinding: quoteCheck.parse(approval.approvalContext).quoteBinding,
        idempotencyKey: approval.actionRequestId,
      });
    },
  }),
];
