import { z } from "zod";

export const salesContextQuery = z.object({
  includeDirectory: z.enum(["true", "false"]).default("true"),
});

export const offerContextView = z.object({
  companies: z.array(z.object({ id: z.uuid(), name: z.string() })),
  customers: z.array(
    z.object({
      customerId: z.uuid(),
      companyId: z.uuid().nullable(),
      name: z.string(),
      number: z.int(),
      formattedNumber: z.string().nullable(),
    }),
  ),
  categories: z.array(
    z.object({ id: z.uuid(), name: z.string(), kind: z.string() }),
  ),
  settings: z.object({
    currencies: z.array(z.string()),
    currencyDecimals: z.object({}).catchall(z.int()),
  }),
});

export type OfferContext = z.output<typeof offerContextView>;
