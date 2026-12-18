import { Prisma } from "../../../../../packages/db/src/index.ts";

/** Reconstruct the technical alias retained by native orders after release. */
export const releasedOrderLegacyDraftReference = Prisma.sql`
  CASE WHEN sale.status <> 'draft' AND sale."offerId" IS NULL
    AND (sale."draftReference" IS NOT NULL OR sale."draftRequestId" IS NOT NULL)
    AND NOT sale."noChargeReplacement"
  THEN 'DRAFT-' || upper(sale.id::text) END
`;
