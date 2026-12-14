import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesDiscountApprovalView,
  type SalesDiscountSource,
} from "../../../../../packages/schemas/src/sales-discount-approval.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import {
  readSalesDiscountApprovalForSource,
  readSalesDiscountRule,
} from "./discount-approvals.ts";
import { WRITE } from "./permissions.ts";
import { hash } from "../../shared.ts";

export type SalesDiscountSourceBinding = {
  source: SalesDiscountSource;
  reference: string;
  customerName?: string;
  commercialHash: string;
  lines: Array<{
    position: number;
    lineId?: string;
    description: string;
    discountBasisPoints: number;
  }>;
};

type CommercialDiscountLine = {
  id?: string;
  description: string;
  discountBasisPoints?: number;
};

function manualDiscountLines(lines: readonly CommercialDiscountLine[]) {
  return lines.flatMap(({ id, description, discountBasisPoints }, index) =>
    discountBasisPoints
      ? [
          {
            position: index + 1,
            ...(id && { lineId: id }),
            description,
            discountBasisPoints,
          },
        ]
      : [],
  );
}

/** A record keeps its saved identity while the full native command is reviewed separately. */
export async function projectSalesDiscountDemand(
  tx: DbTx,
  scope: Scope,
  source: SalesDiscountSource,
  lines: readonly CommercialDiscountLine[],
) {
  const discounted = manualDiscountLines(lines);
  if (!discounted.length) return undefined;
  const existing = await readSalesDiscountApprovalForSource(tx, scope, source);
  if (existing) return existing;
  const rule = await readSalesDiscountRule(tx, scope);
  const threshold = rule.thresholdBasisPoints;
  if (threshold === null) return undefined;
  const affected = discounted.filter(
    ({ discountBasisPoints }) => discountBasisPoints > threshold,
  );
  if (!affected.length) return undefined;
  return salesDiscountApprovalView.parse({
    status: "required",
    selector: source,
    thresholdBasisPoints: threshold,
    ruleVersion: rule.version,
    lines: affected,
    canRequest: can(scope, WRITE),
    request: null,
  });
}

export function bindSalesDiscountSource(
  scope: Scope,
  source: SalesDiscountSource,
  evidence: {
    reference: string;
    customerName?: string;
    material: unknown;
    lines: readonly CommercialDiscountLine[];
  },
): SalesDiscountSourceBinding {
  const { reference, customerName, material, lines } = evidence;
  return {
    source,
    reference,
    ...(customerName && { customerName }),
    commercialHash: hash({
      workspaceId: scope.workspaceId,
      projectId: scope.projectId,
      source,
      material,
    }),
    lines: manualDiscountLines(lines),
  };
}

export function projectDraftDiscountDemand(
  tx: DbTx,
  scope: Scope,
  order: { id: string; version: number; immediateSale: boolean },
  lines: readonly CommercialDiscountLine[],
) {
  const source = { id: order.id, version: order.version };
  return projectSalesDiscountDemand(
    tx,
    scope,
    order.immediateSale
      ? {
          ...source,
          kind: "immediate_sale",
          soldOn: new Date().toISOString().slice(0, 10),
        }
      : { ...source, kind: "draft_release" },
    lines,
  );
}

/** Resolve source facts again as the requesting Sales member before deciding or executing. */
export async function readSalesDiscountSource(
  tx: DbTx,
  scope: Scope,
  source: SalesDiscountSource,
) {
  // Native release writers share this binding contract, so resolve them after module initialization.
  if (source.kind === "offer_order") {
    const { readOfferDiscountSource } = await import("./service.ts");
    return readOfferDiscountSource(tx, scope, source);
  }
  const { readDraftDiscountSource } = await import("./release-order.ts");
  return readDraftDiscountSource(tx, scope, source);
}
