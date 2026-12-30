import { assertFreightOverrideAccess, prepareShippingAgreement, usesShippingProfile, type ImportedFreight } from "./freight-agreement.ts";
import { publishErpWorkflowEvent } from "../../platform/events/erp-workflow-events.ts";
import { resolveOrderShippingCharge } from "./order-shipping-charge.ts";
import { automaticDocumentTaxContext, resolveDocumentTaxes } from "./document-tax.ts";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import {
  normalizeSalesQuantity,
  compareSalesQuantities,
  subtractSalesQuantities,
  wholeSalesQuantity,
} from "../../../../../packages/module-contracts/src/sales-quantities.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesOrderDraftInput,
  salesOrderDraftPatch,
  salesOrderDraftSnapshot,
  type SalesOrderDraftInput,
  type SalesOrderDraftLine,
  type SalesOrderDraftTerms,
  type SalesOrderDraftTermsInput,
  type SalesOrderDraftSnapshot,
  type SalesOrderDraftView,
} from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  SALES_PROCESS_PREPAYMENT_REQUIRED,
  salesProcessKind,
  salesProcessSource,
} from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { formatMicros, parseAmount } from "../finance/contract.ts";
import {
  allocateSetComposition,
  assertOfferReferences,
  resolveSetComposition,
  offerArticleTextDefaults,
  offerContentLanguages,
  resolveSetForOffer,
  resolveSalesUnitSnapshot,
} from "../inventory/contract.ts";
import {
  fulfilmentPositions,
  setComponentQuantities,
} from "./set-fulfilment.ts";
import { requireModule } from "./gate.ts";
import type { SaleDestination } from "./operations-context.ts";
import { projectDraftDiscountDemand } from "./discount-approval-sources.ts";
import {
  assertDraftOrderProcessProfile,
  baselineDraftProcess,
} from "./order-process-policy.ts";
import {
  persistSalesOrderProcess,
  readSalesOrderProcess,
  resolveSalesProcessProfile,
} from "./process-profiles.ts";
import { salesLineAmounts, salesLineTotals } from "./line-amounts.ts";
import { mergeSalesLineTexts } from "./line-texts.ts";
import { readOrderDraftCustomer, resolveOrderDraftTerms } from "./order-draft-terms.ts";
import { pinOrderDraftPrices, projectAppliedSalesPrice, type DraftOrderPricingLine } from "./order-draft-prices.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { CONDITIONS_READ } from "./permissions.ts";

const draftSelect = {
  id: true,
  externalKey: true,
  draftReference: true,
  version: true,
  createdAt: true,
  draftSnapshot: true,
  draftCanceledAt: true,
  draftPartnerId: true,
  draftRequestHash: true,
  immediateSale: true,
} satisfies Prisma.FinanceSaleOrderSelect;

type DraftRow = Prisma.FinanceSaleOrderGetPayload<{
  select: typeof draftSelect;
}>;
type DraftContent = Omit<
  SalesOrderDraftInput,
  "id" | "immediateSale" | "processProfileKind" | "terms"
>;
type DraftProcessChoice = Pick<
  SalesOrderDraftInput,
  "immediateSale" | "processProfileKind"
>;

function draftScope({ workspaceId, projectId }: Scope) {
  return { workspaceId, projectId, status: "draft" } as const;
}

type StoredLine = SalesOrderDraftSnapshot["lines"][number];

function visibleLine({
  effectiveUnitNet: _effective,
  setSnapshot: _set,
  setComposition: _composition,
  priceEvidence,
  ...line
}: StoredLine, mayReadConditions = false) {
  return { ...line, ...(priceEvidence && { appliedPrice: projectAppliedSalesPrice(priceEvidence, mayReadConditions) }) };
}

function editableLine({
  unitSnapshot: _snapshot,
  appliedPrice: _price,
  taxEvidence: _tax,
  ...line
}: ReturnType<typeof visibleLine>) {
  return line;
}

