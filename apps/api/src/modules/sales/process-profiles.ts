import { randomUUID } from "node:crypto";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import { json } from "../../../../../packages/module-contracts/src/domain-values.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesOrderDraftSnapshot } from "../../../../../packages/schemas/src/sales-order-draft.ts";
import {
  SALES_PROCESS_PREPAYMENT_REQUIRED,
  salesOrderProcessProfile,
  salesProcessChangeApplyInput,
  salesProcessChangeInput,
  salesProcessChangePreview,
  salesProcessSettingsInput,
  salesProcessSettingsView,
  type SalesOrderProcessProfile,
  type SalesProcessChangeInput,
  type SalesProcessKind,
  type SalesProcessSettingsProfile,
  type SalesProcessSource,
} from "../../../../../packages/schemas/src/sales-process-profiles.ts";
import { moduleActive } from "../../platform/modules/enforcement.ts";
import { f06AdvanceProfileEnabled } from "../../platform/modules/f06-advance-profile.ts";
import { authorize, can } from "../../platform/tenancy/permissions.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import { f06AdvanceLedgerReady } from "../finance/contract.ts";
import { requireModule } from "./gate.ts";
import { assertDraftOrderProcessProfile } from "./order-process-policy.ts";
import { SETTINGS, WRITE } from "./permissions.ts";

const maxVersion = 2_147_483_647;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const coreProfiles: readonly SalesProcessSettingsProfile[] = [
  { kind: "b2b", label: "B2B", enabled: true },
  { kind: "prepayment", label: "Vorkasse", enabled: true },
  { kind: "service", label: "Dienstleistung", enabled: true },
  { kind: "direct_sale", label: "Direktverkauf", enabled: true },
];

type Configuration = {
  revisionId: string | null;
  version: number;
  defaultKind: SalesProcessKind;
  profiles: readonly SalesProcessSettingsProfile[];
};

export type ResolvedSalesProcessProfile = {
  revisionId: string | null;
  configurationVersion: number;
  kind: SalesProcessKind;
  label: string;
  source: SalesProcessSource;
};

async function configuration(tx: DbTx, scope: Scope): Promise<Configuration> {
  const saved = await tx.salesProcessProfileRevision.findFirst({
    where: tenant(scope),
    orderBy: { version: "desc" },
    select: { id: true, version: true, defaultKind: true, profiles: true },
  });
  if (!saved)
    return {
      revisionId: null,
      version: 0,
      defaultKind: "b2b",
      profiles: coreProfiles,
    };
  const parsed = salesProcessSettingsInput.safeParse({
    expectedVersion: saved.version,
    defaultKind: saved.defaultKind,
    profiles: saved.profiles,
  });
  if (!parsed.success)
    throw new DomainError("SALES_PROCESS_SETTINGS_INVALID", 409);
  return {
    revisionId: saved.id,
    version: saved.version,
    defaultKind: parsed.data.defaultKind,
    profiles: parsed.data.profiles,
  };
}

export async function salesProcessPrepaymentAvailable(tx: DbTx, scope: Scope) {
  return (
    f06AdvanceProfileEnabled(scope) &&
    (await moduleActive(tx, scope, "finance")) &&
    (await moduleActive(tx, scope, "inventory")) &&
    (await f06AdvanceLedgerReady(tx, scope))
  );
}

/** Revalidate capabilities of a frozen profile without replacing its reviewed configuration. */
export async function assertSalesProcessProfileAvailable(
  tx: DbTx,
  scope: Scope,
  kind: SalesProcessKind,
) {
  await requireModule(tx, scope);
  if (
    kind === "prepayment" &&
    !(await salesProcessPrepaymentAvailable(tx, scope))
  )
    throw new DomainError("SALES_PROCESS_PROFILE_UNAVAILABLE", 409);
}

async function settingsView(tx: DbTx, scope: Scope, current: Configuration) {
  const available = await salesProcessPrepaymentAvailable(tx, scope);
  return salesProcessSettingsView.parse({
    version: current.version,
    defaultKind: current.defaultKind,
    profiles: current.profiles.map((profile) => ({
      ...profile,
      available: profile.kind !== "prepayment" || available,
    })),
    canManage: can(scope, SETTINGS),
  });
}

