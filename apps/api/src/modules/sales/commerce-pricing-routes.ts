import { z } from "zod";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { assertCommerceApiResource, COMMERCE_PRICING_READ } from "../../platform/api-keys/keys.ts";
import {
  inV1,
  page,
  pageParams,
  V1_PREFIX,
  v1RateLimit,
} from "../../platform/http/v1.ts";
import { DomainError } from "../../shared.ts";
import {
  salesPriceCurrency,
  salesPriceDay,
} from "../../../../../packages/schemas/src/sales-pricing.ts";
import { commercePriceQuoteInput, quoteCommercePrice } from "./price-quote.ts";
import { commercePriceLists } from "./pricing-store.ts";

const base = `${V1_PREFIX}/sales/commerce-pricing`;
const uuid = z.uuid();
const revision = z.strictObject({ id: uuid, version: z.int().positive() });
const validity = z.strictObject({
  validFrom: salesPriceDay,
  validUntil: salesPriceDay.nullable(),
});
const listQuery = z.strictObject({
  on: salesPriceDay,
  currency: salesPriceCurrency,
  limit: z.coerce.number().int().min(1).max(20).optional(),
  cursor: z.string().max(512).optional(),
  channelId: uuid.optional(),
});
const listResponse = z.strictObject({
  on: salesPriceDay,
  items: z.array(
    validity.extend({
      listId: uuid,
      code: z.string(),
      currency: salesPriceCurrency,
      standard: z.boolean(),
      revision,
    }),
  ),
  nextCursor: z.string().nullable(),
});
const quoteStatus = z.enum([
  "unresolved",
  "conflict",
  "not_available",
  "approval_required",
]);
const quoteContext = commercePriceQuoteInput.pick({
  articleId: true,
  listId: true,
  channelId: true,
  currency: true,
  quantity: true,
  on: true,
});
const quoteResponse = z.discriminatedUnion("status", [
  quoteContext.extend({
    status: z.literal("resolved"),
    unit: z.string(),
    unitNet: z.string(),
    source: z.strictObject({
      kind: z.literal("price_book"),
      rule: revision.nullable(),
      list: revision.nullable(),
      derivation: z.array(revision),
    }),
    validity: validity.nullable(),
  }),
  quoteContext.extend({ status: quoteStatus, reason: z.string() }),
]);
const cursorSchema = z.strictObject({
  id: uuid,
  on: salesPriceDay,
  currency: salesPriceCurrency,
});
const json = (schema: z.ZodType, io: "input" | "output" = "output") =>
  z.toJSONSchema(schema, { target: "draft-7", io, unrepresentable: "any" });
const validatorCompiler = () => (value: unknown) => ({ value });
const config = {
  ...v1RateLimit("preview"),
  openApiResponse: "declared",
} as const;

export const commercePricingRoutes: RoutesContribution = ({ app }) => {
  app.get(
    `${base}/lists`,
    {
      config,
      validatorCompiler,
      schema: {
        querystring: json(listQuery, "input"),
        response: { 200: json(listResponse) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inV1(req, COMMERCE_PRICING_READ, async (tx, principal) => {
        const query = listQuery.parse(req.query);
        if (!principal.commerceInstallationId && query.channelId)
          throw new DomainError("SALES_PRICE_CHANNEL_UNAVAILABLE", 404);
        await assertCommerceApiResource(tx, principal, { channelId: query.channelId, capability: "pricing.read" });
        const { limit, after } = pageParams(query, 20);
        let afterId: string | undefined;
        if (after) {
          const cursor = cursorSchema.safeParse(after);
          if (
            !cursor.success ||
            cursor.data.on !== query.on ||
            cursor.data.currency !== query.currency
          )
            throw new DomainError("CURSOR_INVALID", 400);
          afterId = cursor.data.id;
        }
        const rows = await commercePriceLists(tx, principal.scope, {
          on: query.on,
          currency: query.currency,
          ...(afterId && { after: afterId }),
          ids: principal.resourceFilter.salesPriceListIds ?? [],
          limit: limit + 1,
        });
        return {
          on: query.on,
          ...page(
            rows,
            limit,
            (row) => ({
              listId: row.listId,
              code: row.code,
              currency: row.currency,
              standard: row.standard,
              validFrom: row.validFrom,
              validUntil: row.validUntil,
              revision: { id: row.id, version: row.version },
            }),
            ({ listId }) => ({
              id: listId,
              on: query.on,
              currency: query.currency,
            }),
          ),
        };
      });
    },
  );
  app.post(
    `${base}/quote`,
    {
      config,
      bodyLimit: 4096,
      validatorCompiler,
      schema: {
        body: json(commercePriceQuoteInput, "input"),
        response: { 200: json(quoteResponse) },
      },
    },
    (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      return inV1(req, COMMERCE_PRICING_READ, async (tx, principal) => {
        const input = commercePriceQuoteInput.parse(req.body);
        const { unit: _requestedUnit, ...context } = input;
        const result = await quoteCommercePrice(tx, principal, input);
        if (result.status !== "resolved")
          return {
            ...context,
            status: result.status,
            reason:
              result.status === "conflict"
                ? "PRICE_RULE_CONFLICT"
                : result.reason,
          };
        const { snapshot } = result;
        return {
          ...context,
          status: result.status,
          quantity: snapshot.quantity,
          unit: snapshot.unit.code,
          unitNet: result.unitNet,
          source: {
            kind: "price_book",
            rule: snapshot.rule,
            list: snapshot.list,
            derivation:
              ("derivation" in snapshot ? snapshot.derivation : undefined)?.map(
                ({ formula }) => formula,
              ) ?? [],
          },
          validity: result.validity ?? null,
        };
      });
    },
  );
};
