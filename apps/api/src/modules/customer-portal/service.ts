import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import {
  portalInviteInput,
  portalGrantInput,
} from "../../../../../packages/schemas/src/customer-shipping.ts";
import { audit, DomainError } from "../../shared.ts";
import { ids } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  companyReference,
  contactReference,
  portalContacts,
} from "../crm/contract.ts";
import {
  customerObjectProvider,
  customerObjectTargets,
} from "../../platform/modules/customer-objects.ts";
import { requireModule } from "./gate.ts";

const missing = (): never => {
  throw new DomainError("NOT_FOUND", 404);
};
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function requirePortal(tx: DbTx, s: Scope) {
  if (loadConfig().ORBIT_CUSTOMER_PORTAL !== "true")
    throw new DomainError("CUSTOMER_PORTAL_DISABLED", 404);
  await requireModule(tx, s);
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
  const contact = await contactReference(tx, s, i.contactId);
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
  for (const kind of ["document", "offer", "shipment", "return"] as const) {
    const id = g[binding[kind]];
    if (id) {
      const provider = await customerObjectProvider(tx, s, kind);
      return provider.resolve(tx, s, companyId, id, g.createdBy);
    }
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
  await (
    await customerObjectProvider(tx, s, i.kind)
  ).assertGrantable?.(tx, s, i.objectId);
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
      if (
        !(e instanceof DomainError) ||
        (![403, 404].includes(e.status) &&
          e.code !== "MODULE_DEPENDENCY_DISABLED")
      )
        throw e;
    }
  }
  const company = await companyReference(tx, s, members[0]!.companyId);
  return { company: company.name, items };
}
export async function acceptCustomerOffer(tx: DbTx, s: Scope, id: string) {
  const { grant, item } = await authorizedGrant(tx, s, id);
  if (!grant.canDecide || !grant.offerId || item.kind !== "offer")
    throw new DomainError("FORBIDDEN", 403);
  if (!item.current) throw new DomainError("OFFER_SUPERSEDED", 409);
  const provider = await customerObjectProvider(tx, s, "offer");
  if (!provider.accept) throw new DomainError("FORBIDDEN", 403);
  await provider.accept(tx, s, grant.offerId);
  return customerItem(tx, s, id);
}
export async function portalManagement(tx: DbTx, s: Scope) {
  owner(s);
  await requirePortal(tx, s);
  const where = { projectId: s.projectId };
  const [members, grants, contacts, targets] = await Promise.all([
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
    portalContacts(tx, s),
    customerObjectTargets(tx, s),
  ]);
  return { members, grants, contacts, targets };
}
