import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";

type LifecycleFacts = {
  managedLifecycle: boolean;
  releasedAt: Date | null;
  acceptedAt: Date | null;
  rejectedAt: Date | null;
  validThrough: Date | null;
};

export const offerPhaseConfirmation = z.strictObject({
  confirmed: z.literal(true),
});

export function offerIsExpired(
  offer: { validThrough: Date | null },
  now = new Date(),
) {
  return (
    offer.validThrough !== null &&
    offer.validThrough.toISOString().slice(0, 10) <
      now.toISOString().slice(0, 10)
  );
}

export function offerLifecycleStatus(
  offer: LifecycleFacts,
  hasNewer: boolean,
  now = new Date(),
) {
  if (offer.acceptedAt) return "accepted";
  if (offer.rejectedAt) return "rejected";
  if (hasNewer) return "superseded";
  if (offer.managedLifecycle && !offer.releasedAt) return "draft";
  if (offerIsExpired(offer, now)) return "expired";
  return "released";
}

export function offerScope(s: Scope) {
  return { workspaceId: s.workspaceId, projectId: s.projectId };
}

export async function assertCurrentOffer(
  tx: DbTx,
  s: Scope,
  offer: { externalKey: string; revision: number },
) {
  const successor = await tx.financeSaleOffer.findFirst({
    where: {
      ...offerScope(s),
      externalKey: offer.externalKey,
      revision: { gt: offer.revision },
    },
    select: { id: true },
  });
  if (successor) throw new DomainError("OFFER_SUPERSEDED", 409);
}

export const privateOfferFields = {
  requestHash: true,
  setSnapshots: true,
} as const;
