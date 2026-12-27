import { createHash } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import {
  ids,
  json,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { salesQuantityDecimal } from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesInvoiceIssueBookInput,
  salesInvoiceIssueInput,
  salesInvoiceIssueOptions,
  salesInvoiceIssuePreview,
  salesInvoiceIssueReceipt,
  type SalesInvoiceIssueInput,
} from "../../../../../packages/schemas/src/sales-invoice-issue.ts";
import { salesOrderConfirmationIssuer } from "../../../../../packages/schemas/src/sales-order-confirmation.ts";
import {
  F06_TEST_CUSTOMER_NAME,
  F06_TEST_ISSUER_NAME,
} from "../../platform/modules/f06-advance-profile.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  canPostIssuedDocument,
  CURRENCY_DECIMALS,
  formatMicros,
  parseAmount,
  paymentCalendarDeadline,
  paymentInstallmentSchedule,
  postIssuedDocument,
} from "../finance/contract.ts";
import { requireModule } from "./gate.ts";
import { planInvoiceAdvance } from "./invoice-advances.ts";
import { readInvoiceDraftIssuanceSource } from "./invoice-drafts.ts";
import {
  readCrossBorderInvoiceStatus,
  requireCrossBorderInvoiceEvidence,
  verifyManagedInvoiceRates,
  verifyNonDeliveryInvoiceRates,
} from "./invoice-cross-border.ts";
import { verifyInvoiceTaxJurisdiction } from "./invoice-tax-jurisdiction.ts";
import { invoicePdf } from "./pdf.ts";
import { publishRepresentativeInvoiceEvent } from "./representative-events.ts";
import { nextSalesInvoiceNumber } from "./service.ts";
import { salesXRechnungProfile } from "../../../../../packages/schemas/src/sales-xrechnung.ts";
import {
  frozenXRechnungSource,
  xrechnungPilotEnabled,
} from "./xrechnung-source.ts";

const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const draftConflict = () =>
  new DomainError("SALES_INVOICE_DRAFT_CONFLICT", 409);
const retryConflict = () => new DomainError("RETRY_CONFLICT", 409);
const billable = ({ amount, tax }: { amount: string; tax: string }) =>
  /[1-9]/u.test(amount + tax);
const issuedSelect = {
  id: true,
  number: true,
  sha256: true,
  createdAt: true,
} as const;

