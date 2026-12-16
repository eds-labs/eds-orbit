import { z } from "zod";
import { representativeAssignmentRevisionView } from "./representatives.ts";

const assigned = representativeAssignmentRevisionView
  .pick({
    representativeId: true,
    revision: true,
    ruleKey: true,
    ruleVersion: true,
  })
  .extend({
    status: z.literal("assigned"),
    assignmentRevisionId: z.uuid(),
    representativeName: z.string().min(1),
  });

/** Private immutable Sales snapshot. Project it only with Representatives read rights. */
export const frozenSalesRepresentativeReference = z.discriminatedUnion(
  "status",
  [
    assigned,
    z.strictObject({ status: z.literal("unassigned") }),
    z.strictObject({ status: z.literal("unavailable") }),
  ],
);

export type FrozenSalesRepresentativeReference = z.infer<
  typeof frozenSalesRepresentativeReference
>;
