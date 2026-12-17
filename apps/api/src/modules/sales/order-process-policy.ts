import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  salesQuantitySnapshot,
  type SalesCurrency,
  type SalesLineMoneyInput,
} from "../../../../../packages/schemas/src/sales-line.ts";
import {
  SALES_PROCESS_PREPAYMENT_REQUIRED,
  type SalesProcessKind,
} from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import { DomainError } from "../../shared.ts";
import { parseAmount } from "../finance/contract.ts";
import { assertOfferReferences } from "../inventory/contract.ts";
import { salesLineTotals } from "./line-amounts.ts";
import type { SaleDestination } from "./operations-context.ts";
import {
  serviceProofTimeUnitCodes,
  serviceProofUnitCode,
} from "./service-proofs.ts";

type ProcessLine = SalesLineMoneyInput & {
  itemId?: string | null;
  articleId?: string | null;
  setSnapshot?: unknown;
  unitSnapshot?: unknown;
  unitCode?: string;
  unit?: string;
};

function serviceUnit(line: ProcessLine) {
  return serviceProofUnitCode(
    { ...line, itemId: line.itemId ?? null, setSnapshot: line.setSnapshot },
    line.unitCode ?? line.unit,
  );
}

function manualService(line: ProcessLine) {
  const unit = serviceUnit(line);
  return Boolean(
    !line.articleId &&
    unit &&
    serviceProofTimeUnitCodes.includes(unit.toLowerCase()),
  );
}

/** Recognize the native service lane for unconfigured projects without inspecting inventory. */
export function baselineDraftProcess(
  lines: ProcessLine[],
): SalesProcessKind | undefined {
  return lines.length > 0 && lines.every(manualService) ? "service" : undefined;
}

/** Profile selection uses the same source capabilities that the existing operations require. */
export async function assertOrderProcessContent(
  tx: DbTx,
  scope: Scope,
  kind: SalesProcessKind,
  document: {
    businessType?: string;
    currency: SalesCurrency;
    destination: SaleDestination | null | undefined;
    lines: ProcessLine[];
  },
) {
  const { businessType, currency, destination, lines } = document;
  if (kind === "prepayment") {
    if (
      businessType !== "B2B" ||
      currency !== "EUR" ||
      destination?.country !== "DE" ||
      destination.kind === "service" ||
      lines.some(
        ({ itemId, articleId, setSnapshot, unitSnapshot, taxBasisPoints }) =>
          taxBasisPoints !== 1900 ||
          (!itemId &&
            !setSnapshot &&
            !(
              articleId &&
              salesQuantitySnapshot.safeParse(unitSnapshot).data
                ?.baseQuantity != null
            )),
      )
    )
      throw new DomainError("SALES_PROCESS_PREPAYMENT_ORDER_INELIGIBLE", 409);
    const gross = parseAmount(
      salesLineTotals({ currency, lines }).totals.gross,
      currency,
    );
    if (gross < parseAmount(SALES_PROCESS_PREPAYMENT_REQUIRED, currency))
      throw new DomainError("SALES_PROCESS_PREPAYMENT_ORDER_INELIGIBLE", 409);
  }
  if (kind === "service") {
    if (
      destination?.kind !== "service" ||
      lines.some((line) =>
        line.articleId ? !serviceUnit(line) : !manualService(line),
      )
    )
      throw new DomainError("SALES_PROCESS_SERVICE_ORDER_INELIGIBLE", 409);
    const references = lines.flatMap(({ articleId }) =>
      articleId ? [{ articleId }] : [],
    );
    const types = await assertOfferReferences(tx, scope, references, "accept");
    if (types.some((type) => type !== "service"))
      throw new DomainError("SALES_PROCESS_SERVICE_ORDER_INELIGIBLE", 409);
  }
}

export async function assertDraftOrderProcessProfile(
  tx: DbTx,
  scope: Scope,
  snapshot: SalesOrderDraftSnapshot,
  kind: SalesProcessKind,
) {
  if (kind !== "prepayment" && kind !== "service") return;
  const profile =
    kind === "prepayment"
      ? await tx.salesCustomerProfile.findFirst({
          where: {
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            id: snapshot.customerId,
          },
          select: { defaultBusinessType: true },
        })
      : null;
  await assertOrderProcessContent(tx, scope, kind, {
    businessType: profile ? (profile.defaultBusinessType ?? "B2B") : undefined,
    currency: snapshot.currency,
    destination: {
      kind: kind === "service" ? "service" : "delivery",
      country: snapshot.address.countryCode,
    },
    lines: snapshot.lines,
  });
}
