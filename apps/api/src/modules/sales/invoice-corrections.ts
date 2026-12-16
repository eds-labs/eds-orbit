import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  addSalesQuantities,
  compareSalesQuantities,
  salesQuantityDecimal,
  subtractSalesQuantities,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceCorrectionContext,
  salesInvoiceCorrectionInput,
  salesInvoiceCorrectionLine,
  salesInvoiceCorrectionPreview,
  salesInvoiceCorrectionPreviewInput,
  salesInvoiceCorrectionView,
} from "../../../../../packages/schemas/src/sales-invoice-correction.ts";
import {
  salesCurrencies,
  salesLineQuantity,
  salesLineTax as taxRate,
  salesQuantitySnapshot,
} from "../../../../../packages/schemas/src/sales-line.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  assertSalesInvoiceCorrectionRead,
  canPostIssuedDocument,
  hasGenericCustomerReplacementFinanceConflict,
  parseAmount,
  postSalesInvoiceCorrection,
  readSalesInvoiceCorrectionTarget,
  readSalesRefundProgress,
} from "../finance/contract.ts";
import { hasExclusiveCustomerReplacement } from "../logistics/contract.ts";
import { requireModule } from "./gate.ts";
import { hasAppliedInvoiceAdvance } from "./invoice-advances.ts";
import { publishRepresentativeInvoiceEvent } from "./representative-events.ts";
import { salesLineNet, salesLineTax } from "./line-amounts.ts";

const uuid = z.uuid().toLowerCase();
const amount = z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/u);
const originalHeader = z.object({
  issueDate: z.iso.date(),
  currency: salesCurrencies,
});
const originalSnapshot = originalHeader.extend({
  deliveryId: uuid.optional(),
  serviceProof: z.object({ id: uuid }).optional(),
  total: amount,
  lines: z
    .array(
      z.object({
        positionId: uuid.optional(),
        lineId: uuid,
        orderId: uuid.optional(),
        orderRevision: z.int().positive().nullable().optional(),
        deliveryId: uuid.optional(),
        serviceProofId: uuid.optional(),
        description: z.string().min(1),
        quantity: salesLineQuantity,
        unitCode: z.string().nullish(),
        unitSnapshot: salesQuantitySnapshot.optional(),
        unitNet: z.string().trim().min(1),
        amount,
        tax: amount,
        taxBasisPoints: taxRate,
        categoryId: uuid.nullish(),
      }),
    )
    .min(1)
    .max(100),
});

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const sourceUnverified = () =>
  new DomainError("SALES_INVOICE_CORRECTION_SOURCE_UNVERIFIED", 409);
const exceedsOriginal = () =>
  new DomainError("SALES_INVOICE_CORRECTION_EXCEEDS_ORIGINAL", 409);

const correctionSelect = {
  id: true,
  originalInvoiceId: true,
  requestHash: true,
  number: true,
  kind: true,
  taxTreatment: true,
  reason: true,
  issueDate: true,
  currency: true,
  lines: true,
  netMicros: true,
  taxMicros: true,
  appliedCreditInvoiceId: true,
  customerCreditInvoiceId: true,
  appliedAmountMicros: true,
  customerCreditAmountMicros: true,
  createdAt: true,
} as const;

// Durable lines also retain their source references. The public view uses only
// the approved correction projection.
const correctionLines = z.array(z.object(salesInvoiceCorrectionLine.shape));

type Proposal = z.output<typeof salesInvoiceCorrectionPreviewInput>;
type Correction = z.output<typeof salesInvoiceCorrectionView>;
type Target = Awaited<ReturnType<typeof readSalesInvoiceCorrectionTarget>>;
type CorrectionRow = NonNullable<Awaited<ReturnType<typeof readReplay>>>;

async function requireCorrectionAccess(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  if (!(await canPostIssuedDocument(tx, s)))
    throw new DomainError("FORBIDDEN", 403);
}

async function originalInvoice(tx: DbTx, s: Scope, id: string) {
  const invoice = await tx.financeIssuedInvoice.findFirst({
    where: { ...tenant(s), id },
    select: { id: true, invoiceId: true, snapshot: true, sha256: true },
  });
  if (!invoice) throw new DomainError("NOT_FOUND", 404);
  return invoice;
}

