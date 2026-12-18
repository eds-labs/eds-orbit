import type {
  FastifyReply,
  FastifyRequest,
  RouteShorthandOptions,
} from "fastify";
import { z } from "zod";
import {
  salesPriceHistoryQuery,
  salesPriceListInput,
  salesPriceListPage,
  salesPriceListPreview,
  salesPriceListQuery,
  salesPriceListRevision,
  salesPriceRuleBulkInput,
  salesPriceRuleBulkPreview,
  salesPriceRuleBulkPublish,
  salesPriceRuleBulkResult,
  salesPriceRuleColumn,
  salesPriceRuleInput,
  salesPriceRulePage,
  salesPriceRulePreview,
  salesPriceRuleQuery,
  salesPriceRuleRevision,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { inModule } from "./http.ts";
import { requireModule } from "./gate.ts";
import {
  directoryPreferenceSchema,
  readListPreference,
  writeListPreference,
} from "../../platform/modules/record-list-preference.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { userScoped } from "../../platform/tenancy/scope.ts";
import {
  CONDITIONS_READ,
  CONDITIONS_WRITE,
  PRICING_APPROVE,
  PRICING_READ,
  PRICING_WRITE,
} from "./permissions.ts";
import {
  listPriceLists,
  listPriceRules,
  previewPriceList,
  previewPriceRule,
  previewPriceRules,
  priceListHistory,
  priceRuleHistory,
  publishPriceList,
  publishPriceRule,
  publishPriceRules,
} from "./pricing-store.ts";

function openApi(schema: z.ZodType, io: "input" | "output") {
  const { $schema: _version, ...definition } = z.toJSONSchema(schema, {
    target: "draft-7",
    io,
  });
  return definition;
}

function route(
  output: z.ZodType,
  input: { querystring?: z.ZodType; body?: z.ZodType },
): RouteShorthandOptions {
  return {
    ...(input.body ? { bodyLimit: 256 * 1024 } : {}),
    config: {
      openApiResponse: "declared",
      ...(input.body ? { rateLimit: { max: 30, timeWindow: "1 minute" } } : {}),
    },
    schema: {
      ...(input.querystring
        ? { querystring: openApi(input.querystring, "input") }
        : {}),
      ...(input.body ? { body: openApi(input.body, "input") } : {}),
      response: { 200: openApi(output, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

function noStore(reply: FastifyReply) {
  reply.header("Cache-Control", "private, no-store");
}

const routeId = z.uuid().toLowerCase();

export const pricingRoutes: RoutesContribution = ({ app, auth }) => {
  const base = "/api/projects/:projectId/sales/pricing";
  const lists = `${base}/lists`;

  app.get(
    lists,
    route(salesPriceListPage, { querystring: salesPriceListQuery }),
    (req, reply) => {
      noStore(reply);
      return inModule(auth, req, PRICING_READ, (tx, s) =>
        listPriceLists(tx, s, salesPriceListQuery.parse(req.query)),
      );
    },
  );
  app.get(
    `${lists}/:id/history`,
    route(salesPriceListPage, { querystring: salesPriceHistoryQuery }),
    (req, reply) => {
      noStore(reply);
      return inModule(auth, req, PRICING_READ, (tx, s, p) =>
        priceListHistory(
          tx,
          s,
          routeId.parse(p.id),
          salesPriceHistoryQuery.parse(req.query),
        ),
      );
    },
  );
  app.post(
    `${lists}/preview`,
    route(salesPriceListPreview, { body: salesPriceListInput }),
    (req, reply) => {
      noStore(reply);
      return inModule(auth, req, PRICING_WRITE, (tx, s) =>
        previewPriceList(tx, s, salesPriceListInput.parse(req.body)),
      );
    },
  );
  app.post(
    `${lists}/publish`,
    route(salesPriceListRevision, { body: salesPriceListInput }),
    (req, reply) => {
      noStore(reply);
      return inModule(auth, req, PRICING_APPROVE, (tx, s) =>
        publishPriceList(tx, s, salesPriceListInput.parse(req.body)),
      );
    },
  );

  for (const [segment, conditions] of [
    ["rules", false],
    ["conditions", true],
  ] as const) {
    const path = `${base}/${segment}`;
    const read = conditions ? CONDITIONS_READ : PRICING_READ;
    const write = conditions ? CONDITIONS_WRITE : PRICING_WRITE;

    const preference = directoryPreferenceSchema(salesPriceRuleColumn);
    const listId = `sales.pricing.${segment}`;
    async function memberScope(req: FastifyRequest) {
      return scopeFor(
        auth,
        req,
        (req.params as { projectId: string }).projectId,
        read,
      );
    }
    app.get(
      `${path}/list-preference`,
      route(preference, {}),
      async (req, reply) => {
        noStore(reply);
        const s = await memberScope(req);
        return userScoped(s, async (tx) => {
          await requireModule(tx, s);
          return readListPreference(tx, s, listId, preference);
        });
      },
    );
    app.put(
      `${path}/list-preference`,
      route(preference, { body: preference }),
      async (req, reply) => {
        noStore(reply);
        const s = await memberScope(req);
        return userScoped(s, async (tx) => {
          await requireModule(tx, s);
          return writeListPreference(tx, s, listId, preference, req.body);
        });
      },
    );

    app.get(
      path,
      route(salesPriceRulePage, { querystring: salesPriceRuleQuery }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, read, (tx, s) =>
          listPriceRules(
            tx,
            s,
            salesPriceRuleQuery.parse(req.query),
            conditions,
          ),
        );
      },
    );
    app.get(
      `${path}/:id/history`,
      route(salesPriceRulePage, { querystring: salesPriceHistoryQuery }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, read, (tx, s, p) =>
          priceRuleHistory(
            tx,
            s,
            routeId.parse(p.id),
            salesPriceHistoryQuery.parse(req.query),
            conditions,
          ),
        );
      },
    );
    app.post(
      `${path}/preview`,
      route(salesPriceRulePreview, { body: salesPriceRuleInput }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, write, (tx, s) =>
          previewPriceRule(
            tx,
            s,
            salesPriceRuleInput.parse(req.body),
            conditions,
          ),
        );
      },
    );
    app.post(
      `${path}/publish`,
      route(salesPriceRuleRevision, { body: salesPriceRuleInput }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, PRICING_APPROVE, (tx, s) =>
          publishPriceRule(
            tx,
            s,
            salesPriceRuleInput.parse(req.body),
            conditions,
          ),
        );
      },
    );
    app.post(
      `${path}/bulk-preview`,
      route(salesPriceRuleBulkPreview, { body: salesPriceRuleBulkInput }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, write, (tx, s) =>
          previewPriceRules(
            tx,
            s,
            salesPriceRuleBulkInput.parse(req.body).entries,
            conditions,
          ),
        );
      },
    );
    app.post(
      `${path}/bulk-publish`,
      route(salesPriceRuleBulkResult, { body: salesPriceRuleBulkPublish }),
      (req, reply) => {
        noStore(reply);
        return inModule(auth, req, PRICING_APPROVE, (tx, s) => {
          const { entries, previewHash } = salesPriceRuleBulkPublish.parse(
            req.body,
          );
          return publishPriceRules(tx, s, entries, conditions, previewHash);
        });
      },
    );
  }
};
