import { z } from "zod";
import type { RouteShorthandOptions } from "fastify";
import {
  salesPricingDraftHistoryQuery,
  salesPricingDraftInput,
  salesPricingDraftKind,
  salesPricingDraftPage,
  salesPricingDraftQuery,
  salesPricingDraftRevision,
  type SalesPricingDraftKind,
} from "../../../../../packages/schemas/src/sales-pricing-drafts.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { inModule } from "./http.ts";
import { withPricingDraftLabels } from "./pricing-draft-labels.ts";
import {
  CONDITIONS_READ,
  CONDITIONS_WRITE,
  PRICING_READ,
  PRICING_WRITE,
} from "./permissions.ts";
import {
  findPricingDraft,
  listPricingDrafts,
  pricingDraftHistory,
  savePricingDraft,
} from "./pricing-draft-store.ts";

const base = "/api/projects/:projectId/sales/pricing/drafts";
const id = z.uuid().toLowerCase();
const readOnly = { readOnly: true } as const;

function confidential(kind: SalesPricingDraftKind) {
  return (
    kind === "customerDiscountGroup" ||
    kind === "customerDiscountMembership" ||
    kind === "matrix"
  );
}

function kindsVisibleTo(scope: Parameters<typeof can>[0]) {
  return salesPricingDraftKind.options.filter(
    (kind) => !confidential(kind) || can(scope, CONDITIONS_READ),
  );
}

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _version, ...definition } = z.toJSONSchema(value, {
    target: "draft-7",
    io,
  });
  return definition;
}

function route(
  output: z.ZodType,
  input: { query?: z.ZodType; body?: z.ZodType },
): RouteShorthandOptions {
  return {
    ...(input.body ? { bodyLimit: 16 * 1024 } : {}),
    config: {
      openApiResponse: "declared",
      ...(input.body ? { rateLimit: { max: 30, timeWindow: "1 minute" } } : {}),
    },
    schema: {
      ...(input.query ? { querystring: schema(input.query, "input") } : {}),
      ...(input.body ? { body: schema(input.body, "input") } : {}),
      response: { 200: schema(output, "output") },
    },
    validatorCompiler: () => (value) => ({ value }),
  };
}

export const pricingDraftRoutes: RoutesContribution = ({ app, auth }) => {
  app.get(
    base,
    route(salesPricingDraftPage, { query: salesPricingDraftQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_READ,
        async (tx, s) => {
          const query = salesPricingDraftQuery.parse(req.query);
          if (query.kind && confidential(query.kind))
            authorize(s, CONDITIONS_READ);
          const kinds = query.kind ? [query.kind] : kindsVisibleTo(s);
          return withPricingDraftLabels(
            tx,
            s,
            await listPricingDrafts(tx, s, query, kinds),
          );
        },
        readOnly,
      );
    },
  );

  app.get(
    `${base}/:id/history`,
    route(salesPricingDraftPage, { query: salesPricingDraftHistoryQuery }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(
        auth,
        req,
        PRICING_READ,
        async (tx, s, params) => {
          const draftId = id.parse(params.id);
          const current = await findPricingDraft(
            tx,
            s,
            draftId,
            kindsVisibleTo(s),
          );
          if (!current) throw new DomainError("NOT_FOUND", 404);
          const page = await pricingDraftHistory(
            tx,
            s,
            draftId,
            salesPricingDraftHistoryQuery.parse(req.query),
          );
          return withPricingDraftLabels(tx, s, page);
        },
        readOnly,
      );
    },
  );

  app.post(
    base,
    route(salesPricingDraftRevision, { body: salesPricingDraftInput }),
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inModule(auth, req, PRICING_WRITE, (tx, s) => {
        const input = salesPricingDraftInput.parse(req.body);
        if (confidential(input.value.kind)) authorize(s, CONDITIONS_WRITE);
        return savePricingDraft(tx, s, input);
      });
    },
  );
};