function view(row: CorrectionRow): Correction {
  return salesInvoiceCorrectionView.parse({
    id: row.id,
    originalInvoiceId: row.originalInvoiceId,
    number: row.number,
    kind: row.kind,
    taxTreatment: row.taxTreatment,
    reason: row.reason,
    issueDate: row.issueDate.toISOString().slice(0, 10),
    currency: row.currency,
    lines: correctionLines.parse(row.lines),
    netMicros: row.netMicros.toString(),
    taxMicros: row.taxMicros.toString(),
    totalMicros: (row.netMicros + row.taxMicros).toString(),
    appliedCreditInvoiceId: row.appliedCreditInvoiceId,
    customerCreditInvoiceId: row.customerCreditInvoiceId,
    appliedAmountMicros: row.appliedAmountMicros.toString(),
    customerCreditAmountMicros: row.customerCreditAmountMicros.toString(),
    createdAt: row.createdAt.toISOString(),
  });
}

async function readReplay(tx: DbTx, s: Scope, requestId: string) {
  return tx.salesInvoiceCorrection.findFirst({
    where: { ...tenant(s), requestId },
    select: correctionSelect,
  });
}

function sumCorrected(corrections: readonly Correction[]) {
  const result = new Map<
    string,
    { quantity: string; net: bigint; tax: bigint }
  >();
  for (const correction of corrections) {
    for (const line of correction.lines) {
      const previous = result.get(line.positionId) ?? {
        quantity: "0",
        net: 0n,
        tax: 0n,
      };
      result.set(line.positionId, {
        quantity: salesQuantityDecimal(
          addSalesQuantities(previous.quantity, line.quantity ?? "0"),
        ),
        net: previous.net + BigInt(line.netMicros),
        tax: previous.tax + BigInt(line.taxMicros),
      });
    }
  }
  return result;
}

const allocationSelect = {
  id: true,
  invoiceLineId: true,
  orderId: true,
  orderLineId: true,
  orderRevision: true,
  deliveryId: true,
  serviceProofId: true,
  unitCode: true,
  quantity: true,
  amount: true,
  tax: true,
} as const;

async function sourceAllocations(tx: DbTx, s: Scope, invoiceId: string) {
  const where = { ...tenant(s), invoiceId };
  const [finding, allocations] = await Promise.all([
    tx.salesInvoiceSourceFinding.findFirst({
      where,
      select: { invoiceId: true },
    }),
    tx.salesInvoiceAllocation.findMany({ where, select: allocationSelect }),
  ]);
  if (finding || !allocations.length) throw sourceUnverified();
  return allocations;
}

