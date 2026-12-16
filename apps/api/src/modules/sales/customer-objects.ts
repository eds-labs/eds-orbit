import type { CustomerObjectProvider } from "../../platform/modules/customer-objects.ts";
import { DomainError } from "../../shared.ts";
const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
import { offerSnapshot, acceptOffer } from "./service.ts";
import { offerLifecycleStatus, offerScope } from "./offer-lifecycle.ts";

const publishedOffer = {
  OR: [{ managedLifecycle: false }, { releasedAt: { not: null } }],
} as const;
export const offerProvider: CustomerObjectProvider = {
  kind: "offer",
  async resolve(tx, s, companyId, id, grantorId) {
    const offer =
      (await tx.financeSaleOffer.findFirst({
        where: { ...offerScope(s), id, companyId, OR: [...publishedOffer.OR] },
      })) ?? missing();
    const snapshot = offerSnapshot.parse(offer.snapshot);
    const newer = await tx.financeSaleOffer.count({
      where: {
        ...offerScope(s),
        externalKey: offer.externalKey,
        revision: { gt: offer.revision },
      },
    });
    const status = offerLifecycleStatus(offer, newer > 0);
    return {
      kind: "offer" as const,
      title: offer.externalKey,
      version: offer.revision,
      current: status === "released" || (newer === 0 && status === "accepted"),
      acceptedAt: offer.acceptedAt,
      currency: snapshot.currency,
      ...(snapshot.contentLanguage
        ? { contentLanguage: snapshot.contentLanguage }
        : {}),
      recipient: snapshot.recipient,
      lines: snapshot.lines.map(
        ({
          description,
          articleName,
          salesDescription,
          quantity,
          unitSnapshot,
          unit,
          unitNet,
          effectiveUnitNet,
          taxBasisPoints,
        }) => ({
          description,
          ...(articleName ? { articleName, salesDescription } : {}),
          quantity,
          ...((unitSnapshot?.unitCode ?? unit) && {
            unit: unitSnapshot?.unitCode ?? unit,
          }),
          unitNet: effectiveUnitNet ?? unitNet,
          taxBasisPoints,
        }),
      ),
    };
  },
  async list(tx, s) {
    return (
      await tx.financeSaleOffer.findMany({
        where: { ...offerScope(s), OR: [...publishedOffer.OR] },
        take: 200,
      })
    ).map((o) => ({
      kind: "offer",
      id: o.id,
      companyId: o.companyId,
      title: `${o.externalKey} · V${o.revision}`,
    }));
  },
  async accept(tx, scope, id) {
    try {
      return await acceptOffer(tx, scope, id, { confirmed: true });
    } catch (error) {
      // Buyers get the refusal without the project's internal source references.
      if (
        error instanceof DomainError &&
        ["PRODUCT_OPERATION_BLOCKED", "PRODUCT_OPERATION_INCOMPLETE"].includes(
          error.code,
        )
      )
        throw new DomainError(error.code, error.status);
      throw error;
    }
  },
};
