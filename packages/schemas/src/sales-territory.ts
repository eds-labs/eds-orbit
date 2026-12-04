import { z } from "zod";

export const territoryCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/);
const name = z.string().trim().min(1).max(100);

export const salesTerritory = z.strictObject({
  id: z.uuid(),
  code: territoryCode,
  name,
  active: z.boolean(),
  version: z.int().positive(),
});
export const salesTerritoryCreate = z.strictObject({
  code: territoryCode,
  name,
});
export const salesTerritoryUpdate = z.strictObject({
  version: salesTerritory.shape.version,
  name,
  active: z.boolean(),
});
export const salesTerritoryQuery = z
  .strictObject({
    q: z.string().trim().max(100).default(""),
    active: z.enum(["true", "false"]).optional(),
    afterName: name.optional(),
    afterId: z.uuid().optional(),
  })
  .refine(({ afterName, afterId }) => Boolean(afterName) === Boolean(afterId));
export const salesTerritoryList = z.strictObject({
  items: z.array(salesTerritory).max(50),
  next: z.strictObject({ name, id: z.uuid() }).nullable(),
});

export type SalesTerritory = z.output<typeof salesTerritory>;
export type SalesTerritoryList = z.output<typeof salesTerritoryList>;