async function verifiedPositions(
  tx: DbTx,
  s: Scope,
  invoice: Awaited<ReturnType<typeof originalInvoice>>,
  target: Target,
  corrections: readonly Correction[],
) {
  const parsed = originalSnapshot.safeParse(invoice.snapshot);
  if (!parsed.success || target.financeInvoiceId !== invoice.invoiceId)
    throw sourceUnverified();
  const attributed = new Map(
    corrections.flatMap(({ appliedCreditInvoiceId, appliedAmountMicros }) =>
      appliedCreditInvoiceId
        ? [[appliedCreditInvoiceId, appliedAmountMicros] as const]
        : [],
    ),
  );
  if (
    target.appliedCredits.length !== attributed.size ||
    target.appliedCredits.some(
      (credit) => attributed.get(credit.id) !== credit.totalMicros.toString(),
    )
  )
    throw new DomainError("SALES_CORRECTION_FINANCE_UNATTRIBUTED_CREDIT", 409);
  const original = parsed.data;
  if (target.currency !== original.currency) throw sourceUnverified();
  const allocations = await sourceAllocations(tx, s, invoice.id);
  const byPosition = new Map(allocations.map((a) => [a.invoiceLineId, a]));
  const outputIds = new Set(
    original.lines.map((line) => line.positionId ?? line.lineId),
  );
  if (
    outputIds.size !== original.lines.length ||
    byPosition.size !== allocations.length ||
    byPosition.size !== outputIds.size
  )
    throw sourceUnverified();

  const corrected = sumCorrected(corrections);
  let gross = 0n;
  let nextFinancePosition = 0;
  const lines = original.lines.flatMap((line) => {
    const positionId = line.positionId ?? line.lineId;
    const source = byPosition.get(positionId);
    const deliveryId = line.deliveryId ?? original.deliveryId ?? null;
    const serviceProofId =
      line.serviceProofId ?? original.serviceProof?.id ?? null;
    const quantity = salesQuantityDecimal(line.quantity);
    const unitCode = line.unitCode ?? line.unitSnapshot?.unitCode;
    if (
      !source ||
      (!deliveryId && !serviceProofId) ||
      source.orderLineId !== line.lineId ||
      (line.orderId && source.orderId !== line.orderId) ||
      (line.orderRevision !== undefined &&
        source.orderRevision !== line.orderRevision) ||
      source.deliveryId !== deliveryId ||
      source.serviceProofId !== serviceProofId ||
      (unitCode && source.unitCode !== unitCode) ||
      compareSalesQuantities(source.quantity, quantity) !== 0
    )
      throw sourceUnverified();

    const netMicros = parseAmount(line.amount, original.currency);
    const taxMicros = parseAmount(line.tax, original.currency);
    const unitNet = parseAmount(line.unitNet, original.currency);
    if (
      parseAmount(source.amount, original.currency) !== netMicros ||
      parseAmount(source.tax, original.currency) !== taxMicros ||
      salesLineNet(original.currency, unitNet, quantity) !== netMicros ||
      salesLineTax(netMicros, line.taxBasisPoints, original.currency) !==
        taxMicros
    )
      throw sourceUnverified();
    const previous = corrected.get(positionId) ?? {
      quantity: "0",
      net: 0n,
      tax: 0n,
    };
    if (
      compareSalesQuantities(previous.quantity, quantity) > 0 ||
      previous.net > netMicros ||
      previous.tax > taxMicros
    )
      throw sourceUnverified();
    gross += netMicros + taxMicros;
    if (netMicros + taxMicros === 0n) return [];

    // Handoff preserves billable lines in the frozen document order. Compare
    // contents before using a Finance category supplied at a later handoff.
    const originalPosition = nextFinancePosition++;
    const booked = target.lines[originalPosition];
    if (
      !booked ||
      booked.description !== line.description.trim() ||
      booked.netMicros !== netMicros ||
      booked.taxMicros !== taxMicros
    )
      throw sourceUnverified();

    return [
      {
        positionId,
        description: line.description,
        unitCode: unitCode ?? source.unitCode ?? undefined,
        unitNet,
        taxBasisPoints: line.taxBasisPoints,
        netMicros,
        taxMicros,
        previous,
        availableQuantity: salesQuantityDecimal(
          subtractSalesQuantities(quantity, previous.quantity),
        ),
        availableNetMicros: netMicros - previous.net,
        originalPosition,
        categoryId: booked.categoryId,
        postingAvailable:
          booked.postingAvailable &&
          (!line.categoryId || booked.categoryId === line.categoryId),
        source: {
          allocationId: source.id,
          orderId: source.orderId,
          orderLineId: source.orderLineId,
          orderRevision: source.orderRevision,
          deliveryId: source.deliveryId,
          serviceProofId: source.serviceProofId,
        },
      },
    ];
  });
  if (
    !lines.length ||
    nextFinancePosition !== target.lines.length ||
    gross !== parseAmount(original.total, original.currency)
  )
    throw sourceUnverified();
  return lines;
}

async function correctionsFor(tx: DbTx, s: Scope, originalInvoiceId: string) {
  return (
    await tx.salesInvoiceCorrection.findMany({
      where: { ...tenant(s), originalInvoiceId },
      select: correctionSelect,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    })
  ).map(view);
}

export async function canCombineCustomerReplacement(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  return canPostIssuedDocument(tx, s);
}

