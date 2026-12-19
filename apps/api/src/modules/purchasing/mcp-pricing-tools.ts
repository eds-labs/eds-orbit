import { z } from "zod";
import {
  comparisonFailure,
  priceComparisonQuery,
  priceComparisonView,
} from "../../../../../packages/schemas/src/purchasing-comparison.ts";
import { PURCHASING_PRICES_READ_SCOPE } from "../../platform/mcp/scopes.ts";
import { readOperation } from "../../platform/tasks/operation-tools.ts";
import { PRICE_READ } from "./permissions.ts";
import { currentComparableCosts } from "./price-comparison.ts";

const uuid = z.uuid().toLowerCase();
const inputSchema = priceComparisonQuery
  .pick({
    asOf: true,
    currency: true,
    quantity: true,
    referenceUnitCode: true,
  })
  .extend({ articleId: uuid })
  .strict();
const quote = priceComparisonView.shape.items.element.shape.quote
  .unwrap()
  .omit({ priceList: true })
  .strip();
const source = z
  .strictObject({
    sourceId: uuid,
    supplierId: uuid,
    quote: quote.nullable(),
  })
  .strip();
const tool = readOperation({
  module: "purchasing",
  feature: "purchasing",
  permission: PRICE_READ,
  assistant: false,
  mcpProjectRequired: true,
  mcpScopes: [PURCHASING_PRICES_READ_SCOPE],
  name: "purchasing_article_cost_compare",
  description:
    "Returns the preferred and least-cost eligible supplier prices for a project article at a quantity, currency, unit and date, including applied tiers and discounts. Supplier contact, stock, agreement and document data are excluded.",
  input: inputSchema,
  output: inputSchema.omit({ referenceUnitCode: true }).extend({
    referenceUnitCode: z.string().max(32),
    preferred: source
      .extend({ unavailable: z.array(comparisonFailure) })
      .nullable(),
    cheapest: source.extend({ quote }).nullable(),
  }),
  async run(tx, scope, raw) {
    const { articleId, ...input } = inputSchema.parse(raw);
    const result = await currentComparableCosts(tx, scope, articleId, input);
    return { articleId, ...input, ...result };
  },
});

export const purchasingPricingReadTools = [
  { ...tool, mcpParameters: inputSchema },
];
