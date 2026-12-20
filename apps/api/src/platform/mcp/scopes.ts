/**
 * Explicit content scopes of the MCP gateway. Each is an extra, initially
 * unchecked consent on top of the risk scope (`orbit:read`, `orbit:propose`,
 * `orbit:write`); a tool lists the ones it needs in `mcpScopes`, and every
 * listed scope is required (all-of). Old grants gain none of them: a client
 * reconnects and the user ticks the scope on Orbit's consent screen.
 */

/** Ticket content (Support). */
export const SUPPORT_SCOPE = "orbit:support";
/** Finance documents, extraction results and processing state (read). */
export const FINANCE_READ_SCOPE = "orbit:finance.read";
/** Proposing a paid finance extraction retry (with `orbit:propose`). */
export const FINANCE_EXTRACT_SCOPE = "orbit:finance.extract";
/** Bounded Sales orders, document flow and clarification queue (read). */
export const SALES_READ_SCOPE = "orbit:sales.read";
/** Proposing a Sales order draft or delivery against an exact Orbit approval. */
export const SALES_PROPOSE_SCOPE = "orbit:sales.propose";
/** Sales price lists, article prices, history and quotes. */
export const SALES_PRICING_READ_SCOPE = "orbit:sales.pricing.read";
/** Exact owner-reviewed Sales price revisions. */
export const SALES_PRICING_PROPOSE_SCOPE = "orbit:sales.pricing.propose";
/** Authorized supplier price comparisons. */
export const PURCHASING_PRICES_READ_SCOPE = "orbit:purchasing.prices.read";
/** Inventory stock availability, movements and replenishment summaries. */
export const INVENTORY_READ_SCOPE = "orbit:inventory.read";
/** Proposing an exact stock block for an Orbit owner to approve. */
export const INVENTORY_PROPOSE_SCOPE = "orbit:inventory.propose";
/** Local Logistics shipment and eligibility facts. */
export const LOGISTICS_READ_SCOPE = "orbit:logistics.read";
/** Project management: initiatives, milestones and tasks (ADR 0016). */
export const WORK_SCOPE = "orbit:work";
/** Asking the AI project manager for paid plans and reports (ADR 0017). */
export const WORK_PM_SCOPE = "orbit:work.pm";
/** Proposing coding work orders for external coding agents (ADR 0017). */
export const WORK_CODING_SCOPE = "orbit:work.coding";
/** Configured project agents, their drafts and executions. */
export const AGENTS_SCOPE = "orbit:agents";
/** The issue center: redacted issues and reports, and proposals (ADR 0018). */
export const ISSUES_SCOPE = "orbit:issues";
/** Social accounts, posts and the calendar, and proposals to publish (ADR 0020). */
export const SOCIAL_SCOPE = "orbit:social";
/** Content entries, drafts, media and sites, and proposals to publish (ADR 0029). */
export const CMS_SCOPE = "orbit:cms";
/** Native website/app analytics, goals, conversions and data quality (read). */
export const ANALYTICS_READ_SCOPE = "orbit:analytics.read";
/** Project websites and organic search performance (SEO). */
export const SEO_READ_SCOPE = "orbit:seo.read";
/** SEO proposals still require explicit Orbit owner approval. */
export const SEO_WRITE_SCOPE = "orbit:seo.write";
/** Proposing a paid SEO research request for an Orbit owner to approve. */
export const SEO_RESEARCH_SCOPE = "orbit:seo.research";

/**
 * The content scope a delegated work order (MCP 2.0 task) needs for a
 * module: a task that names the module may read that module's content
 * through the native assistant, so it needs the same consent as a direct read.
 */
export const MODULE_CONTENT_SCOPES: Readonly<Record<string, string>> = {
  support: SUPPORT_SCOPE,
  finance: FINANCE_READ_SCOPE,
  sales: SALES_READ_SCOPE,
  inventory: INVENTORY_READ_SCOPE,
  logistics: LOGISTICS_READ_SCOPE,
  work: WORK_SCOPE,
  issues: ISSUES_SCOPE,
  social: SOCIAL_SCOPE,
  cms: CMS_SCOPE,
  seo: SEO_READ_SCOPE,
  analytics: ANALYTICS_READ_SCOPE,
};

/** True when a task's modules need a content scope the principal lacks. */
export function lacksModuleConsent(
  modules: readonly string[],
  scopes: ReadonlySet<string>,
) {
  return modules.some((m) => {
    const needed = MODULE_CONTENT_SCOPES[m];
    return needed !== undefined && !scopes.has(needed);
  });
}
