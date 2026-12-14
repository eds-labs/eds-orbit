import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  representativeAssignmentRevisionInput,
  representativeOrderEvent,
  type RepresentativeAssignmentResult,
  type RepresentativeEventReceiptView,
  type RepresentativeOrderEvent,
  type RepresentativeReleaseAssignment,
} from "../../../../../packages/schemas/src/representatives.ts";
import {
  registeredRegistry,
  registeredRepresentativeEventOrders,
  registeredRepresentativeInvoiceSource,
  registeredRepresentativePaymentSource,
  type RepresentativeNativeSource,
} from "../../platform/modules/contributions.ts";
import {
  assertModuleEnabled,
  moduleActive,
} from "../../platform/modules/enforcement.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError } from "../../shared.ts";
import { requirePartnerIdentity } from "../crm/contract.ts";
import { READ, SETTINGS } from "./permissions.ts";

const uuid = z.uuid().toLowerCase();
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});

async function requireProducer(
  tx: DbTx,
  scope: Scope,
  owner: "sales" | "finance",
) {
  const definition = registeredRegistry().modules.find(
    ({ id }) => id === owner,
  );
  const write = definition?.permissions.find(
    ({ key }) => key === `${owner}.write`,
  );
  if (!write) throw new DomainError("REPRESENTATIVE_PRODUCER_UNAVAILABLE", 503);
  authorize(moduleScope(scope, owner), write);
  await assertModuleEnabled(tx, scope, owner);
}

async function assignmentRevision(
  tx: DbTx,
  scope: Scope,
  customerId: string,
  at?: Date,
) {
  return tx.representativeAssignmentRevision.findFirst({
    where: {
      ...tenant(scope),
      customerId,
      ...(at && { effectiveAt: { lte: at } }),
    },
    orderBy: { revision: "desc" },
  });
}

function assignmentView(
  row: Awaited<ReturnType<typeof assignmentRevision>>,
): RepresentativeAssignmentResult {
  if (
    !row?.representativeId ||
    row.ruleKey === null ||
    row.ruleVersion === null
  ) {
    return { status: "unassigned", revision: row?.revision ?? 0 };
  }
  return {
    status: "assigned",
    assignment: {
      id: row.id,
      customerId: row.customerId,
      representativeId: row.representativeId,
      revision: row.revision,
      ruleKey: row.ruleKey,
      ruleVersion: row.ruleVersion,
      effectiveAt: row.effectiveAt.toISOString(),
    },
  };
}

export async function readRepresentativeAssignment(
  tx: DbTx,
  scope: Scope,
  customerId: string,
  at?: Date,
): Promise<RepresentativeAssignmentResult> {
  authorize(moduleScope(scope, "representatives"), READ);
  await assertModuleEnabled(tx, scope, "representatives");
  const customer = uuid.parse(customerId);
  await requirePartnerIdentity(tx, scope, customer);
  return assignmentView(await assignmentRevision(tx, scope, customer, at));
}

/** The HTTP caller uses the standard project write transaction and its lock. */
export async function reviseRepresentativeAssignment(
  tx: DbTx,
  scope: Scope,
  customerId: string,
  raw: unknown,
): Promise<RepresentativeAssignmentResult> {
  authorize(moduleScope(scope, "representatives"), SETTINGS);
  await assertModuleEnabled(tx, scope, "representatives");
  await assertModuleEnabled(tx, scope, "crm");
  const customer = uuid.parse(customerId);
  const { expectedRevision, assignment } =
    representativeAssignmentRevisionInput.parse(raw);
  if (assignment?.representativeId === customer) {
    throw new DomainError("REPRESENTATIVE_CANNOT_BE_CUSTOMER", 422);
  }
  await requirePartnerIdentity(tx, scope, customer);
  if (assignment)
    await requirePartnerIdentity(tx, scope, assignment.representativeId);
  const latest = await assignmentRevision(tx, scope, customer);
  if ((latest?.revision ?? 0) !== expectedRevision) {
    throw new DomainError("REPRESENTATIVE_ASSIGNMENT_REVISION_CONFLICT", 409);
  }
  const row = await tx.representativeAssignmentRevision.create({
    data: {
      ...tenant(scope),
      id: randomUUID(),
      customerId: customer,
      revision: expectedRevision + 1,
      representativeId: assignment?.representativeId ?? null,
      ruleKey: assignment?.ruleKey ?? null,
      ruleVersion: assignment?.ruleVersion ?? null,
      effectiveAt: new Date(
        Math.max(Date.now(), latest ? latest.effectiveAt.getTime() + 1 : 0),
      ),
      recordedBy: scope.userId,
    },
  });
  await audit(tx, scope, "representatives.assignment.revised", row.id, {
    customerId: customer,
    revision: row.revision,
  });
  return assignmentView(row);
}

/** Opaque references for the trusted Sales release transaction, not a user read route. */
export async function resolveAssignmentForRelease(
  tx: DbTx,
  scope: Scope,
  customerId: string,
  at?: Date,
): Promise<RepresentativeReleaseAssignment> {
  await requireProducer(tx, scope, "sales");
  if (!(await moduleActive(tx, scope, "representatives")))
    return { status: "unavailable" };
  const id = uuid.parse(customerId);
  await requirePartnerIdentity(tx, scope, id);
  return assignmentView(
    await assignmentRevision(tx, scope, id, at ?? new Date()),
  );
}