/** Internal resolution check for a Logistics action authorized by Sales. */
export async function readCustomerReplacementFinancialState(
  tx: DbTx,
  s: Scope,
  input: {
    deliveryId: string;
    lineId: string;
    resolution: "replacement_only" | "replacement_and_correction";
  },
) {
  await requireModule(tx, s);
  if (
    input.resolution === "replacement_and_correction" &&
    !(await canCombineCustomerReplacement(tx, s))
  )
    throw new DomainError("FORBIDDEN", 403);
  const [exact, generic] = await Promise.all([
    tx.$queryRaw<{ found: boolean }[]>`
      SELECT EXISTS (
        SELECT 1
        FROM "SalesInvoiceAllocation" AS allocation
        JOIN "SalesInvoiceCorrection" AS correction
          ON correction."workspaceId" = allocation."workspaceId"
          AND correction."projectId" = allocation."projectId"
          AND correction."originalInvoiceId" = allocation."invoiceId"
        WHERE allocation."workspaceId" = ${s.workspaceId}::uuid
          AND allocation."projectId" = ${s.projectId}::uuid
          AND allocation."deliveryId" = ${input.deliveryId}::uuid
          AND allocation."orderLineId" = ${input.lineId}::uuid
          AND correction.lines @> jsonb_build_array(
            jsonb_build_object('allocationId', allocation.id::text)
          )
      ) AS found
    `,
    hasGenericCustomerReplacementFinanceConflict(tx, s, input),
  ]);
  return exact[0]!.found || generic;
}

async function replacementRestrictedPositions(
  tx: DbTx,
  s: Scope,
  positions: Awaited<ReturnType<typeof verifiedPositions>>,
) {
  const restricted = await hasExclusiveCustomerReplacement(
    tx,
    s,
    positions.flatMap(({ source }) =>
      source.deliveryId
        ? [{ deliveryId: source.deliveryId, lineId: source.orderLineId }]
        : [],
    ),
  );
  const restrictedSources = new Set(
    restricted.map(
      ({ originalDeliveryId, originalOrderLineId }) =>
        `${originalDeliveryId}:${originalOrderLineId}`,
    ),
  );
  return new Set(
    positions
      .filter(({ source }) => restrictedSources.has(`${source.deliveryId}:${source.orderLineId}`))
      .map(({ positionId }) => positionId),
  );
}

function isUnavailable(error: unknown) {
  return (
    error instanceof DomainError &&
    [
      "SALES_CORRECTION_FINANCE_UNAVAILABLE",
      "FINANCE_INVOICE_POSTING_INVALID",
      "SALES_INVOICE_CORRECTION_SOURCE_UNVERIFIED",
      "SALES_CORRECTION_FINANCE_UNATTRIBUTED_CREDIT",
    ].includes(error.code)
  );
}

export async function readSalesInvoiceCorrections(
  tx: DbTx,
  s: Scope,
  id: string,
) {
  const originalInvoiceId = id.toLowerCase();
  await requireModule(tx, s);
  await assertSalesInvoiceCorrectionRead(tx, s);
  const invoice = await originalInvoice(tx, s, originalInvoiceId);
  const header = originalHeader.safeParse(invoice.snapshot);
  if (!header.success) throw sourceUnverified();
  const corrections = await correctionsFor(tx, s, originalInvoiceId);
  const refunds = await readSalesRefundProgress(
    tx,
    s,
    corrections.flatMap(({ customerCreditInvoiceId }) =>
      customerCreditInvoiceId ? [customerCreditInvoiceId] : [],
    ),
  );
  const context = {
    originalInvoiceId,
    ...header.data,
    canBook: false,
    lines: [],
    corrections: corrections.map((correction) => ({
      ...correction,
      refunds: correction.customerCreditInvoiceId
        ? refunds.get(correction.customerCreditInvoiceId)
        : undefined,
    })),
  };
  if (!invoice.invoiceId || hasAppliedInvoiceAdvance(invoice.snapshot))
    return salesInvoiceCorrectionContext.parse(context);
  try {
    const target = await readSalesInvoiceCorrectionTarget(
      tx,
      s,
      originalInvoiceId,
    );
    const positions = await verifiedPositions(tx, s, invoice, target, corrections);
    const restricted = await replacementRestrictedPositions(tx, s, positions);
    const lines = positions.filter(({ positionId }) => !restricted.has(positionId));
    return salesInvoiceCorrectionContext.parse({
      ...context,
      canBook: !!lines.length && (await canPostIssuedDocument(tx, s)),
      lines: lines.map((row) => ({
        positionId: row.positionId,
        description: row.description,
        unitCode: row.unitCode,
        availableQuantity: row.availableQuantity,
        availableNetMicros: row.availableNetMicros.toString(),
      })),
    });
  } catch (error) {
    if (isUnavailable(error))
      return salesInvoiceCorrectionContext.parse(context);
    throw error;
  }
}

