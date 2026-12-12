import type { CustomerObjectProvider } from "../../platform/modules/customer-objects.ts";
import { DomainError } from "../../shared.ts";
const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
import { offerSnapshot, acceptOffer } from "./service.ts";
export const offerProvider: CustomerObjectProvider = {
  kind: "offer",
  async resolve(tx, s, companyId, id, grantorId) {
    const offer =
      (await tx.financeSaleOffer.findFirst({
        where: { projectId: s.projectId, id: id, companyId },
      })) ?? missing();
    const snapshot = offerSnapshot.parse(offer.snapshot);
    const newer = await tx.financeSaleOffer.count({
      where: {
        projectId: s.projectId,
        externalKey: offer.externalKey,
        revision: { gt: offer.revision },
      },
    });
    return {
      kind: "offer" as const,
      title: offer.externalKey,
      version: offer.revision,
      current: newer === 0,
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
        where: { projectId: s.projectId },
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
      return await acceptOffer(tx, scope, id);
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