async function draftView(
  tx: DbTx,
  s: Scope,
  row: DraftRow,
): Promise<SalesOrderDraftView> {
  const {
    schemaVersion: _schemaVersion,
    shippingCharge,
    shippingAgreement,
    lines,
    ...snapshot
  } = salesOrderDraftSnapshot.parse(row.draftSnapshot);
  const processProfile = await readSalesOrderProcess(tx, s, row.id);
  const discountApproval = await projectDraftDiscountDemand(tx, s, row, lines);
  return {
    ...snapshot,
    ...(shippingAgreement && { shippingAgreement }),
    ...(processProfile && { processProfile }),
    ...(discountApproval && { discountApproval }),
    ...(row.immediateSale && { immediateSale: true as const }),
    lines: lines.map((line) => visibleLine(line, can(s, CONDITIONS_READ))),
    amounts: salesLineTotals({ ...snapshot, lines, shippingCharge, shippingAgreement }),
    id: row.id,
    reference: row.externalKey,
    ...(row.draftReference && { draftReference: row.draftReference }),
    status: "draft",
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalized({
  customerId,
  address,
  currency,
  promisedDeliveryOn,
  customerReferences,
  taxContext,
  lines,
}: DraftContent): DraftContent {
  return {
    customerId: customerId.toLowerCase(),
    address,
    currency,
    ...(promisedDeliveryOn && { promisedDeliveryOn }),
    ...(customerReferences && { customerReferences }),
    ...(taxContext && { taxContext }),
    lines: lines.map((line) => ({
      ...line,
      id: line.id.toLowerCase(),
      quantity: normalizeSalesQuantity(line.quantity),
      ...(line.itemId && { itemId: line.itemId.toLowerCase() }),
      ...(line.articleId && { articleId: line.articleId.toLowerCase() }),
      unitNet: formatMicros(parseAmount(line.unitNet, currency), currency),
    })),
  };
}

function catalogReference(line: SalesOrderDraftLine) {
  if (line.itemId) return { itemId: line.itemId };
  if (line.articleId) return { articleId: line.articleId };
  return null;
}

function sameDraftSource(line: SalesOrderDraftLine, previous: StoredLine) {
  return (
    (line.itemId?.toLowerCase() ?? null) ===
      (previous.itemId?.toLowerCase() ?? null) &&
    (line.articleId?.toLowerCase() ?? null) ===
      (previous.articleId?.toLowerCase() ?? null) &&
    line.setLocation === previous.setLocation
  );
}

export function legacyDraftUnit({
  unit,
  itemId,
  setSnapshot,
  quantity,
}: StoredLine) {
  return {
    unitCode: unit,
    baseUnitCode: unit,
    numerator: "1",
    denominator: "1",
    baseQuantity: itemId || setSnapshot ? wholeSalesQuantity(quantity) : null,
  };
}

export async function resolveNativeOrderDraftLines(
  tx: DbTx,
  s: Scope,
  { currency, lines }: Pick<DraftContent, "currency" | "lines">,
  previous: StoredLine[] = [],
  echoedUnits?: ReadonlyMap<string, NonNullable<StoredLine["unitSnapshot"]>>,
  contentLanguage?: string,
  pricing?: { partnerId: string; keepPrior: boolean },
  taxInput?: Parameters<typeof resolveDocumentTaxes>[2],
): Promise<StoredLine[]> {
  const byId = new Map(previous.map((line) => [line.id, line]));
  const resolvedLines = lines.map((line) => {
    const old = byId.get(line.id);
    const prior = old && sameDraftSource(line, old) ? old : undefined;
    return { line, prior, reference: prior ? null : catalogReference(line) };
  });
  const references = resolvedLines.flatMap(({ reference }) =>
    reference ? [reference] : [],
  );
  const types = await assertOfferReferences(tx, s, references, "new");
  const configuredLanguage = references.length && contentLanguage
    ? (await offerContentLanguages(tx, s)).languages.find((language) => language === contentLanguage)
    : undefined;
  const defaults = references.length
    ? (await offerArticleTextDefaults(tx, s, references, configuredLanguage)).lines
    : [];
  let referenceIndex = 0;
  const stored: DraftOrderPricingLine[] = [];
  for (const { line: selectedLine, prior, reference } of resolvedLines) {
    const { pricing: selection, ...line } = selectedLine;
    const index = reference ? referenceIndex++ : -1;
    const source = defaults[index];
    const echo = echoedUnits?.get(line.id);
    if (
      echo &&
      (!prior?.unitSnapshot ||
        line.unit !== prior.unit ||
        (line.unitCode !== undefined &&
          line.unitCode !== prior.unitSnapshot.unitCode) ||
        hash(echo) !== hash(prior.unitSnapshot))
    )
      throw new DomainError("SALES_LINE_UNIT_SNAPSHOT_INVALID", 422);
    const legacy =
      prior && !prior.unitSnapshot ? legacyDraftUnit(prior) : undefined;
    const previousUnit = prior?.unitSnapshot ?? legacy;
    const changingUnit =
      line.unitCode !== undefined && line.unitCode !== previousUnit?.unitCode;
    const unitSnapshot = await resolveSalesUnitSnapshot(
      tx,
      s,
      line,
      { ...line, previousUnit: prior?.unit },
      selection ? undefined : previousUnit,
    );
    const preserveLegacy =
      !selection &&
      legacy &&
      !changingUnit &&
      line.quantity === prior?.quantity &&
      line.unit === prior?.unit;
    let set = prior?.setSnapshot;
    let composition = prior?.setComposition;
    if (reference) {
      if (types[index] === "bundle") {
        const articleId = line.articleId!;
        const old = byId.get(line.id);
        const pinned =
          old?.articleId === articleId ? old.setComposition : undefined;
        if (line.setLocation) {
          set = pinned
            ? await allocateSetComposition(tx, s, pinned, line.setLocation)
            : await resolveSetForOffer(tx, s, articleId, line.setLocation);
        } else {
          composition =
            pinned ?? (await resolveSetComposition(tx, s, articleId));
        }
      } else if (line.setLocation) {
        throw new DomainError("SET_LOCATION_UNEXPECTED", 409);
      }
    }
    if (set) {
      fulfilmentPositions(
        { id: line.id, itemId: null, setSnapshot: set },
        line.quantity,
      );
    }
    if (composition)
      setComponentQuantities(composition.components, line.quantity);
    const discountBasisPoints =
      line.discountBasisPoints ?? prior?.discountBasisPoints;
    const { effectiveUnit } = salesLineAmounts(currency, {
      ...line,
      discountBasisPoints,
    });
    const localizedTexts = mergeSalesLineTexts(
      prior?.localizedTexts,
      line.localizedTexts,
    );
    const articleName =
      line.articleName !== undefined
        ? line.articleName
        : prior?.articleName !== undefined
          ? prior.articleName
          : source?.articleName;
    const salesDescription =
      line.salesDescription !== undefined
        ? line.salesDescription
        : prior?.salesDescription !== undefined
          ? prior.salesDescription
          : source?.description;
    const priceSource = line.priceSource ?? prior?.priceSource;
    stored.push({
      selection,
      prior,
      line: {
        ...line,
        unit: line.unitCode ? unitSnapshot.unitCode : line.unit,
        ...(line.unitCode === undefined &&
          prior?.unitCode && { unitCode: prior.unitCode }),
        ...(!preserveLegacy && { unitSnapshot }),
        ...(discountBasisPoints !== undefined && { discountBasisPoints }),
        ...(priceSource && { priceSource }),
        ...(localizedTexts && { localizedTexts }),
        ...(articleName !== undefined && { articleName }),
        ...(salesDescription !== undefined && { salesDescription }),
        ...(discountBasisPoints && {
          effectiveUnitNet: formatMicros(effectiveUnit, currency),
        }),
        ...(set && { setSnapshot: set }),
        ...(composition && { setComposition: composition }),
      },
    });
  }
  if (taxInput) {
    const taxed = await resolveDocumentTaxes(tx, s, taxInput, stored.map(({ line }) => line));
    for (const [index, line] of taxed.entries()) stored[index]!.line = line;
  }
  return pricing
    ? pinOrderDraftPrices(tx, s, { ...pricing, currency }, stored)
    : stored.map(({ line }) => line);
}

async function draftCustomer(tx: DbTx, s: Scope, id: string) {
  return (await readOrderDraftCustomer(tx, s, id)).partner;
}

function replay(tx: DbTx, s: Scope, row: DraftRow, requestHash: string) {
  if (row.draftRequestHash !== requestHash)
    throw new DomainError("RETRY_CONFLICT", 409);
  return draftView(tx, s, row);
}

async function findDraft(tx: DbTx, s: Scope, id: string) {
  const row = await tx.financeSaleOrder.findFirst({
    where: { ...draftScope(s), id },
    select: draftSelect,
  });
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

async function draftTaxInput(
  tx: DbTx,
  s: Scope,
  content: DraftContent,
  partnerId: string,
  terms?: SalesOrderDraftTerms,
  immediateSale?: boolean,
  destinationKind?: SaleDestination["kind"],
  externalFreight?: ImportedFreight,
): Promise<Parameters<typeof resolveDocumentTaxes>[2] | undefined> {
  const method = terms?.deliveryDetails?.shippingMethod?.id;
  const automatic = !content.taxContext && method && (
    terms?.freight?.manualPrice || (externalFreight &&
      parseAmount(externalFreight.price.amount, externalFreight.price.currency) > 0n) ||
    await usesShippingProfile(tx, s, method)
  );
  if (!content.taxContext && !automatic) return;
  const profile = await tx.salesCustomerProfile.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, id: content.customerId, partnerId },
    select: { defaultBusinessType: true },
  });
  const deliveryCountry = typeof terms?.shippingAddress === "object"
    ? terms.shippingAddress?.countryCode
    : content.address.countryCode;
  const businessType = profile?.defaultBusinessType ?? "B2B";
  let kind = destinationKind ?? "delivery";
  let taxContext = content.taxContext;
  const addressCountry = destinationKind && destinationKind !== "delivery"
    ? content.address.countryCode
    : deliveryCountry;
  const country = automatic || taxContext?.automatic
    ? addressCountry ?? content.address.countryCode
    : addressCountry;
  if (automatic || taxContext?.automatic) {
    if (!destinationKind) {
      const references = content.lines.flatMap<{ itemId: string } | { articleId: string }>(({ itemId, articleId }) =>
        itemId ? [{ itemId }] : articleId ? [{ articleId }] : [],
      );
      const physical = (await assertOfferReferences(tx, s, references, "new"))
        .some((type) => type === "stock" || type === "bundle");
      kind = immediateSale ? "pickup" : physical ? "delivery" : "service";
    }
    taxContext = await automaticDocumentTaxContext(
      tx, s, country ? { country, kind } : undefined,
      businessType, terms?.deliveryDetails?.shippingMethod?.id,
    );
  }
  return { taxContext, partnerId, businessType, ...(country && { destination: { country, kind } }) };
}