async function prepare(
  tx: DbTx,
  s: Scope,
  originalInvoiceId: string,
  proposal: Proposal,
) {
  const invoice = await originalInvoice(tx, s, originalInvoiceId);
  const header = originalHeader.safeParse(invoice.snapshot);
  if (!header.success) throw sourceUnverified();
  if (hasAppliedInvoiceAdvance(invoice.snapshot))
    throw new DomainError("SALES_ADVANCE_INVOICE_CORRECTION_REQUIRED", 409);
  const { currency, issueDate: originalDate } = header.data;
  if (
    proposal.issueDate < originalDate ||
    proposal.issueDate > new Date().toISOString().slice(0, 10)
  )
    throw new DomainError("SALES_INVOICE_CORRECTION_DATE_INVALID", 422);
  if (!invoice.invoiceId)
    throw new DomainError("SALES_CORRECTION_FINANCE_UNAVAILABLE", 409);
  const target = await readSalesInvoiceCorrectionTarget(
    tx,
    s,
    originalInvoiceId,
  );
  if (proposal.issueDate < target.earliestCorrectionDate)
    throw new DomainError("SALES_INVOICE_CORRECTION_DATE_INVALID", 422);
  const corrections = await correctionsFor(tx, s, originalInvoiceId);
  const positions = await verifiedPositions(
    tx,
    s,
    invoice,
    target,
    corrections,
  );
  const lineById = new Map(positions.map((line) => [line.positionId, line]));
  const restricted = await replacementRestrictedPositions(tx, s, positions);
  if (
    new Set(proposal.lines.map(({ positionId }) => positionId.toLowerCase()))
      .size !== proposal.lines.length
  )
    throw new DomainError("SALES_INVOICE_CORRECTION_POSITIONS_INVALID", 422);
  const lines = proposal.lines.map((line) => {
    const position = lineById.get(line.positionId.toLowerCase());
    if (!position)
      throw new DomainError("SALES_INVOICE_CORRECTION_POSITIONS_INVALID", 422);
    if (restricted.has(position.positionId))
      throw new DomainError("RETURN_REPLACEMENT_CORRECTION_CONFLICT", 409);
    if (!position.postingAvailable || !position.categoryId)
      throw new DomainError("SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE", 409);

    let net: bigint;
    let quantity: string | undefined;
    if ("quantity" in line) {
      quantity = salesQuantityDecimal(line.quantity);
      if (
        compareSalesQuantities(quantity, "0") <= 0 ||
        compareSalesQuantities(quantity, position.availableQuantity) > 0
      )
        throw exceedsOriginal();
      // Carry quantity rounding forward, so partitioning a position cannot
      // change the original line total or consume the same quantity twice.
      const cumulative = addSalesQuantities(
        position.previous.quantity,
        quantity,
      );
      net =
        salesLineNet(currency, position.unitNet, cumulative) -
        salesLineNet(currency, position.unitNet, position.previous.quantity);
    } else {
      net = parseAmount(line.netAmount, currency);
    }

    if (net > position.availableNetMicros) throw exceedsOriginal();
    if (net <= 0n)
      throw new DomainError("SALES_INVOICE_CORRECTION_AMOUNT_INVALID", 422);

    // Tax follows the original rate and the same rounding checkpoint across
    // quantity and value adjustments. A full correction exactly matches the
    // frozen tax even when a partial correction produced a rounding tie.
    const tax =
      salesLineTax(
        position.previous.net + net,
        position.taxBasisPoints,
        currency,
      ) - position.previous.tax;
    if (tax < 0n || tax + position.previous.tax > position.taxMicros)
      throw exceedsOriginal();

    const projection = {
      positionId: position.positionId,
      description: position.description,
      ...(quantity !== undefined && { quantity }),
      ...(position.unitCode && { unitCode: position.unitCode }),
      netMicros: net.toString(),
      taxMicros: tax.toString(),
    };
    return {
      projection,
      evidence: {
        ...projection,
        ...position.source,
        taxBasisPoints: position.taxBasisPoints,
      },
      finance: {
        originalPosition: position.originalPosition,
        description: position.description,
        categoryId: position.categoryId,
        netMicros: net,
        taxMicros: tax,
      },
    };
  });

  const net = lines.reduce((sum, line) => sum + line.finance.netMicros, 0n);
  const tax = lines.reduce((sum, line) => sum + line.finance.taxMicros, 0n);
  lines.sort((a, b) => a.finance.originalPosition - b.finance.originalPosition);
  const review = {
    kind: proposal.kind,
    issueDate: proposal.issueDate,
    currency,
    lines: lines.map(({ projection }) => projection),
    netMicros: net.toString(),
    taxMicros: tax.toString(),
    totalMicros: (net + tax).toString(),
  };
  const approvalHash = hash({
    operation: "sales.invoice_correction.preview",
    ...tenant(s),
    actor: s.userId,
    originalInvoiceId,
    originalPdfHash: invoice.sha256,
    financeInvoiceId: target.financeInvoiceId,
    openAmountMicros: target.openAmountMicros.toString(),
    positions: lines.map(({ evidence, finance }) => ({
      sourceAllocationId: evidence.allocationId,
      originalFinancePosition: finance.originalPosition,
      categoryId: finance.categoryId,
    })),
    previous: corrections.map(({ id }) => id),
    reason: proposal.reason,
    taxTreatment: proposal.taxTreatment,
    reviewed: review,
  });
  return {
    preview: salesInvoiceCorrectionPreview.parse({ ...review, approvalHash }),
    net,
    tax,
    lines,
  };
}

