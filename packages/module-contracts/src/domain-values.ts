import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Scope } from "../../schemas/src/index.ts";
import type { Prisma } from "../../db/src/index.ts";
/** Tenant-scoped record primitives shared by public domain contracts. */
export const ids = (s: Scope) => ({
  id: randomUUID(),
  workspaceId: s.workspaceId,
  projectId: s.projectId,
});
export const json = (v: unknown) => v as Prisma.InputJsonValue;
export const day = z.iso.date();
export const text = z.string().trim().min(1).max(500);
export const key = z.string().trim().min(1).max(160);
export const qty = z.number().int().positive().max(1_000_000);

export const allocationSchema = z
  .array(
    z
      .object({
        costCenterId: z.uuid(),
        bp: z.number().int().min(0).max(10_000),
      })
      .strict(),
  )
  .min(1)
  .max(50)
  .refine(
    (parts) => parts.reduce((sum, part) => sum + part.bp, 0) === 10_000,
    "Allocation must sum to 10000 basis points",
  )
  .refine(
    (parts) => new Set(parts.map((p) => p.costCenterId)).size === parts.length,
    "Cost centers must be unique",
  );
