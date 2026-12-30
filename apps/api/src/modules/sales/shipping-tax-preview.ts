import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import type {
  SalesFreightPrice,
  SalesFreightTax,
} from "../../../../../packages/schemas/src/sales-shipping-tax.ts";
import { assertModuleEnabled } from "../../platform/modules/enforcement.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError } from "../../shared.ts";
import { assertOfferReferences } from "../inventory/contract.ts";
import { READ } from "./permissions.ts";
import { previewDocumentTax } from "./document-tax.ts";

/** Project a Sales-owned, read-authorized draft into the existing tax preview. */
export async function previewDraftShippingTax(
  tx: DbTx,
  scope: Scope,
  input: {
    orderId: string;
    methodId: string;
    price: SalesFreightPrice;
    country: string | null;
  },
): Promise<SalesFreightTax> {
  const tenant = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const membership = await actorScope(
    tenant.workspaceId,
    tenant.projectId,
    scope.userId,
  );
  if (!membership) throw new DomainError("NOT_FOUND", 404);
  const sales = moduleScope(membership, "sales");
  authorize(sales, READ);
  await assertModuleEnabled(tx, sales, "sales");

  const row = await tx.financeSaleOrder.findFirst({
    where: {
      ...tenant,
      id: input.orderId,
      draftCanceledAt: null,
      releaseVersion: null,
    },
    select: { draftSnapshot: true },
  });
  const draft = salesOrderDraftSnapshot.safeParse(row?.draftSnapshot);
  if (!draft.success) throw new DomainError("NOT_FOUND", 404);
  const { address, terms, lines, customerId, currency } = draft.data;
  const destination =
    typeof terms?.shippingAddress === "object" && terms.shippingAddress
      ? terms.shippingAddress
      : address;
  const review = {
    price: input.price,
    status: "review",
    reason: "TAX_EVIDENCE_REQUIRED",
    groups: [],
  } as const;

  if (
    currency !== input.price.currency ||
    destination.countryCode !== input.country
  )
    return { ...review, groups: [] };
  const refs = lines.flatMap<
    { id: string; itemId: string } | { id: string; articleId: string }
  >(({ id, itemId, articleId }) =>
    itemId ? [{ id, itemId }] : articleId ? [{ id, articleId }] : [],
  );
  const types = await assertOfferReferences(tx, sales, refs, "accept");
  const eligible = new Set(
    refs
      .filter(
        (_, index) => types[index] === "stock" || types[index] === "bundle",
      )
      .map(({ id }) => id),
  );
  const goods = lines.filter(({ id }) => eligible.has(id));
  if (!goods.length) return { ...review, groups: [] };

  try {
    const preview = await previewDocumentTax(tx, sales, {
      reference: { customerId },
      destination: { country: destination.countryCode, kind: "delivery" },
      shippingMethodId: input.methodId,
      lines: goods.map(({ id, articleId, itemId, taxBasisPoints }) => ({
        id,
        taxBasisPoints,
        ...(articleId && { articleId }),
        ...(itemId && { itemId }),
      })),
      freight: {
        ...input.price,
        goods: goods.map(({ id, unitNet, quantity, discountBasisPoints }) => ({
          lineId: id,
          unitNet,
          quantity,
          discountBasisPoints,
        })),
      },
    });
    return preview.freight ?? { ...review, groups: [] };
  } catch (error) {
    if (error instanceof DomainError && [409, 422].includes(error.status))
      return { ...review, groups: [] };
    throw error;
  }
}