async function prepareNewDraft(
  tx: DbTx,
  s: Scope,
  content: DraftContent,
  choice: DraftProcessChoice,
  requestedTerms?: SalesOrderDraftTermsInput,
  destinationKind?: SaleDestination["kind"],
  externalFreight?: ImportedFreight,
) {
  const partner = await draftCustomer(tx, s, content.customerId);
  const terms = await resolveOrderDraftTerms(tx, s, requestedTerms);
  assertFreightOverrideAccess(s, requestedTerms?.freight);
  const tax = await draftTaxInput(
    tx, s, content, partner.id, terms,
    choice.immediateSale || choice.processProfileKind === "direct_sale",
    destinationKind, externalFreight,
  );
  const lines = await resolveNativeOrderDraftLines(
    tx, s, content, [], undefined, terms?.contentLanguage,
    { partnerId: partner.id, keepPrior: false },
    tax,
  );
  const shippingAddress = typeof terms?.shippingAddress === "object" && terms.shippingAddress
    ? terms.shippingAddress : content.address;
  const shippingAgreement = await prepareShippingAgreement(tx, s, {
    methodId: terms?.deliveryDetails?.shippingMethod?.id,
    country: shippingAddress.countryCode,
    postalCode: shippingAddress.postalCode,
    currency: content.currency,
    customerId: content.customerId,
    lines,
    terms: terms?.freight,
    external: externalFreight,
  });
  const shippingCharge = shippingAgreement ? undefined : await resolveOrderShippingCharge(tx, s, {
    methodId: terms?.deliveryDetails?.shippingMethod?.id,
    currency: content.currency,
    taxContext: tax?.taxContext,
    lines,
  });
  const snapshot = {
    ...content,
    ...(shippingCharge && { shippingCharge }),
    ...(shippingAgreement && { shippingAgreement }),
    ...(tax?.taxContext && { taxContext: tax.taxContext }),
    lines,
    ...(terms && { terms }),
    schemaVersion: 1,
    customerName: partner.name,
  } satisfies SalesOrderDraftSnapshot;
  const process = await resolveSalesProcessProfile(tx, s, {
    explicitKind: choice.processProfileKind,
    nativeKind: choice.immediateSale ? "direct_sale" : undefined,
    baselineKind: baselineDraftProcess(lines),
  });
  await assertDraftOrderProcessProfile(tx, s, snapshot, process.kind);
  return { partnerId: partner.id, snapshot, process };
}