/** Internal synchronous handoff under the source operation's project write lock. */
export async function acceptRepresentativeEvent(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
): Promise<RepresentativeEventReceiptView> {
  const event = representativeOrderEvent.parse(raw);
  const payment = event.kind === "payment_recorded";
  await requireProducer(tx, scope, payment ? "finance" : "sales");
  await assertModuleEnabled(tx, scope, "representatives");
  return recordEventReceipt(tx, scope, event, false);
}

/** Native producer entry point. Availability is optional at the commercial operation. */
export async function acceptRepresentativeNativeEvents(
  tx: DbTx,
  scope: Scope,
  source: RepresentativeNativeSource,
): Promise<void> {
  if (!(await moduleActive(tx, scope, "representatives"))) return;
  const payment = source.kind === "payment_recorded";
  if (payment && !(await moduleActive(tx, scope, "sales"))) return;
  await requireProducer(tx, scope, payment ? "finance" : "sales");
  const locateOrders = registeredRepresentativeEventOrders();
  if (!locateOrders) {
    throw new DomainError("REPRESENTATIVE_PRODUCER_UNAVAILABLE", 503);
  }
  for (const event of await locateOrders(tx, scope, source)) {
    await recordEventReceipt(
      tx,
      scope,
      representativeOrderEvent.parse(event),
      true,
    );
  }
}

async function recordEventReceipt(
  tx: DbTx,
  scope: Scope,
  event: RepresentativeOrderEvent,
  native: boolean,
): Promise<RepresentativeEventReceiptView> {
  const payment = event.kind === "payment_recorded";
  const project = tenant(scope);
  const identity = {
    ...project,
    kind: event.kind,
    sourceId: event.sourceId,
    orderId: event.orderId,
  };
  const originalSourceId =
    event.kind === "invoice_issued" ? null : event.originalSourceId;
  const previous = await tx.representativeEventReceipt.findFirst({
    where: identity,
  });
  if (previous) {
    if (
      previous.schemaVersion !== event.schemaVersion ||
      previous.releaseVersion !== event.releaseVersion ||
      previous.assignmentRevisionId !== event.assignmentRevisionId ||
      previous.originalSourceId !== originalSourceId
    ) {
      throw new DomainError("REPRESENTATIVE_EVENT_CONFLICT", 409);
    }
    return { status: "replayed", receiptId: previous.id };
  }

  const originalIdentity = originalSourceId
    ? {
        ...project,
        kind: "invoice_issued",
        sourceId: originalSourceId,
        orderId: event.orderId,
      }
    : null;
  const original = originalIdentity
    ? await tx.representativeEventReceipt.findFirst({ where: originalIdentity })
    : null;
  if (
    original &&
    (original.schemaVersion !== event.schemaVersion ||
      original.releaseVersion !== event.releaseVersion ||
      original.assignmentRevisionId !== event.assignmentRevisionId ||
      original.originalSourceId !== null)
  ) {
    throw new DomainError("REPRESENTATIVE_EVENT_CONFLICT", 409);
  }
  if (originalIdentity && !original && !native) {
    throw new DomainError("REPRESENTATIVE_EVENT_ORIGINAL_REQUIRED", 409);
  }

  const invoiceSource = registeredRepresentativeInvoiceSource();
  const paymentSource = registeredRepresentativePaymentSource();
  if (!invoiceSource || (payment && !paymentSource)) {
    throw new DomainError("REPRESENTATIVE_PRODUCER_UNAVAILABLE", 503);
  }
  const {
    customerId,
    releasedAt,
    financeInvoiceId,
    frozenAssignmentRevisionId,
  } = await invoiceSource(tx, scope, event);
  if (native && frozenAssignmentRevisionId !== event.assignmentRevisionId) {
    throw new DomainError("REPRESENTATIVE_ASSIGNMENT_NOT_FOUND", 404);
  }
  if (payment) {
    if (!financeInvoiceId || !paymentSource) {
      throw new DomainError("REPRESENTATIVE_EVENT_SOURCE_NOT_FOUND", 404);
    }
    await paymentSource(tx, scope, event.sourceId, financeInvoiceId);
  }

  const assignment = frozenAssignmentRevisionId
    ? await tx.representativeAssignmentRevision.findFirst({
        where: {
          ...project,
          id: frozenAssignmentRevisionId,
          customerId,
          effectiveAt: { lte: releasedAt },
        },
      })
    : await assignmentRevision(tx, scope, customerId, releasedAt);
  if (
    !assignment?.representativeId ||
    assignment.id !== event.assignmentRevisionId
  ) {
    throw new DomainError("REPRESENTATIVE_ASSIGNMENT_NOT_FOUND", 404);
  }
  if (originalIdentity && !original) {
    // The verified native follow-up may encounter issuance during an AP07
    // outage. Record the persisted issue under its original identity.
    await tx.representativeEventReceipt.create({
      data: {
        ...originalIdentity,
        id: randomUUID(),
        originalSourceId: null,
        schemaVersion: event.schemaVersion,
        releaseVersion: event.releaseVersion,
        assignmentRevisionId: assignment.id,
      },
      select: { id: true },
    });
  }
  const receipt = await tx.representativeEventReceipt.create({
    data: {
      ...identity,
      id: randomUUID(),
      originalSourceId,
      schemaVersion: event.schemaVersion,
      releaseVersion: event.releaseVersion,
      assignmentRevisionId: assignment.id,
    },
    select: { id: true },
  });
  return { status: "accepted", receiptId: receipt.id };
}
