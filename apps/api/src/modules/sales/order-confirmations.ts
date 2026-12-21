import { salesOrderCustomerReferences } from "../../../../../packages/schemas/src/sales-order-customer-references.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  compareSalesQuantities,
  normalizeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  issueSalesOrderConfirmationInput,
  salesOrderConfirmationIssuer,
  salesOrderConfirmationListQuery,
  salesOrderConfirmationSnapshot,
  type SalesOrderConfirmation,
  type SalesOrderConfirmationIssuers,
  type SalesOrderConfirmationList,
} from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import { audit, DomainError } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import { requireModule } from "./gate.ts";
import { salesLineTotals } from "./line-amounts.ts";
import { orderSource } from "./operations-context.ts";
import { orderConfirmationPdf } from "./pdf.ts";
import { offerSnapshot } from "./service.ts";
import { storedSalesUnitSnapshot } from "./set-fulfilment.ts";

const itemSelect = {
  id: true,
  orderId: true,
  number: true,
  orderRevision: true,
  issuedAt: true,
} as const;

const confirmationSelect = {
  ...itemSelect,
  issuerReleaseId: true,
  sha256: true,
  snapshot: true,
} as const;

type ConfirmationRow = Prisma.SalesOrderConfirmationGetPayload<{
  select: typeof confirmationSelect;
}>;

function tenant({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId };
}

function item(row: Pick<ConfirmationRow, keyof typeof itemSelect>) {
  return { ...row, issuedAt: row.issuedAt.toISOString() };
}

function detail({
  snapshot,
  issuerReleaseId,
  sha256,
  ...row
}: ConfirmationRow): SalesOrderConfirmation {
  const parsed = salesOrderConfirmationSnapshot.safeParse(snapshot);
  if (!parsed.success)
    throw new DomainError("ORDER_CONFIRMATION_SNAPSHOT_INVALID", 409);
  return { ...item(row), issuerReleaseId, sha256, snapshot: parsed.data };
}

function checksum(pdf: Uint8Array) {
  return createHash("sha256").update(pdf).digest("hex");
}