function draftProposalHash(
  { workspaceId, projectId, userId }: Scope,
  prepared: Awaited<ReturnType<typeof prepareNewDraft>>,
) {
  const { shippingAgreement, ...snapshot } = prepared.snapshot;
  return hash({ workspaceId, projectId, userId, ...prepared, snapshot: {
    ...snapshot,
    ...(shippingAgreement && { shippingAgreement: { ...shippingAgreement, evaluatedAt: undefined } }),
  } });
}

/** Resolve the same customer, catalog defaults, units and prices used by create. */
export async function prepareOrderDraftProposal(
  tx: DbTx,
  scope: Scope,
  {
    processProfileKind,
    ...content
  }: DraftContent & Pick<DraftProcessChoice, "processProfileKind">,
) {
  await requireModule(tx, scope);
  const prepared = await prepareNewDraft(tx, scope, normalized(content), {
    processProfileKind,
  });
  const { revisionId: _revisionId, ...processProfile } = prepared.process;
  return {
    snapshot: prepared.snapshot,
    processProfile: {
      ...processProfile,
      canChange: processProfile.kind !== "direct_sale",
      ...(processProfile.kind === "prepayment" && {
        advanceRequired: SALES_PROCESS_PREPAYMENT_REQUIRED,
      }),
    },
    approvalHash: draftProposalHash(scope, prepared),
    amounts: salesLineTotals(prepared.snapshot),
  };
}

