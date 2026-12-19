import { z } from "zod";
import type { RouteShorthandOptions } from "fastify";
import {
  articlePriceListInput,
  articlePriceHistoryQuery,
  articlePriceHistoryPage,
  articlePricingCapabilities,
} from "../../../../../packages/schemas/src/sales-article-prices.ts";
import {
  salesPriceListPage,
  salesPriceListQuery,
  salesPriceListRevision,
  salesPriceCurrency,
  salesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import {
  effectiveRole,
  moduleScope,
} from "../../platform/tenancy/module-roles.ts";
import {
  authorize,
  can,
  PROJECT_READ,
} from "../../platform/tenancy/permissions.ts";
import { assertArticlePricingReference } from "../inventory/contract.ts";
import { PRICE_READ as PURCHASE_PRICE_READ } from "../purchasing/contract.ts";
import { inModule } from "./http.ts";
import {
  CALCULATION_READ,
  CONDITIONS_READ,
  PRICING_APPROVE,
  PRICING_READ,
  PRICING_WRITE,
} from "./permissions.ts";
import {
  projectPriceQuote,
  publicPriceQuote,
  quoteSalePrice,
  quoteSalePrices,
} from "./price-quote.ts";
import { articlePriceRuleHistory, currentRule, listPriceLists } from "./pricing-store.ts";

const listPage = salesPriceListPage.extend({
  items: z.array(
    z.strictObject({ list: salesPriceListRevision, quote: publicPriceQuote }),
  ),
});

export function articlePricingRoute(
  response: z.ZodType,
  input?: { key: "body" | "querystring"; schema: z.ZodType },
): RouteShorthandOptions {
  function contract(schema: z.ZodType, io: "input" | "output") {
    const { $schema: _schema, ...definition } = z.toJSONSchema(schema, {
      target: "draft-7",
      io,
      unrepresentable: "any",
    });
    return definition;
  }
  return {
    ...(input?.key === "body" && { bodyLimit: 32_768 }),
    config: {
      openApiResponse: "declared",
      ...(input?.key === "body" && {
        rateLimit: { max: 30, timeWindow: "1 minute" },
      }),
    },
    schema: {
      ...(input && { [input.key]: contract(input.schema, "input") }),
      response: { 200: contract(response, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export const articlePricingBase =
  "/api/projects/:projectId/sales/pricing/articles/:id";
const routeId = z.uuid().toLowerCase();
const quickPriceQuery = z.strictObject({ currency: salesPriceCurrency });
const quickPriceView = z.strictObject({
  quote: publicPriceQuote,
  version: z.int().positive().nullable(),
  rule: salesPriceRuleRevision.nullable(),
});
export const articlePriceRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    `${articlePricingBase}/quick`,
    articlePricingRoute(quickPriceView, { key: "querystring", schema: quickPriceQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PRICING_READ, async (tx, scope, { id }) => {
        const articleId = routeId.parse(id);
        const { currency } = quickPriceQuery.parse(req.query);
        await assertArticlePricingReference(tx, scope, articleId);
        const on = new Date().toISOString().slice(0, 10);
        const result = await quoteSalePrice(tx, scope, {
          articleId, currency, on, quantity: "1", useNativeUnit: true,
        });
        const quote = projectPriceQuote(result);
        const pin = result.status === "resolved" ? result.snapshot.rule : null;
        const unavailable = { quote, version: pin?.version ?? null, rule: null };
        if (result.status !== "resolved" || !pin || !can(scope, PRICING_WRITE)) return unavailable;
        const revision = await tx.salesPriceRuleRevision.findFirst({
          where: { workspaceId: scope.workspaceId, projectId: scope.projectId, id: pin.id },
          select: { ruleId: true },
        });
        const rule = revision && await currentRule(tx, scope, revision.ruleId, false);
        if (!rule || rule.id !== pin.id || rule.articleId !== articleId ||
          rule.unitCode !== result.snapshot.unit.code || rule.archived || rule.scope !== "list" ||
          rule.value.kind !== "price" || rule.value.campaign || rule.value.channelId ||
          rule.value.tiers?.length || rule.value.quantityDiscounts?.length ||
          ("derivation" in result.snapshot && result.snapshot.derivation?.length)) return unavailable;
        return { ...unavailable, rule };
      }, { readOnly: true });
    },
  );

  app.get(
    `${articlePricingBase}/capabilities`,
    articlePricingRoute(articlePricingCapabilities),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PROJECT_READ,
        async (tx, scope, { id }) => {
          await assertArticlePricingReference(tx, scope, routeId.parse(id));
          const sales = can(scope, PRICING_READ);
          const purchasing =
            sales &&
            effectiveRole(scope, "purchasing") !== "none" &&
            can(moduleScope(scope, "purchasing"), PURCHASE_PRICE_READ) &&
            (await moduleActive(tx, scope, "purchasing"));
          return {
            sales,
            conditions: sales && can(scope, CONDITIONS_READ),
            prepare: sales && can(scope, PRICING_WRITE),
            approve: sales && can(scope, PRICING_APPROVE),
            calculation: purchasing && can(scope, CALCULATION_READ),
          };
        },
        { readOnly: true },
      );
    },
  );

  app.post(
    `${articlePricingBase}/lists`,
    articlePricingRoute(listPage, {
      key: "body",
      schema: articlePriceListInput,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_READ,
        async (tx, scope, { id }) => {
          const articleId = routeId.parse(id);
          await assertArticlePricingReference(tx, scope, articleId);
          const { page, pageSize, ...context } = articlePriceListInput.parse(
            req.body,
          );
          const lists = await listPriceLists(
            tx,
            scope,
            salesPriceListQuery.parse({
              page: String(page),
              pageSize: String(pageSize),
              currency: context.currency,
              on: context.on,
            }),
          );
          const quotes = await quoteSalePrices(
            tx,
            scope,
            lists.items.map(({ listId }) => ({
              ...context,
              articleId,
              listId,
            })),
          );
          return {
            ...lists,
            items: lists.items.map((list, index) => ({
              list,
              quote: projectPriceQuote(
                quotes[index]!,
                can(scope, CONDITIONS_READ),
              ),
            })),
          };
        },
        { readOnly: true },
      );
    },
  );

  app.get(
    `${articlePricingBase}/history`,
    articlePricingRoute(articlePriceHistoryPage, {
      key: "querystring",
      schema: articlePriceHistoryQuery,
    }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_READ,
        async (tx, scope, { id }) => {
          const { scope: segment, ...query } = articlePriceHistoryQuery.parse(
            req.query,
          );
          if (segment === "conditions") authorize(scope, CONDITIONS_READ);
          const articleId = routeId.parse(id);
          await assertArticlePricingReference(tx, scope, articleId);
          return articlePriceRuleHistory(
            tx,
            scope,
            articleId,
            query,
            segment === "conditions",
          );
        },
        { readOnly: true },
      );
    },
  );
};