export async function previewSalesInvoiceCorrection(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireCorrectionAccess(tx, s);
  return (
    await prepare(
      tx,
      s,
      id.toLowerCase(),
      salesInvoiceCorrectionPreviewInput.parse(raw),
    )
  ).preview;
}

/** All callers book inside the standard project transaction and advisory lock. */
export async function bookSalesInvoiceCorrection(
  tx: DbTx,
  s: Scope,
  invoiceId: string,
  raw: unknown,
) {
  const originalInvoiceId = invoiceId.toLowerCase();
  await requireCorrectionAccess(tx, s);
  const input = salesInvoiceCorrectionInput.parse(raw);
  const { requestId, approvalHash } = input;
  const scope = tenant(s);
  const requestHash = hash({
    operation: "sales.invoice_correction.book",
    ...scope,
    actor: s.userId,
    originalInvoiceId,
    input,
  });
  const replay = await readReplay(tx, s, requestId);
  if (replay) {
    if (
      replay.originalInvoiceId !== originalInvoiceId ||
      replay.requestHash !== requestHash
    )
      throw new DomainError("RETRY_CONFLICT", 409);
    await publishRepresentativeInvoiceEvent(
      tx,
      s,
      "invoice_corrected",
      replay.id,
    );
    return view(replay);
  }

  const prepared = await prepare(tx, s, originalInvoiceId, input);
  if (approvalHash !== prepared.preview.approvalHash)
    throw new DomainError("SALES_INVOICE_CORRECTION_APPROVAL_CONFLICT", 409);

  const id = randomUUID();
  const prefix = "COR-" + input.issueDate.slice(0, 4) + "-";
  const count = await tx.salesInvoiceCorrection.count({
    where: { ...scope, number: { startsWith: prefix } },
  });
  const number = prefix + String(count + 1).padStart(6, "0");
  const finance = await postSalesInvoiceCorrection(tx, s, {
    salesInvoiceId: originalInvoiceId,
    correctionId: id,
    number,
    issueDate: input.issueDate,
    lines: prepared.lines.map((line) => line.finance),
  });
  const row = await tx.salesInvoiceCorrection.create({
    data: {
      ...scope,
      ...finance,
      id,
      originalInvoiceId,
      requestId,
      requestHash,
      number,
      kind: input.kind,
      taxTreatment: input.taxTreatment,
      reason: input.reason,
      issueDate: new Date(input.issueDate),
      currency: prepared.preview.currency,
      lines: prepared.lines.map((line) => line.evidence),
      netMicros: prepared.net,
      taxMicros: prepared.tax,
      createdBy: s.userId,
    },
    select: correctionSelect,
  });
  await audit(tx, s, "sales.invoice.corrected", originalInvoiceId, {
    correctionId: row.id,
    number: row.number,
    kind: row.kind,
    appliedCreditInvoiceId: row.appliedCreditInvoiceId,
    customerCreditInvoiceId: row.customerCreditInvoiceId,
  });
  await publishRepresentativeInvoiceEvent(tx, s, "invoice_corrected", row.id);
  return view(row);
}