async function persistOrderDraft(
  tx: DbTx,
  s: Scope,
  draftRequestId: string,
  requestHash: string,
  prepared: Awaited<ReturnType<typeof prepareNewDraft>>,
  previewBound = false,
) {
  const where = { ...draftScope(s), draftRequestId };
  const id = randomUUID();
  const [created] = await tx.financeSaleOrder.createManyAndReturn({
    data: [
      {
        ...where,
        id,
        externalKey: `DRAFT-${id.toUpperCase()}`,
        ...(prepared.process.kind === "direct_sale" && { immediateSale: true }),
        draftPartnerId: prepared.partnerId,
        draftRequestHash: requestHash,
        draftSnapshot: json(prepared.snapshot),
      },
    ],
    skipDuplicates: true,
    select: draftSelect,
  });
  if (!created) {
    // A concurrent retry may have won the unique project/request key.
    const committed = await tx.financeSaleOrder.findFirst({
      where,
      select: draftSelect,
    });
    if (!committed || previewBound)
      throw new DomainError("RETRY_CONFLICT", 409);
    return replay(tx, s, committed, requestHash);
  }
  await persistSalesOrderProcess(tx, s, id, prepared.process);
  await audit(tx, s, "sales.order_draft.created", id, {
    ...(created.immediateSale && { immediateSale: true }),
    version: created.version,
  });
  await auditPriceOverrides(tx, s, created.id, prepared.snapshot.lines);
  await publishErpWorkflowEvent(tx, s, "order_created", "sales.order", created.id, {
    orderId: created.id, orderVersion: created.version,
  });
  // INSERT RETURNING only reflects the row before the allocation trigger runs.
  const persisted = created.draftReference ? created : await findDraft(tx, s, id);
  return draftView(tx, s, persisted);
}

