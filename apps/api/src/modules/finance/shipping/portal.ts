import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../../packages/schemas/src/index.ts";
import { loadConfig } from "../../../../../../packages/config/src/index.ts";
import {
  portalInviteInput,
  portalGrantInput,
} from "../../../../../../packages/schemas/src/customer-shipping.ts";
import { audit, DomainError } from "../../../shared.ts";
import { ids, acceptOffer, offerSnapshot } from "../sales/service.ts";
import { requireFinance } from "../gate.ts";

const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function requirePortal(tx: DbTx, s: Scope) {
  if (loadConfig().ORBIT_CUSTOMER_PORTAL !== "true")
    throw new DomainError("CUSTOMER_PORTAL_DISABLED", 404);
  await requireFinance(tx, s);
}
function owner(s: Scope) {
  if (s.role !== "owner") throw new DomainError("FORBIDDEN", 403);
}
export async function inviteCustomer(tx: DbTx, s: Scope, raw: unknown) {
  owner(s);
  await requirePortal(tx, s);
  const i = portalInviteInput.parse(raw),
    expiresAt = new Date(i.expiresAt);
  if (
    expiresAt <= new Date() ||
    expiresAt.getTime() > Date.now() + 30 * 86400000
  )
    throw new DomainError("INVITE_EXPIRY_INVALID", 422);
  const contact =
    (await tx.crmContact.findFirst({
      where: { projectId: s.projectId, id: i.contactId },
    })) ?? missing();
  const token = randomBytes(32).toString("base64url");
  const row = await tx.customerPortalMember.create({
    data: {
      ...ids(s),
      contactId: contact.id,
      companyId: contact.companyId,
      email: contact.email.toLowerCase(),
      tokenHash: digest(token),
      expiresAt,
      createdBy: s.userId,
    },
  });
  await audit(tx, s, "customer_portal.invited", row.id, {
    companyId: row.companyId,
  });
  return {
    id: row.id,
    companyId: row.companyId,
    expiresAt,
    href: `/customer/${s.projectId}#invite=${token}`,
  };
}
/** Token possession authorizes account creation only for this pending invite. */
export async function pendingInviteEmail(tx: DbTx, s: Scope, token: string) {
  await requirePortal(tx, s);
  const row = await tx.customerPortalMember.findFirst({
    where: {
      projectId: s.projectId,
      tokenHash: digest(token),
      revokedAt: null,
      redeemedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  return row?.email ?? missing();
}

export async function redeemInvite(
  tx: DbTx,
  s: Scope,
  email: string,
  raw: unknown,
) {
  await requirePortal(tx, s);
  const { token } = z
    .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
    .strict()
    .parse(raw);
  const row = await tx.customerPortalMember.findFirst({
    where: {
      projectId: s.projectId,
      tokenHash: digest(token),
      revokedAt: null,
      redeemedAt: null,
      expiresAt: { gt: new Date() },
    },
  });
  if (!row || row.email !== email.toLowerCase()) missing();
  const sameCompany = await tx.customerPortalMember.findFirst({
    where: {
      projectId: s.projectId,
      userId: s.userId,
      revokedAt: null,
      companyId: { not: row!.companyId },
    },
  });
  if (sameCompany) throw new DomainError("CUSTOMER_IDENTITY_CONFLICT", 409);
  await tx.customerPortalMember.update({
    where: { id: row!.id },
    data: { userId: s.userId, redeemedAt: new Date() },
  });
  await audit(tx, s, "customer_portal.invite_redeemed", row!.id, {});
  return { redeemed: true };
}
export async function revokeMember(tx: DbTx, s: Scope, id: string) {
  owner(s);
  const row =
    (await tx.customerPortalMember.findFirst({
      where: { projectId: s.projectId, id },
    })) ?? missing();
  if (!row.revokedAt) {
    await tx.customerPortalMember.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
    await audit(tx, s, "customer_portal.member_revoked", id, {});
  }
  return { revoked: true };
}
const binding = {
  document: "documentVersionId",
  offer: "offerId",
  shipment: "shipmentId",
  return: "returnCaseId",
} as const;
type Kind = keyof typeof binding;
type Grant = Awaited<
  ReturnType<DbTx["customerPortalGrant"]["findFirstOrThrow"]>
>;
async function source(
  tx: DbTx,
  s: Scope,
  companyId: string,
  g: Pick<
    Grant,
    | "documentVersionId"
    | "offerId"
    | "shipmentId"
    | "returnCaseId"
    | "createdBy"
  >,
) {
  if (g.documentVersionId) {
    const v =
      (await tx.clientDocumentVersion.findFirst({
        where: {
          projectId: s.projectId,
          id: g.documentVersionId,
          released: true,
        },
      })) ?? missing();
    const d =
      (await tx.clientDocument.findFirst({
        where: {
          projectId: s.projectId,
          id: v.documentId,
          companyId,
          OR: [
            { readerIds: { isEmpty: true } },
            { readerIds: { has: g.createdBy } },
          ],
        },
      })) ?? missing();
    const f =
      (await tx.file.findFirst({
        where: { projectId: s.projectId, id: v.fileId, deletedAt: null },
      })) ?? missing();
    return {
      kind: "document" as const,
      title: d.title,
      version: v.number,
      fileId: f.id,
      sha256: f.sha256,
    };
  }
  if (g.offerId) {
    const offer =
      (await tx.financeSaleOffer.findFirst({
        where: { projectId: s.projectId, id: g.offerId, companyId },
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
      recipient: snapshot.recipient,
      lines: snapshot.lines.map(
        ({ description, quantity, unitNet, taxBasisPoints }) => ({
          description,
          quantity,
          unitNet,
          taxBasisPoints,
        }),
      ),
    };
  }
  if (g.shipmentId) {
    const row =
      (await tx.financeShipment.findFirst({
        where: { projectId: s.projectId, id: g.shipmentId, companyId },
      })) ?? missing();
    const delivery =
      (await tx.financeDelivery.findFirst({
        where: { projectId: s.projectId, id: row.deliveryId },
      })) ?? missing();
    const order =
      (await tx.financeSaleOrder.findFirst({
        where: { projectId: s.projectId, id: delivery.orderId },
      })) ?? missing();
    const events = await tx.financeTrackingEvent.findMany({
      where: { projectId: s.projectId, shipmentId: row.id, notified: true },
      orderBy: { occurredAt: "desc" },
      take: 100,
    });
    return {
      kind: "shipment" as const,
      title: order.externalKey,
      status: row.status,
      trackingNumber: row.trackingNumber,
      returnShipment: !!row.originShipmentId,
      events: events.map((e) => ({
        id: e.id,
        state: e.state,
        at: e.occurredAt,
      })),
    };
  }
  if (g.returnCaseId) {
    const row =
      (await tx.financeReturnCase.findFirst({
        where: { projectId: s.projectId, id: g.returnCaseId, companyId },
      })) ?? missing();
    return {
      kind: "return" as const,
      title: row.externalKey,
      status: row.state,
      message: row.customerMessage,
    };
  }
  return missing();
}
export async function grantCustomerObject(tx: DbTx, s: Scope, raw: unknown) {
  owner(s);
  await requirePortal(tx, s);
  const i = portalGrantInput.parse(raw);
  if (i.canDecide && i.kind !== "offer")
    throw new DomainError("GRANT_ACTION_INVALID", 422);
  const member =
    (await tx.customerPortalMember.findFirst({
      where: { projectId: s.projectId, id: i.memberId, revokedAt: null },
    })) ?? missing();
  const target = {
    documentVersionId: null,
    offerId: null,
    shipmentId: null,
    returnCaseId: null,
    [binding[i.kind]]: i.objectId,
  };
  await source(tx, s, member.companyId, { ...target, createdBy: s.userId });
  if (i.kind === "document") {
    const v =
      (await tx.clientDocumentVersion.findFirst({
        where: { projectId: s.projectId, id: i.objectId },
      })) ?? missing();
    const d = await tx.clientDocument.findFirst({
      where: { projectId: s.projectId, id: v.documentId, createdBy: s.userId },
    });
    if (!d) throw new DomainError("DOCUMENT_OWNER_REQUIRED", 403);
  }
  const old = await tx.customerPortalGrant.findFirst({
    where: {
      projectId: s.projectId,
      memberId: member.id,
      [binding[i.kind]]: i.objectId,
    },
  });
  if (old) {
    if (old.revokedAt || old.canDecide !== i.canDecide)
      throw new DomainError("GRANT_ALREADY_EXISTS", 409);
    return { id: old.id };
  }
  const row = await tx.customerPortalGrant.create({
    data: {
      ...ids(s),
      ...target,
      memberId: member.id,
      canDecide: i.canDecide,
      createdBy: s.userId,
    },
  });
  await audit(tx, s, "customer_portal.object_released", row.id, {
    kind: i.kind,
    objectId: i.objectId,
  });
  return { id: row.id };
}
export async function revokeGrant(tx: DbTx, s: Scope, id: string) {
  owner(s);
  const row =
    (await tx.customerPortalGrant.findFirst({
      where: { projectId: s.projectId, id },
    })) ?? missing();
  if (!row.revokedAt) {
    await tx.customerPortalGrant.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
    await audit(tx, s, "customer_portal.object_revoked", id, {});
  }
  return { revoked: true };
}
export async function authorizedGrant(tx: DbTx, s: Scope, id: string) {
  await requirePortal(tx, s);
  const grant =
    (await tx.customerPortalGrant.findFirst({
      where: { projectId: s.projectId, id, revokedAt: null },
    })) ?? missing();
  const member =
    (await tx.customerPortalMember.findFirst({
      where: {
        projectId: s.projectId,
        id: grant.memberId,
        userId: s.userId,
        redeemedAt: { not: null },
        revokedAt: null,
      },
    })) ?? missing();
  const item = await source(tx, s, member.companyId, grant);
  return { grant, item };
}
export async function customerItem(tx: DbTx, s: Scope, id: string) {
  const { grant, item } = await authorizedGrant(tx, s, id);
  const { fileId: _privateFileId, ...view } = { fileId: undefined, ...item };
  return { ...view, id: grant.id, canDecide: grant.canDecide };
}
export async function customerOverview(tx: DbTx, s: Scope) {
  await requirePortal(tx, s);
  const members = await tx.customerPortalMember.findMany({
    where: {
      projectId: s.projectId,
      userId: s.userId,
      redeemedAt: { not: null },
      revokedAt: null,
    },
  });
  if (!members.length) missing();
  const grants = await tx.customerPortalGrant.findMany({
    where: {
      projectId: s.projectId,
      memberId: { in: members.map((m) => m.id) },
      revokedAt: null,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const items = [];
  for (const g of grants) {
    try {
      items.push(await customerItem(tx, s, g.id));
    } catch (e) {
      if (!(e instanceof DomainError) || e.status !== 404) throw e;
    }
  }
  const company =
    (await tx.crmCompany.findFirst({
      where: { projectId: s.projectId, id: members[0]!.companyId },
    })) ?? missing();
  return { company: company.name, items };
}
export async function acceptCustomerOffer(tx: DbTx, s: Scope, id: string) {
  const { grant, item } = await authorizedGrant(tx, s, id);
  if (!grant.canDecide || !grant.offerId || item.kind !== "offer")
    throw new DomainError("FORBIDDEN", 403);
  if (!item.current) throw new DomainError("OFFER_SUPERSEDED", 409);
  await acceptOffer(tx, s, grant.offerId);
  return customerItem(tx, s, id);
}
export async function portalManagement(tx: DbTx, s: Scope) {
  owner(s);
  await requirePortal(tx, s);
  const where = { projectId: s.projectId };
  const [members, grants, contacts, documents, offers, shipments, returns] =
    await Promise.all([
      tx.customerPortalMember.findMany({
        where,
        select: {
          id: true,
          companyId: true,
          email: true,
          expiresAt: true,
          redeemedAt: true,
          revokedAt: true,
        },
        take: 200,
      }),
      tx.customerPortalGrant.findMany({ where, take: 500 }),
      tx.crmContact.findMany({ where, take: 500 }),
      tx.clientDocument.findMany({
        where: {
          ...where,
          createdBy: s.userId,
          OR: [
            { readerIds: { isEmpty: true } },
            { readerIds: { has: s.userId } },
          ],
        },
        take: 200,
      }),
      tx.financeSaleOffer.findMany({
        where,
        select: {
          id: true,
          companyId: true,
          externalKey: true,
          revision: true,
        },
        take: 200,
      }),
      tx.financeShipment.findMany({
        where,
        select: { id: true, companyId: true, externalKey: true },
        take: 200,
      }),
      tx.financeReturnCase.findMany({
        where,
        select: { id: true, companyId: true, externalKey: true },
        take: 200,
      }),
    ]);
  const versions = await tx.clientDocumentVersion.findMany({
    where: {
      ...where,
      released: true,
      documentId: { in: documents.map((d) => d.id) },
    },
    take: 500,
  });
  return {
    members,
    grants,
    contacts,
    targets: [
      ...versions.map((v) => ({
        kind: "document" as Kind,
        id: v.id,
        companyId: documents.find((d) => d.id === v.documentId)!.companyId,
        title: `${documents.find((d) => d.id === v.documentId)!.title} · V${v.number}`,
      })),
      ...offers.map((o) => ({
        kind: "offer" as Kind,
        id: o.id,
        companyId: o.companyId,
        title: `${o.externalKey} · V${o.revision}`,
      })),
      ...shipments.map((o) => ({
        kind: "shipment" as Kind,
        id: o.id,
        companyId: o.companyId,
        title: o.externalKey,
      })),
      ...returns.map((o) => ({
        kind: "return" as Kind,
        id: o.id,
        companyId: o.companyId,
        title: o.externalKey,
      })),
    ],
  };
}