export async function listConfirmationIssuers(
  tx: DbTx,
  s: Scope,
): Promise<SalesOrderConfirmationIssuers> {
  await requireModule(tx, s);
  const rows = await tx.financeIssuerRelease.findMany({
    where: tenant(s),
    select: { id: true, snapshot: true, createdAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100,
  });
  return {
    items: rows.flatMap(({ id, snapshot, createdAt }) => {
      const release = salesOrderConfirmationIssuer.safeParse(snapshot);
      return release.success
        ? [
            {
              id,
              legalName: release.data.legalName,
              releasedAt: createdAt.toISOString(),
            },
          ]
        : [];
    }),
  };
}

export async function listOrderConfirmations(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
): Promise<SalesOrderConfirmationList> {
  await requireModule(tx, s);
  const scope = tenant(s);
  if (
    !(await tx.financeSaleOrder.findFirst({
      where: { ...scope, id: orderId },
      select: { id: true },
    }))
  )
    throw new DomainError("NOT_FOUND", 404);

  const { q, sort, direction, page, pageSize } =
    salesOrderConfirmationListQuery.parse(raw);
  const where: Prisma.SalesOrderConfirmationWhereInput = {
    ...scope,
    orderId,
    ...(q
      ? {
          number: {
            contains: q.replace(/[\\%_]/gu, "\\$&"),
            mode: "insensitive",
          },
        }
      : {}),
  };
  const total = await tx.salesOrderConfirmation.count({ where });
  const rows = await tx.salesOrderConfirmation.findMany({
    where,
    select: itemSelect,
    orderBy: [{ [sort]: direction }, { id: "asc" }],
    take: pageSize,
    skip: (page - 1) * pageSize,
  });
  return { items: rows.map(item), total, page, pageSize };
}

export async function readOrderConfirmation(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = await tx.salesOrderConfirmation.findFirst({
    where: { ...tenant(s), id },
    select: confirmationSelect,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return detail(row);
}

export async function readOrderConfirmationPdf(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = await tx.salesOrderConfirmation.findFirst({
    where: { ...tenant(s), id },
    select: { number: true, pdf: true, sha256: true },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (checksum(row.pdf) !== row.sha256)
    throw new DomainError("ORDER_CONFIRMATION_INTEGRITY_FAILED", 409);
  return { ...row, pdf: Buffer.from(row.pdf) };
}

type OrderDocument = ReturnType<typeof offerSnapshot.parse>;

/** Reconcile original releases against the stable operational rows. */
async function originalConfirmationLines(
  tx: DbTx,
  s: Scope,
  orderId: string,
  directRelease: boolean,
  document: OrderDocument,
) {
  const scope = tenant(s);
  const committed = await tx.financeSaleLine.findMany({
    where: { ...scope, orderId },
    orderBy: { position: "asc" },
  });
  if (committed.length !== document.lines.length)
    throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);

  const explicitRevision = directRelease || document.amounts !== undefined;
  return committed.map((line, index) => {
    const sourceLine = document.lines[index]!;
    const attachedLineId = line.sourceDraftLineId ?? line.sourceOfferLineId;
    const storedUnit = storedSalesUnitSnapshot(line);
    if (
      line.position !== index ||
      (attachedLineId && attachedLineId !== sourceLine.id?.toLowerCase()) ||
      line.taxBasisPoints !== sourceLine.taxBasisPoints ||
      compareSalesQuantities(line.quantity, sourceLine.quantity) !== 0 ||
      (explicitRevision &&
        (line.description !== sourceLine.description ||
          line.articleName !== (sourceLine.articleName ?? null) ||
          line.salesDescription !== (sourceLine.salesDescription ?? null) ||
          !isDeepStrictEqual(storedUnit, sourceLine.unitSnapshot ?? null)))
    )
      throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);
    const unitSnapshot = sourceLine.unitSnapshot ?? storedUnit;
    const unitCode =
      unitSnapshot?.unitCode ?? sourceLine.unitCode ?? sourceLine.unit;
    const sourceLineId = attachedLineId ?? sourceLine.id;
    const articleName = sourceLine.articleName ?? line.articleName;
    const salesDescription =
      sourceLine.salesDescription === undefined
        ? line.salesDescription
        : sourceLine.salesDescription;
    return {
      lineId: line.id,
      ...(sourceLineId && { sourceLineId }),
      description: sourceLine.description,
      ...(articleName && { articleName }),
      ...(salesDescription !== undefined && { salesDescription }),
      quantity: normalizeSalesQuantity(line.quantity),
      ...(unitCode && { unitCode }),
      ...(unitSnapshot && { unitSnapshot }),
      unitNet: formatMicros(
        parseAmount(line.unitNet, document.currency),
        document.currency,
      ),
      taxBasisPoints: line.taxBasisPoints,
    };
  });
}

/** A revised release already contains the commercial position identity and values. */
function revisedConfirmationLines(document: OrderDocument, lineIds: string[]) {
  if (lineIds.length !== document.lines.length)
    throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);
  return document.lines.map((line, index) => {
    const unitCode = line.unitSnapshot?.unitCode ?? line.unitCode ?? line.unit;
    return {
      lineId: lineIds[index]!,
      ...(line.id && { sourceLineId: line.id }),
      description: line.description,
      ...(line.articleName && { articleName: line.articleName }),
      ...(line.salesDescription !== undefined && {
        salesDescription: line.salesDescription,
      }),
      quantity: normalizeSalesQuantity(line.quantity),
      ...(unitCode && { unitCode }),
      ...(line.unitSnapshot && { unitSnapshot: line.unitSnapshot }),
      unitNet: formatMicros(
        parseAmount(line.effectiveUnitNet ?? line.unitNet, document.currency),
        document.currency,
      ),
      taxBasisPoints: line.taxBasisPoints,
    };
  });
}

/** The route owns the scoped project transaction and its advisory lock. */
export async function issueOrderConfirmation(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const input = issueSalesOrderConfirmationInput.parse(raw);
  const scope = tenant(s);
  const order = await tx.financeSaleOrder.findFirst({
    where: { ...scope, id: orderId },
    select: {
      id: true,
      offerId: true,
      externalKey: true,
      customerReferences: true,
      releaseVersion: true,
      releaseSnapshot: true,
      releaseCompanyId: true,
      status: true,
      noChargeReplacement: true,
    },
  });
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (order.noChargeReplacement)
    throw new DomainError("SALES_REPLACEMENT_ORDER_IMMUTABLE", 409);
  if (
    order.status === "draft" ||
    (!order.offerId && order.releaseVersion === null)
  )
    throw new DomainError("SALES_ORDER_DRAFT_NOT_RELEASED", 409);

  const previous = await tx.salesOrderConfirmation.findFirst({
    where: { ...scope, orderId, orderRevision: input.expectedRevision },
    select: confirmationSelect,
  });
  if (previous) {
    if (previous.issuerReleaseId !== input.issuerReleaseId)
      throw new DomainError("RETRY_CONFLICT", 409);
    return detail(previous);
  }
  const source = await orderSource(tx, s, order);
  const { orderRevision } = source;
  if (orderRevision !== input.expectedRevision)
    throw new DomainError("ORDER_VERSION_CONFLICT", 409);

  const issuerRelease = await tx.financeIssuerRelease.findFirst({
    where: { ...scope, id: input.issuerReleaseId },
    select: { id: true, snapshot: true },
  });
  if (!issuerRelease) throw new DomainError("NOT_FOUND", 404);
  const issuer = salesOrderConfirmationIssuer.safeParse(issuerRelease.snapshot);
  if (!issuer.success) throw new DomainError("ISSUER_INCOMPLETE", 409);

  if (source.lineIds?.length === 0)
    throw new DomainError("ORDER_CONFIRMATION_NO_EFFECTIVE_LINES", 409);
  const original = offerSnapshot.safeParse(source.snapshot);
  if (!original.success)
    throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);
  const document = original.data;
  const lines = source.lineIds
    ? revisedConfirmationLines(document, source.lineIds)
    : await originalConfirmationLines(
        tx,
        s,
        orderId,
        order.releaseVersion !== null,
        document,
      );

  // Current documents carry AP03 results. Only older snapshots need the same
  // calculation applied to the already fixed unit prices on the order lines.
  const amounts =
    document.amounts ?? salesLineTotals({ currency: document.currency, lines });
  if (
    amounts.currency !== document.currency ||
    amounts.lines.length !== lines.length ||
    lines.some(
      (line, index) => line.unitNet !== amounts.lines[index]?.effectiveUnitNet,
    )
  )
    throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);
  const totals = ({ net, tax, gross }: typeof amounts.totals) => ({
    net,
    tax,
    gross,
  });
  const issuedAt = new Date();
  const prefix = `AB-${issuedAt.getUTCFullYear()}-`;
  const sequence =
    1 +
    (await tx.salesOrderConfirmation.count({
      where: { ...scope, number: { startsWith: prefix } },
    }));
  const number = prefix + String(sequence).padStart(6, "0");
  const parsed = salesOrderConfirmationSnapshot.safeParse({
    schemaVersion: 1,
    number,
    orderId,
    orderReference: order.externalKey,
    customerReferences: document.customerReferences ??
      salesOrderCustomerReferences.safeParse(order.customerReferences).data,
    orderRevision,
    issuedAt: issuedAt.toISOString(),
    issuer: issuer.data,
    recipient: document.recipient,
    currency: document.currency,
    contentLanguage: document.contentLanguage,
    businessType: document.businessType,
    sourceOffer: source.offer ?? undefined,
    documentAddresses: document.documentAddresses,
    paymentConditions: document.paymentConditions,
    deliveryTerms: source.deliveryDetails?.deliveryTerms ?? undefined,
    shippingMethod: source.deliveryDetails?.shippingMethod?.name,
    destination: document.destination,
    lines: lines.map((line, index) => ({
      ...line,
      ...totals(amounts.lines[index]!),
      discountBasisPoints: document.lines[index]?.discountBasisPoints,
    })),
    totals: totals(amounts.totals),
  });
  if (!parsed.success)
    throw new DomainError("ORDER_CONFIRMATION_SOURCE_INVALID", 409);
  const snapshot = parsed.data;
  let pdf: Buffer;
  try {
    pdf = orderConfirmationPdf(snapshot);
  } catch (error) {
    if (error instanceof Error && error.message === "PDF_CHARACTER_UNSUPPORTED")
      throw new DomainError(
        "ORDER_CONFIRMATION_PDF_CHARACTER_UNSUPPORTED",
        422,
      );
    throw error;
  }

  const created = await tx.salesOrderConfirmation.create({
    data: {
      ...ids(s),
      orderId,
      orderRevision,
      issuerReleaseId: issuerRelease.id,
      number,
      issuedAt,
      issuedBy: s.userId,
      snapshot: json(snapshot),
      pdf: Uint8Array.from(pdf),
      sha256: checksum(pdf),
    },
    select: confirmationSelect,
  });
  await audit(tx, s, "sales.order_confirmation.issued", created.id, {
    orderId,
    orderRevision,
    issuerReleaseId: issuerRelease.id,
  });
  return detail(created);
}