/** Persist an unreleased Sales document without offer, commercial number or operational lines. */
export async function createOrderDraft(
  tx: DbTx,
  s: Scope,
  raw: unknown,
  expectedProposalHash?: string,
  destinationKind?: SaleDestination["kind"],
  externalFreight?: ImportedFreight,
) {
  await requireModule(tx, s);
  const {
    id: draftRequestId,
    immediateSale,
    processProfileKind,
    terms,
    ...input
  } = salesOrderDraftInput.parse(raw);
  const content = normalized(input);
  const requestHash = hash({
    ...content,
    ...(immediateSale && { immediateSale }),
    ...(processProfileKind && { processProfileKind }),
    ...(terms && { terms }),
    ...(destinationKind && { destinationKind }),
    ...(externalFreight && { externalFreight }),
  });
  const where = { ...draftScope(s), draftRequestId };
  const existing = await tx.financeSaleOrder.findFirst({
    where,
    select: draftSelect,
  });
  if (existing) {
    if (expectedProposalHash) throw new DomainError("RETRY_CONFLICT", 409);
    return replay(tx, s, existing, requestHash);
  }

  const prepared = await prepareNewDraft(tx, s, content, {
    immediateSale,
    processProfileKind,
  }, terms, destinationKind, externalFreight);
  if (
    expectedProposalHash &&
    draftProposalHash(s, prepared) !== expectedProposalHash
  )
    throw new DomainError("SALES_DRAFT_PROPOSAL_CHANGED", 409);
  return persistOrderDraft(
    tx,
    s,
    draftRequestId,
    requestHash,
    prepared,
    Boolean(expectedProposalHash),
  );
}

export const recurringOrderDraftSource = z.strictObject({
  partnerId: z.uuid(),
  snapshot: salesOrderDraftSnapshot,
  process: z.strictObject({
    revisionId: z.uuid().nullable(),
    configurationVersion: z.int().nonnegative(),
    kind: salesProcessKind,
    label: z.string().min(1).max(80),
    source: salesProcessSource,
  }),
});

export type RecurringOrderDraftSource = z.output<
  typeof recurringOrderDraftSource
>;

export async function checkRecurringOrderDraftSource(
  tx: DbTx,
  s: Scope,
  { partnerId, snapshot, process }: RecurringOrderDraftSource,
) {
  const partner = await draftCustomer(tx, s, snapshot.customerId);
  if (partner.id !== partnerId)
    throw new DomainError("SALES_RECURRING_SOURCE_CHANGED", 409);
  await resolveSalesProcessProfile(tx, s, { explicitKind: process.kind });
  const lines = await resolveNativeOrderDraftLines(tx, s, {
    ...snapshot,
    lines: snapshot.lines.map((line) => editableLine(visibleLine(line))),
  });
  for (const [index, original] of snapshot.lines.entries()) {
    const current = lines[index]!;
    if (
      hash(original.unitSnapshot ?? legacyDraftUnit(original)) !==
        hash(current.unitSnapshot) ||
      hash(original.setSnapshot) !== hash(current.setSnapshot)
    )
      throw new DomainError("SALES_RECURRING_SOURCE_CHANGED", 409);
  }
  await assertDraftOrderProcessProfile(tx, s, snapshot, process.kind);
}

export async function freezeRecurringOrderDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  expectedVersion: number,
) {
  // The native draft and process-profile transitions take the same row lock.
  const [locked] = await tx.$queryRaw<{ version: number }[]>`
    SELECT version FROM "FinanceSaleOrder"
    WHERE id = ${id}::uuid AND "workspaceId" = ${s.workspaceId}::uuid
      AND "projectId" = ${s.projectId}::uuid AND status = 'draft'
    FOR SHARE
  `;
  if (!locked) throw new DomainError("NOT_FOUND", 404);
  if (locked.version !== expectedVersion)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  const row = await findDraft(tx, s, id);
  const snapshot = salesOrderDraftSnapshot.parse(row.draftSnapshot);
  const assigned = await tx.salesOrderProcessAssignment.findFirst({
    where: { workspaceId: s.workspaceId, projectId: s.projectId, orderId: id },
    orderBy: { sequence: "desc" },
    select: {
      revisionId: true,
      configurationVersion: true,
      kind: true,
      label: true,
      source: true,
    },
  });
  const process =
    assigned ??
    (await resolveSalesProcessProfile(tx, s, {
      baselineKind: baselineDraftProcess(snapshot.lines),
    }));
  if (
    row.immediateSale ||
    process.kind === "direct_sale" ||
    snapshot.promisedDeliveryOn ||
    snapshot.taxContext
  )
    throw new DomainError("SALES_RECURRING_SOURCE_UNSUPPORTED", 409);
  const frozen = recurringOrderDraftSource.parse({
    partnerId: row.draftPartnerId,
    snapshot,
    process,
  });
  await checkRecurringOrderDraftSource(tx, s, frozen);
  return frozen;
}