export async function readProcessSettings(tx: DbTx, scope: Scope) {
  await requireModule(tx, scope);
  return settingsView(tx, scope, await configuration(tx, scope));
}

export async function updateProcessSettings(
  tx: DbTx,
  scope: Scope,
  raw: unknown,
) {
  authorize(scope, SETTINGS);
  const input = salesProcessSettingsInput.parse(raw);
  const current = await configuration(tx, scope);
  if (
    current.version !== input.expectedVersion ||
    current.version >= maxVersion
  )
    throw new DomainError("SALES_PROCESS_SETTINGS_CONFLICT", 409);
  await assertSalesProcessProfileAvailable(tx, scope, input.defaultKind);

  const profiles = coreProfiles.map(({ kind }) =>
    input.profiles.find((item) => item.kind === kind)!,
  );
  const revision = await tx.salesProcessProfileRevision.create({
    data: {
      id: randomUUID(),
      ...tenant(scope),
      version: current.version + 1,
      defaultKind: input.defaultKind,
      profiles: json(profiles),
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.process_profiles.configured", revision.id, {
    version: revision.version,
    defaultKind: input.defaultKind,
  });
  return settingsView(tx, scope, {
    revisionId: revision.id,
    version: revision.version,
    defaultKind: input.defaultKind,
    profiles,
  });
}

type ProcessSelection = {
  explicitKind?: SalesProcessKind;
  nativeKind?: SalesProcessKind;
  baselineKind?: SalesProcessKind;
};

/** The explicit native command can identify its lane before considering the project default. */
export async function resolveSalesProcessProfile(
  tx: DbTx,
  scope: Scope,
  { explicitKind, nativeKind, baselineKind }: ProcessSelection = {},
): Promise<ResolvedSalesProcessProfile> {
  if (explicitKind && nativeKind && explicitKind !== nativeKind)
    throw new DomainError("SALES_PROCESS_PROFILE_SELECTION_CONFLICT", 409);
  const current = await configuration(tx, scope);
  const inferred =
    nativeKind ?? (current.version === 0 ? baselineKind : undefined);
  const kind = explicitKind ?? inferred ?? current.defaultKind;
  const profile = current.profiles.find((item) => item.kind === kind);
  if (!profile?.enabled)
    throw new DomainError("SALES_PROCESS_PROFILE_DISABLED", 409);
  await assertSalesProcessProfileAvailable(tx, scope, kind);
  return {
    revisionId: current.revisionId,
    configurationVersion: current.version,
    kind,
    label: profile.label,
    source: explicitKind
      ? "explicit"
      : inferred
        ? "native_default"
        : "project_default",
  };
}

async function appendAssignment(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  sequence: number,
  profile: ResolvedSalesProcessProfile,
) {
  const assignment = await tx.salesOrderProcessAssignment.create({
    data: {
      id: randomUUID(),
      ...tenant(scope),
      orderId,
      sequence,
      ...profile,
      createdBy: scope.userId,
    },
  });
  await audit(tx, scope, "sales.order_process.assigned", orderId, {
    assignmentId: assignment.id,
    kind: profile.kind,
    sequence,
    configurationVersion: profile.configurationVersion,
    source: profile.source,
  });
}

/** Freeze the profile in the same project transaction as native order creation. */
export function persistSalesOrderProcess(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  profile: ResolvedSalesProcessProfile,
) {
  return appendAssignment(tx, scope, orderId, 1, profile);
}

async function activeAssignment(tx: DbTx, scope: Scope, orderId: string) {
  return tx.salesOrderProcessAssignment.findFirst({
    where: { ...tenant(scope), orderId },
    orderBy: { sequence: "desc" },
    select: {
      id: true,
      sequence: true,
      kind: true,
      label: true,
      configurationVersion: true,
      source: true,
    },
  });
}

async function processOrder(tx: DbTx, scope: Scope, orderId: string) {
  return tx.financeSaleOrder.findFirst({
    where: { ...tenant(scope), id: orderId },
    select: {
      id: true,
      version: true,
      status: true,
      offerId: true,
      immediateSale: true,
      draftSnapshot: true,
    },
  });
}

type ProcessOrder = NonNullable<Awaited<ReturnType<typeof processOrder>>>;

function canSwitch(scope: Scope, order: ProcessOrder) {
  return (
    can(scope, WRITE) &&
    order.status === "draft" &&
    order.offerId === null &&
    !order.immediateSale &&
    order.version < maxVersion
  );
}

function profileView(
  {
    kind,
    label,
    configurationVersion,
    source,
  }: {
    kind: string;
    label: string;
    configurationVersion: number;
    source: string;
  },
  canChange: boolean,
): SalesOrderProcessProfile {
  return salesOrderProcessProfile.parse({
    kind,
    label,
    configurationVersion,
    source,
    canChange,
    ...(kind === "prepayment" && {
      advanceRequired: SALES_PROCESS_PREPAYMENT_REQUIRED,
    }),
  });
}

/** An unassigned historical order stays untouched and has no invented profile. */
export async function readSalesOrderProcess(
  tx: DbTx,
  scope: Scope,
  orderId: string,
) {
  const current = await activeAssignment(tx, scope, orderId);
  if (!current) return undefined;
  const order = await processOrder(tx, scope, orderId);
  if (!order) throw new DomainError("NOT_FOUND", 404);
  return profileView(current, canSwitch(scope, order));
}

async function prepareChange(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  input: SalesProcessChangeInput,
) {
  const order = await processOrder(tx, scope, orderId);
  if (!order) throw new DomainError("NOT_FOUND", 404);
  if (order.version !== input.expectedVersion)
    throw new DomainError("SALES_ORDER_PROCESS_VERSION_CONFLICT", 409);
  if (!canSwitch(scope, order) || input.kind === "direct_sale")
    throw new DomainError("SALES_ORDER_PROCESS_CHANGE_UNAVAILABLE", 409);

  const draft = salesOrderDraftSnapshot.safeParse(order.draftSnapshot);
  if (!draft.success) throw new DomainError("SALES_ORDER_DRAFT_INVALID", 409);
  const profile = await resolveSalesProcessProfile(tx, scope, {
    explicitKind: input.kind,
  });
  await assertDraftOrderProcessProfile(tx, scope, draft.data, profile.kind);
  const existing = await activeAssignment(tx, scope, orderId);
  const approvalHash = hash({
    operation: "sales.order_process.change",
    ...tenant(scope),
    actorId: scope.userId,
    orderId,
    expectedVersion: order.version,
    assignmentId: existing?.id ?? null,
    profile,
  });
  return { order, existing, profile, approvalHash };
}

export async function previewProcessChange(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
) {
  authorize(scope, WRITE);
  const { order, profile, approvalHash } = await prepareChange(
    tx,
    scope,
    orderId,
    salesProcessChangeInput.parse(raw),
  );
  return salesProcessChangePreview.parse({
    expectedVersion: order.version,
    target: profileView(profile, true),
    approvalHash,
  });
}

export async function applyProcessChange(
  tx: DbTx,
  scope: Scope,
  orderId: string,
  raw: unknown,
) {
  authorize(scope, WRITE);
  const { expectedVersion, kind, approvalHash } =
    salesProcessChangeApplyInput.parse(raw);
  const {
    existing,
    profile,
    approvalHash: expectedHash,
  } = await prepareChange(tx, scope, orderId, { expectedVersion, kind });
  if (approvalHash !== expectedHash)
    throw new DomainError("SALES_ORDER_PROCESS_APPROVAL_CONFLICT", 409);
  const sequence = (existing?.sequence ?? 0) + 1;
  if (sequence > maxVersion)
    throw new DomainError("SALES_ORDER_PROCESS_VERSION_CONFLICT", 409);
  const { count } = await tx.financeSaleOrder.updateMany({
    where: {
      ...tenant(scope),
      id: orderId,
      version: expectedVersion,
      status: "draft",
      offerId: null,
      immediateSale: false,
    },
    data: { version: { increment: 1 } },
  });
  if (!count)
    throw new DomainError("SALES_ORDER_PROCESS_VERSION_CONFLICT", 409);
  await appendAssignment(tx, scope, orderId, sequence, profile);
  return profileView(profile, expectedVersion + 1 < maxVersion);
}