async function findEditableDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  version?: number,
) {
  const row = await tx.salesInvoiceDraft.findFirst({
    where: { ...tenant(s), id },
    select: {
      id: true,
      status: true,
      version: true,
      deliveryId: true,
      serviceProofId: true,
      immediateSaleId: true,
      snapshot: true,
    },
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  if (row.status === "issued")
    throw new DomainError("SALES_INVOICE_DRAFT_ALREADY_ISSUED", 409);
  if (row.status === "discarded")
    throw new DomainError("SALES_INVOICE_DRAFT_DISCARDED", 409);
  if (
    (version !== undefined && version !== row.version) ||
    row.version >= 2_147_483_647
  )
    throw draftConflict();
  return row;
}

const issuerSelect = {
  id: true,
  snapshot: true,
  createdAt: true,
  approvedBy: true,
  profileVersion: true,
} as const;

function approvedIssuer(row: {
  snapshot: unknown;
  approvedBy: string;
  profileVersion: number;
}) {
  if (!row.approvedBy.trim() || row.profileVersion < 1) return null;
  const parsed = salesOrderConfirmationIssuer.safeParse(row.snapshot);
  return parsed.success ? parsed.data.legalName : null;
}

export async function listApprovedInvoiceIssuers(tx: DbTx, s: Scope, issuer?: string) {
  const rows = await tx.financeIssuerRelease.findMany({
    where: { ...tenant(s), ...(issuer && { id: issuer }) },
    select: issuerSelect,
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: 100,
  });
  return rows.flatMap((row) => {
    const name = approvedIssuer(row);
    return name ? [{ id: row.id, name, releasedAt: row.createdAt.toISOString() }] : [];
  });
}

export async function readInvoiceIssueOptions(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const draft = await findEditableDraft(tx, s, id);
  const source = await readInvoiceDraftIssuanceSource(tx, s, draft);
  const { sourceDate, original, criteria } = source;
  const treatment = original.taxContext?.treatment;
  const deliveryIds = new Set(source.snapshot.lines.map((line) => line.deliveryId ?? source.snapshot.deliveryId));
  const crossBorder = treatment && treatment !== "taxable" && "taxDeliveries" in source
    ? await readCrossBorderInvoiceStatus(tx, s, source.taxDeliveries.filter(({ id }) => deliveryIds.has(id)), treatment)
    : undefined;
  const today = new Date().toISOString().slice(0, 10);
  const issueDate = sourceDate > today ? sourceDate : today;
  const term = original.paymentConditions?.term;
  return salesInvoiceIssueOptions.parse({
    issueDate,
    ...(draft.deliveryId && !crossBorder &&
      xrechnungPilotEnabled(s) && { xrechnungPilot: true }),
    ...(crossBorder && { crossBorder }),
    dueDate: term ? paymentCalendarDeadline(issueDate, term.dueDays) : null,
    issuers: await listApprovedInvoiceIssuers(tx, s, criteria?.issuer ?? undefined),
  });
}

async function prepare(
  tx: DbTx,
  s: Scope,
  id: string,
  input: SalesInvoiceIssueInput,
  options?: { lock?: true },
) {
  if (input.xrechnung && !xrechnungPilotEnabled(s))
    throw new DomainError("SALES_XRECHNUNG_PILOT_UNAVAILABLE", 404);
  const draft = await findEditableDraft(tx, s, id, input.expectedVersion);
  const source = await readInvoiceDraftIssuanceSource(tx, s, draft, options);
  const release = await tx.financeIssuerRelease.findFirst({
    where: { ...tenant(s), id: input.issuerReleaseId },
    select: issuerSelect,
  });
  const issuerName = release && approvedIssuer(release);
  if (
    !release ||
    !issuerName ||
    (source.criteria?.issuer && release.id !== source.criteria.issuer)
  )
    throw new DomainError("SALES_INVOICE_ISSUE_ISSUER_UNAVAILABLE", 409);

  const { issueDate } = input;
  const { snapshot, original, sourceDate } = source;
  if (issueDate < sourceDate)
    throw new DomainError(
      snapshot.immediateSale
        ? "SALES_INVOICE_ISSUE_DATE_BEFORE_SALE"
        : snapshot.serviceProof
          ? "SALES_INVOICE_ISSUE_DATE_BEFORE_SERVICE"
          : "SALES_INVOICE_ISSUE_DATE_BEFORE_DELIVERY",
      422,
    );
  const term = original.paymentConditions?.term;
  const termDeadline = term
    ? paymentCalendarDeadline(issueDate, term.dueDays)
    : null;
  const dueDate = input.dueDate ?? termDeadline;
  if (!dueDate) throw new DomainError("DUE_DATE_REQUIRED", 422);
  if (dueDate < issueDate) throw new DomainError("DUE_DATE_INVALID", 422);
  if (term?.installments && dueDate !== termDeadline)
    throw new DomainError("PAYMENT_INSTALLMENT_DEADLINE_MISMATCH", 422);
  const discountUntil = term?.discount
    ? paymentCalendarDeadline(issueDate, term.discount.days)
    : null;
  if (discountUntil && discountUntil > dueDate)
    throw new DomainError("PAYMENT_DISCOUNT_AFTER_DUE", 422);

  const treatment = original.taxContext?.treatment;
  const taxDeliveries = "taxDeliveries" in source ? source.taxDeliveries : [];
  const exempt = treatment === "intra_community" || treatment === "export";
  const claimedDeliveryIds = new Set(snapshot.lines.map((line) => line.deliveryId ?? snapshot.deliveryId));
  const crossBorderTax = exempt
    ? await requireCrossBorderInvoiceEvidence(
      tx, s, taxDeliveries.filter(({ id }) => claimedDeliveryIds.has(id)), treatment, release.snapshot,
      options?.lock === true,
    )
    : undefined;
  if (crossBorderTax && snapshot.lines.some(({ taxBasisPoints }) => taxBasisPoints !== 0))
    throw new DomainError("SALES_CROSS_BORDER_TAX_CONTEXT_INVALID", 422);
  if (!exempt)
    await verifyInvoiceTaxJurisdiction(
      tx,
      s,
      taxDeliveries.filter(({ id }) => claimedDeliveryIds.has(id)),
      {
        taxContext: original.taxContext,
        businessType: original.businessType,
        recipientCountry: original.documentAddresses?.billing?.countryCode ?? original.recipient.country,
        immediateSale: Boolean(snapshot.immediateSale),
        rawIssuer: release.snapshot,
      },
    );
  if (!exempt && taxDeliveries.length)
    await verifyManagedInvoiceRates(tx, s, taxDeliveries, snapshot.lines, snapshot.deliveryId);
  else if (!exempt && original.taxContext)
    await verifyNonDeliveryInvoiceRates(tx, s, original.lines, sourceDate);

  const { currency } = snapshot;
  const advance = await planInvoiceAdvance(tx, s, snapshot, issueDate);
  if (crossBorderTax && (advance || input.xrechnung))
    throw new DomainError("SALES_CROSS_BORDER_INVOICE_PROFILE_UNAVAILABLE", 422);
  if (advance) {
    if (!(await canPostIssuedDocument(tx, s)))
      throw new DomainError("SALES_ADVANCE_INVOICE_FINANCE_REQUIRED", 403);
    const issuer = salesOrderConfirmationIssuer.parse(release.snapshot);
    if (issuer.address.country !== "DE")
      throw new DomainError("SALES_ADVANCE_INVOICE_ISSUER_UNAVAILABLE", 409);
    if (term?.installments || term?.discount)
      throw new DomainError(
        "SALES_ADVANCE_INVOICE_PAYMENT_TERM_UNAVAILABLE",
        409,
      );
    if (
      snapshot.lines.some(
        (line) =>
          billable(line) && !source.saleLines.get(line.lineId)?.categoryId,
      )
    )
      throw new DomainError("SALES_ADVANCE_INVOICE_CATEGORY_REQUIRED", 409);
  }
  const gross = parseAmount(snapshot.totals.gross, currency);
  const installments =
    term?.installments && gross > 0n
      ? paymentInstallmentSchedule(
          issueDate,
          gross,
          CURRENCY_DECIMALS[currency],
          term.installments,
        ).map(({ dueOn, amountMicros }) => ({
          dueOn,
          amount: formatMicros(amountMicros, currency),
        }))
      : undefined;

  const document = {
    draftId: draft.id,
    draftVersion: draft.version,
    issuer: advance
      ? {
          legalName: F06_TEST_ISSUER_NAME,
          address: { street: "Fiktive Testanschrift", country: "DE" },
        }
      : release.snapshot,
    recipient: advance
      ? {
          name: F06_TEST_CUSTOMER_NAME,
          address: "Fiktive Testanschrift",
          country: "DE",
        }
      : original.recipient,
    ...(!advance &&
      original.documentAddresses?.billing && {
        documentAddresses: { billing: original.documentAddresses.billing },
      }),
    businessType: original.businessType,
    ...(original.taxContext && { taxContext: original.taxContext }),
    ...(crossBorderTax && { crossBorderTax }),
    currency,
    ...(original.contentLanguage && {
      contentLanguage: original.contentLanguage,
    }),
    issueDate,
    dueDate,
    dueDateSource: input.dueDate ? "explicit" : "term",
    ...(original.paymentConditions && {
      paymentConditions: original.paymentConditions,
      discountUntil,
    }),
    ...(snapshot.deliveryId && {
      deliveryId: snapshot.deliveryId,
      deliveryReference: snapshot.deliveryReference,
      deliveredOn: sourceDate,
    }),
    ...(snapshot.serviceProof && { serviceProof: snapshot.serviceProof }),
    ...(snapshot.milestoneBilling && {
      milestoneBilling: snapshot.milestoneBilling,
    }),
    ...(snapshot.immediateSale && { immediateSale: snapshot.immediateSale }),
    ...(snapshot.deliverySources && {
      deliverySources: snapshot.deliverySources,
    }),
    lines: snapshot.lines.map(({ unitCode, ...line }) => {
      const sold = source.saleLines.get(line.lineId)!;
      const managed = taxDeliveries.find(({ id }) => id === (line.deliveryId ?? snapshot.deliveryId))
        ?.lineEvidence.find(({ lineId }) => lineId === line.lineId)?.evidence
        ?? original.lines.find(({ id }) => id === sold.sourceOfferLineId || id === sold.sourceDraftLineId)?.taxEvidence;
      return {
        ...line,
        positionId: line.deliveryId
          ? allocationPositionId(line.deliveryId, line.lineId)
          : line.lineId,
        ...(unitCode && { unitCode }),
        ...(managed && { taxEvidence: managed }),
        ...(sold.articleId && { articleId: sold.articleId }),
        ...(line.articleName &&
          sold.salesDescription && { salesDescription: sold.salesDescription }),
        categoryId: sold.categoryId,
      };
    }),
    totals: snapshot.totals,
    total: snapshot.totals.gross,
    ...(advance && { advanceApplication: advance.expected }),
    ...(installments && { installments }),
    ...(input.xrechnung && {
      xrechnung: { ...input.xrechnung, profile: salesXRechnungProfile },
    }),
  };
  if (input.xrechnung && !frozenXRechnungSource.safeParse(document).success)
    throw new DomainError("SALES_XRECHNUNG_SOURCE_INELIGIBLE", 422);
  const sourceKey = ({
    deliveryId,
    lineId,
  }: {
    deliveryId?: string;
    lineId: string;
  }) =>
    `${deliveryId ?? snapshot.deliveryId ?? snapshot.serviceProof?.id ?? snapshot.immediateSale?.id}:${lineId}`;
  const reviewedLines = new Set(snapshot.lines.map(sourceKey));
  const approvalHash = hash({
    scope: tenant(s),
    actor: s.userId,
    issuerReleaseId: release.id,
    source: source.context.lines.filter((line) =>
      reviewedLines.has(sourceKey(line)),
    ),
    ...(source.criteria && { criteria: source.criteria }),
    ...(advance && {
      advanceRequest: {
        id: advance.source.request.id,
        orderVersion: advance.source.request.orderVersion,
      },
    }),
    document,
  });
  return {
    document,
    advance,
    preview: {
      draftId: draft.id,
      draftVersion: draft.version,
      ...(input.xrechnung && { xrechnung: input.xrechnung }),
      approvalHash,
      issuer: {
        id: release.id,
        name: advance ? F06_TEST_ISSUER_NAME : issuerName,
      },
      issueDate,
      dueDate,
      currency,
      ...(snapshot.deliveryReference && {
        deliveryReference: snapshot.deliveryReference,
      }),
      ...(snapshot.serviceProof && { serviceProof: snapshot.serviceProof }),
      ...(snapshot.immediateSale && { immediateSale: snapshot.immediateSale }),
      ...(snapshot.deliverySources && {
        deliverySources: snapshot.deliverySources,
      }),
      customerName: advance ? F06_TEST_CUSTOMER_NAME : snapshot.customerName,
      totals: snapshot.totals,
      ...(advance && { advanceApplication: advance.expected }),
      lines: snapshot.lines,
    },
  };
}

// Scoped delivery/line pairs identify distinct output rows even when the same
// order position was delivered twice. The database retains the original IDs.
function allocationPositionId(deliveryId: string, lineId: string) {
  const digest = hash({ document: "sales.invoice", deliveryId, lineId });
  const variant = ((Number.parseInt(digest[16]!, 16) & 3) | 8).toString(16);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${variant}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function renderDocument(snapshot: Parameters<typeof invoicePdf>[0]) {
  try {
    return invoicePdf(snapshot);
  } catch {
    throw new DomainError("INVOICE_PDF_CHARACTER_UNSUPPORTED", 422);
  }
}

export async function previewInvoiceIssue(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { preview, document } = await prepare(
    tx,
    s,
    id,
    salesInvoiceIssueInput.parse(raw),
  );
  // Validate before approval without allocating a number. The same renderer
  // checks the complete stored document again when the user confirms.
  renderDocument({
    ...document,
    number: `INV-${document.issueDate.slice(0, 4)}-000000`,
  });
  return salesInvoiceIssuePreview.parse(preview);
}

function receipt(
  draftId: string,
  row: { id: string; number: string; sha256: string; createdAt: Date },
) {
  return salesInvoiceIssueReceipt.parse({
    id: row.id,
    draftId,
    number: row.number,
    sha256: row.sha256,
    issuedAt: row.createdAt.toISOString(),
  });
}

export async function issueInvoiceDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const { requestId, approvalHash, confirmed, ...input } =
    salesInvoiceIssueBookInput.parse(raw);
  const scope = tenant(s);
  const requestHash = hash({
    id,
    actor: s.userId,
    requestId,
    approvalHash,
    confirmed,
    ...input,
  });
  const previous = await tx.salesInvoiceDraft.findFirst({
    where: { ...scope, issueRequestId: requestId },
    select: { id: true, issuedInvoiceId: true, issueRequestHash: true },
  });
  if (previous) {
    if (
      previous.id !== id ||
      previous.issueRequestHash !== requestHash ||
      !previous.issuedInvoiceId
    )
      throw retryConflict();
    const row = await tx.financeIssuedInvoice.findFirst({
      where: { ...scope, id: previous.issuedInvoiceId },
      select: issuedSelect,
    });
    if (!row) throw retryConflict();
    await publishRepresentativeInvoiceEvent(tx, s, "invoice_issued", row.id);
    return receipt(id, row);
  }

  const { preview, document, advance } = await prepare(tx, s, id, input, {
    lock: true,
  });
  if (preview.approvalHash !== approvalHash)
    throw new DomainError("SALES_INVOICE_ISSUE_APPROVAL_CONFLICT", 409);

  const number = await nextSalesInvoiceNumber(tx, s, document.issueDate);
  const snapshot = { ...document, number };
  const pdf = renderDocument(snapshot);
  const issued = await tx.financeIssuedInvoice.create({
    data: {
      ...ids(s),
      deliveryId: null,
      issuerReleaseId: input.issuerReleaseId,
      number,
      snapshot: json(snapshot),
      pdf: Uint8Array.from(pdf),
      sha256: createHash("sha256").update(pdf).digest("hex"),
    },
    select: issuedSelect,
  });
  await tx.salesInvoiceAllocation.createMany({
    data: snapshot.lines.map((line) => ({
      ...scope,
      invoiceId: issued.id,
      invoiceLineId: line.positionId,
      orderId: line.orderId,
      orderLineId: line.lineId,
      orderRevision: line.orderRevision,
      deliveryId: line.deliveryId ?? snapshot.deliveryId ?? null,
      serviceProofId: line.serviceProofId ?? snapshot.serviceProof?.id ?? null,
      quantity: salesQuantityDecimal(line.quantity),
      unitCode: line.unitCode ?? null,
      amount: line.amount,
      tax: line.tax,
    })),
  });
  if (advance) {
    const { invoiceId } = await postIssuedDocument(tx, s, {
      sourceModule: "sales",
      sourceDocumentId: issued.id,
      document: {
        kind: "invoice",
        direction: "receivable",
        number,
        counterpartyId: advance.source.counterpartyId,
        currency: snapshot.currency,
        issueDate: snapshot.issueDate,
        dueDate: snapshot.dueDate,
        lines: snapshot.lines
          .filter(billable)
          .map(({ description, amount, tax, categoryId }) => ({
            description,
            amount,
            tax,
            categoryId,
            allocation: [],
          })),
      },
      advance,
    });
    await tx.financeIssuedInvoice.update({
      where: { id: issued.id },
      data: { invoiceId },
    });
  }
  const updated = await tx.salesInvoiceDraft.updateMany({
    where: { ...scope, id, version: input.expectedVersion, status: "draft" },
    data: {
      status: "issued",
      version: { increment: 1 },
      issuedInvoiceId: issued.id,
      issueRequestId: requestId,
      issueRequestHash: requestHash,
    },
  });
  if (!updated.count) throw draftConflict();
  await audit(tx, s, "sales.invoice.issued", issued.id, {
    draftId: id,
    ...(snapshot.deliveryId && { deliveryId: snapshot.deliveryId }),
    ...(snapshot.serviceProof && { serviceProofId: snapshot.serviceProof.id }),
    ...(snapshot.immediateSale && {
      immediateSaleId: snapshot.immediateSale.id,
    }),
    ...(snapshot.deliverySources && {
      deliveryIds: snapshot.deliverySources.map(({ deliveryId }) => deliveryId),
    }),
    issuerReleaseId: input.issuerReleaseId,
  });
  await publishRepresentativeInvoiceEvent(tx, s, "invoice_issued", issued.id);
  return receipt(id, issued);
}