/** Write the checked template through the normal native draft storage and profile assignment. */
export async function createRecurringOrderDraft(
  tx: DbTx,
  s: Scope,
  draftRequestId: string,
  source: RecurringOrderDraftSource,
) {
  const requestHash = hash({
    operation: "sales.recurring_order.draft",
    ...source,
  });
  return persistOrderDraft(tx, s, draftRequestId, requestHash, source);
}

export async function readOrderDraft(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  return draftView(tx, s, await findDraft(tx, s, id));
}

export async function patchOrderDraft(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  destinationKind?: SaleDestination["kind"],
  externalFreight?: ImportedFreight,
) {
  await requireModule(tx, s);
  const {
    expectedVersion,
    lines: changedLines,
    terms: requestedTerms,
    ...changes
  } = salesOrderDraftPatch.parse(raw);
  const row = await findDraft(tx, s, id);
  const conflict = () => new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  if (row.version !== expectedVersion || row.draftCanceledAt) throw conflict();

  const snapshot = salesOrderDraftSnapshot.parse(row.draftSnapshot);
  const echoedUnits = new Map<
    string,
    NonNullable<StoredLine["unitSnapshot"]>
  >();
  // Existing clients can echo a view line. Always derive its new factor and
  // physical quantity from the saved source and the actual editable input.
  const editableChanges = changedLines?.map(
    ({ unitSnapshot, appliedPrice: _price, taxEvidence: _tax, ...line }) => {
      if (unitSnapshot) echoedUnits.set(line.id.toLowerCase(), unitSnapshot);
      return line;
    },
  );
  const content = normalized({
    ...snapshot,
    ...changes,
    lines:
      editableChanges ??
      snapshot.lines.map((line) => editableLine(visibleLine(line))),
  });
  const sameCustomer = content.customerId === snapshot.customerId;
  const selected = sameCustomer && row.draftPartnerId
    ? { id: row.draftPartnerId, name: snapshot.customerName }
    : await draftCustomer(tx, s, content.customerId);
  // A sparse patch replaces only selected draft values, even when the customer changes.
  // The client can clear or replace the old customer suggestions explicitly.
  const terms = await resolveOrderDraftTerms(tx, s, requestedTerms, snapshot.terms);
  assertFreightOverrideAccess(s, requestedTerms?.freight, snapshot.terms?.freight);
  const tax = await draftTaxInput(
    tx, s, content, selected.id, terms, row.immediateSale, destinationKind, externalFreight,
  );
  const lines = await resolveNativeOrderDraftLines(
    tx, s, content, snapshot.lines, echoedUnits, terms?.contentLanguage,
    { partnerId: selected.id, keepPrior: sameCustomer && content.currency === snapshot.currency },
    tax,
  );
  const shippingAddress = typeof terms?.shippingAddress === "object" && terms.shippingAddress
    ? terms.shippingAddress : content.address;
  const shippingAgreement = await prepareShippingAgreement(tx, s, {
    methodId: terms?.deliveryDetails?.shippingMethod?.id,
    country: shippingAddress.countryCode,
    postalCode: shippingAddress.postalCode,
    currency: content.currency,
    customerId: content.customerId,
    lines,
    terms: terms?.freight,
    external: externalFreight ?? (snapshot.shippingAgreement?.source === "external" &&
      snapshot.shippingAgreement.external && snapshot.shippingAgreement.channelId
      ? { source: "external", channelId: snapshot.shippingAgreement.channelId,
          ...snapshot.shippingAgreement.external,
          reason: snapshot.shippingAgreement.reason ?? "External freight agreement" }
      : undefined),
    at: snapshot.shippingAgreement ? new Date(snapshot.shippingAgreement.evaluatedAt) : undefined,
  });
  const shippingCharge = shippingAgreement ? undefined : await resolveOrderShippingCharge(tx, s, {
    methodId: terms?.deliveryDetails?.shippingMethod?.id,
    currency: content.currency,
    taxContext: tax?.taxContext,
    lines,
  });
  const next = {
    ...content,
    ...(shippingCharge && { shippingCharge }),
    ...(shippingAgreement && { shippingAgreement }),
    ...(tax?.taxContext && { taxContext: tax.taxContext }),
    lines,
    ...(terms && { terms }),
    schemaVersion: snapshot.schemaVersion,
    customerName: selected.name,
  };
  const process = await readSalesOrderProcess(tx, s, id);
  if (process) await assertDraftOrderProcessProfile(tx, s, next, process.kind);
  if (hash(next) === hash(snapshot)) return draftView(tx, s, row);

  const [updated] = await tx.financeSaleOrder.updateManyAndReturn({
    where: { ...draftScope(s), id, version: expectedVersion },
    data: {
      version: { increment: 1 },
      draftPartnerId: selected.id,
      draftSnapshot: json(next),
    },
    select: draftSelect,
  });
  if (!updated) throw conflict();
  await audit(tx, s, "sales.order_draft.updated", id, {
    version: updated.version,
  });
  await auditPriceOverrides(tx, s, id, lines, snapshot.lines);
  return draftView(tx, s, updated);
}

async function auditPriceOverrides(
  tx: DbTx,
  s: Scope,
  orderId: string,
  lines: readonly StoredLine[],
  prior: readonly StoredLine[] = [],
) {
  const previous = new Map(prior.map((line) => [line.id, line.priceEvidence]));
  const approved = lines.filter(
    ({ id, priceEvidence }) => priceEvidence?.override &&
      hash(priceEvidence) !== hash(previous.get(id) ?? null),
  );
  if (approved.length) {
    await audit(tx, s, "sales.order_draft.price_override", orderId, {
      lineIds: approved.map(({ id }) => id),
    });
  }
}

/** Apply a human-confirmed quantity reduction to the native Sales draft. */
export async function cancelCommerceDraft(
  tx: DbTx, scope: Scope, id: string, expectedVersion: number,
  reason: string, requested?: readonly { lineId: string; quantity: string }[],
) {
  await requireModule(tx, scope);
  const row = await findDraft(tx, scope, id);
  if (row.version !== expectedVersion || row.draftCanceledAt)
    throw new DomainError("SALES_ORDER_DRAFT_CONFLICT", 409);
  const snapshot = salesOrderDraftSnapshot.parse(row.draftSnapshot);
  const reductions = new Map(requested?.map(line => [line.lineId, line.quantity]));
  const remaining = requested?.length ? snapshot.lines.flatMap(line => {
    const quantity = reductions.get(line.id);
    const editable = editableLine(visibleLine(line));
    if (!quantity) return [editable];
    reductions.delete(line.id);
    if (compareSalesQuantities(quantity, line.quantity) > 0) throw new DomainError("COMMERCE_CANCELLATION_QUANTITY", 409);
    const next = subtractSalesQuantities(line.quantity, quantity);
    return compareSalesQuantities(next, 0) > 0 ? [{ ...editable, quantity: next }] : [];
  }) : [];
  if (reductions.size) throw new DomainError("COMMERCE_CANCELLATION_POSITION", 409);
  if (remaining.length) await patchOrderDraft(tx, scope, id, { expectedVersion, lines: remaining }, "delivery");
  else await tx.financeSaleOrder.update({
    where: { id, version: expectedVersion },
    data: { draftCanceledAt: new Date(), version: { increment: 1 } },
  });
  await audit(tx, scope, "sales.order_draft.cancellation_confirmed", id, { reason, expectedVersion, lines: requested });
}
