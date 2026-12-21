import { z } from "zod";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesRecurringConfirmInput,
  salesRecurringPeriod,
  salesRecurringPreview,
  salesRecurringPreviewInput,
  salesRecurringSaveInput,
  salesRecurringStateInput,
  salesRecurringStatus,
  salesRecurringTemplate,
  type SalesRecurringList,
  type SalesRecurringPeriod,
} from "../../../../../packages/schemas/src/sales-recurring-orders.ts";
import type { SchedulerContribution } from "../../platform/jobs/types.ts";
import { actorScope } from "../../platform/tenancy/member-scope.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { audit, create, DomainError, hash, update } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { salesLineTotals } from "./line-amounts.ts";
import {
  SALES_RECURRING_PERIOD_KIND,
  SALES_RECURRING_TEMPLATE_KIND,
} from "./manifest.ts";
import {
  checkRecurringOrderDraftSource,
  createRecurringOrderDraft,
  freezeRecurringOrderDraft,
  recurringOrderDraftSource,
} from "./order-drafts.ts";
import { SETTINGS, WRITE } from "./permissions.ts";
import {
  nextRecurringOrderSlot,
  recurringOrderDate,
  recurringOrderPeriod,
  recurringOrderSlot,
} from "./recurring-order-calendar.ts";

const common = salesRecurringSaveInput.omit({
  id: true,
  expectedVersion: true,
  confirmed: true,
});
const storedTemplate = common.extend({
  status: salesRecurringStatus,
  approvedBy: z.string().min(1),
  approvedAt: z.iso.datetime(),
  source: recurringOrderDraftSource,
  saveHash: z.string().length(64),
});
const storedPeriod = salesRecurringPeriod.extend({
  templateId: z.uuid(),
  approvalHash: z.string().length(64).optional(),
  approvedBy: z.string().min(1).optional(),
});

type Template = z.output<typeof storedTemplate>;
type TemplateRow = { id: string; version: number; data: unknown };
type Period = z.output<typeof storedPeriod>;
const maxTemplates = 50;
const recentPeriods = 24;
const maxVersion = 2_147_483_647;
const tenant = ({ workspaceId, projectId }: Scope) => ({
  workspaceId,
  projectId,
});
const templateWhere = (scope: Scope) => ({
  ...tenant(scope),
  kind: SALES_RECURRING_TEMPLATE_KIND,
});
const underTemplate = (scope: Scope, id: string) => ({
  ...tenant(scope),
  kind: SALES_RECURRING_PERIOD_KIND,
  data: { path: ["templateId"], equals: id },
});
const selectTemplate = { id: true, version: true, data: true } as const;

export function recurringPilotEnabled(scope: Pick<Scope, "projectId">) {
  const config = loadConfig();
  return (
    config.EXECUTION_MODE === "test" &&
    config.ENABLE_EXTERNAL_WRITES === "false" &&
    config.ORBIT_SALES_RECURRING_PILOT_PROJECT_ID === scope.projectId
  );
}

async function assertOwner(tx: DbTx, s: Scope) {
  authorize(s, SETTINGS);
  await requireModule(tx, s);
}

async function assertPilotOwner(tx: DbTx, s: Scope) {
  await assertOwner(tx, s);
  if (!recurringPilotEnabled(s))
    throw new DomainError("SALES_RECURRING_PILOT_UNAVAILABLE", 404);
}

async function lockTemplate(tx: DbTx, s: Scope, id: string) {
  const key = `sales:recurring:${s.workspaceId}:${s.projectId}:${id}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

async function findTemplate(tx: DbTx, s: Scope, id: string) {
  return tx.entity.findFirst({
    where: { ...templateWhere(s), id },
    select: selectTemplate,
  });
}

async function requireTemplate(tx: DbTx, s: Scope, id: string) {
  const row = await findTemplate(tx, s, id);
  if (!row) throw new DomainError("NOT_FOUND", 404);
  return row;
}

const conflict = () =>
  new DomainError("SALES_RECURRING_TEMPLATE_CONFLICT", 409);
function exactVersion(row: TemplateRow, expectedVersion: number) {
  if (row.version !== expectedVersion) throw conflict();
}

function periodView({
  templateId: _template,
  approvalHash: _hash,
  approvedBy: _actor,
  ...period
}: Period) {
  return salesRecurringPeriod.parse(period);
}

async function templateView(tx: DbTx, s: Scope, row: TemplateRow) {
  const template = storedTemplate.parse(row.data);
  const recent = await tx.entity.findMany({
    where: underTemplate(s, row.id),
    select: { data: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: recentPeriods,
  });
  return salesRecurringTemplate.parse({
    id: row.id,
    version: row.version,
    ...common.parse({
      title: template.title,
      sourceDraftId: template.sourceDraftId,
      sourceDraftVersion: template.sourceDraftVersion,
      startsOn: template.startsOn,
      endsOn: template.endsOn,
    }),
    status: template.status,
    customerName: template.source.snapshot.customerName,
    currency: template.source.snapshot.currency,
    processKind: template.source.process.kind,
    approvedBy: template.approvedBy,
    approvedAt: template.approvedAt,
    periods: recent.map(({ data }) => periodView(storedPeriod.parse(data))),
  });
}

export async function listRecurringOrders(
  tx: DbTx,
  s: Scope,
): Promise<SalesRecurringList> {
  await assertOwner(tx, s);
  if (!recurringPilotEnabled(s)) return { active: false, items: [] };
  const rows = await tx.entity.findMany({
    where: templateWhere(s),
    select: selectTemplate,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: maxTemplates,
  });
  return {
    active: true,
    items: await Promise.all(rows.map((row) => templateView(tx, s, row))),
  };
}

export async function saveRecurringOrder(tx: DbTx, s: Scope, raw: unknown) {
  await assertPilotOwner(tx, s);
  const {
    id,
    expectedVersion,
    confirmed: _confirmed,
    ...input
  } = salesRecurringSaveInput.parse(raw);
  if (
    input.startsOn < "1000-01-01" ||
    input.endsOn > "9999-12-31" ||
    input.startsOn > input.endsOn
  )
    throw new DomainError("SALES_RECURRING_WINDOW_INVALID", 422);
  if (!expectedVersion) {
    // Limit creation under a project lock. Template edits need only their own lock.
    const key = `sales:recurring-limit:${s.workspaceId}:${s.projectId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  await lockTemplate(tx, s, id);
  const row = await findTemplate(tx, s, id);
  const saveHash = hash({ id, expectedVersion, actor: s.userId, ...input });
  if (row) {
    const previous = storedTemplate.parse(row.data);
    if (previous.saveHash === saveHash) return templateView(tx, s, row);
    exactVersion(row, expectedVersion);
    if (previous.status === "withdrawn")
      throw new DomainError("SALES_RECURRING_TEMPLATE_INACTIVE", 409);
  } else if (expectedVersion) {
    throw new DomainError("NOT_FOUND", 404);
  } else if (
    (await tx.entity.count({ where: templateWhere(s) })) >= maxTemplates
  ) {
    throw new DomainError("SALES_RECURRING_TEMPLATE_LIMIT", 409);
  }
  if (row?.version === maxVersion) throw conflict();
  const source = await freezeRecurringOrderDraft(
    tx,
    s,
    input.sourceDraftId,
    input.sourceDraftVersion,
  );
  const value = storedTemplate.parse({
    ...input,
    status: "active",
    approvedBy: s.userId,
    approvedAt: new Date().toISOString(),
    saveHash,
    source,
  });
  let saved: TemplateRow;
  if (row) {
    saved = await update(tx, s, row, value);
  } else {
    const data = value as Prisma.InputJsonObject;
    const created = await tx.entity.createManyAndReturn({
      data: {
        id,
        ...templateWhere(s),
        data,
      },
      skipDuplicates: true,
    });
    if (!created.length) throw conflict();
    await tx.entityVersion.create({
      data: {
        ...tenant(s),
        entityId: id,
        version: 1,
        data,
      },
    });
    saved = created[0]!;
  }
  await audit(tx, s, "sales.recurring_order.approved", id, {
    version: saved.version,
    sourceDraftId: input.sourceDraftId,
    sourceDraftVersion: input.sourceDraftVersion,
  });
  return templateView(tx, s, saved);
}

export async function setRecurringOrderState(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await assertPilotOwner(tx, s);
  const { status, expectedVersion } = salesRecurringStateInput.parse(raw);
  await lockTemplate(tx, s, id);
  const row = await requireTemplate(tx, s, id);
  const template = storedTemplate.parse(row.data);
  if (
    template.status === status &&
    (row.version === expectedVersion || row.version === expectedVersion + 1)
  )
    return templateView(tx, s, row);
  exactVersion(row, expectedVersion);
  if (row.version === maxVersion) throw conflict();
  if (template.status === "withdrawn")
    throw new DomainError("SALES_RECURRING_TEMPLATE_INACTIVE", 409);
  const changed = await update(tx, s, row, { ...template, status });
  await audit(tx, s, "sales.recurring_order.state_changed", id, {
    version: changed.version,
    status,
  });
  return templateView(tx, s, changed);
}

async function findPeriod(tx: DbTx, s: Scope, id: string, period: string) {
  const row = await tx.entity.findFirst({
    where: {
      ...underTemplate(s, id),
      AND: { data: { path: ["period"], equals: period } },
    },
    select: { data: true },
  });
  return row ? storedPeriod.parse(row.data) : null;
}

function requestId(s: Scope, templateId: string, period: string) {
  const digest = hash({
    operation: "sales.recurring_order.run",
    ...tenant(s),
    templateId,
    period,
  });
  const variant = ((Number.parseInt(digest[16]!, 16) & 3) | 8).toString(16);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-${variant}${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

async function currentActor(tx: DbTx, s: Scope, actor: string) {
  const current = await actorScope(s.workspaceId, s.projectId, actor);
  if (!current) throw new DomainError("SALES_RECURRING_ACTOR_UNAVAILABLE", 403);
  const resolved = moduleScope(current, "sales");
  authorize(resolved, WRITE, "SALES_RECURRING_ACTOR_UNAVAILABLE");
  await requireModule(tx, resolved);
  return resolved;
}

async function projectCanRun(tx: DbTx, s: Scope) {
  const current = await tx.project.findFirst({
    where: { id: s.projectId, workspaceId: s.workspaceId },
    select: { paused: true },
  });
  return current?.paused === false;
}

async function lockRunningProject(tx: DbTx, s: Scope) {
  // Period inserts can also update Project.workDueAt through the Entity trigger.
  const [project] = await tx.$queryRaw<{ paused: boolean }[]>`
    SELECT paused FROM "Project"
    WHERE id = ${s.projectId}::uuid AND "workspaceId" = ${s.workspaceId}::uuid
    FOR NO KEY UPDATE
  `;
  return project?.paused === false;
}

function assertProjectRunning(running: boolean) {
  if (!running) throw new DomainError("SALES_RECURRING_PROJECT_PAUSED", 409);
}

async function persistPeriod(
  tx: DbTx,
  actor: Scope,
  row: TemplateRow,
  template: Template,
  period: string,
  at: Date,
  approval?: { approvalHash: string; approvedBy: string },
): Promise<SalesRecurringPeriod> {
  const order = await createRecurringOrderDraft(
    tx,
    actor,
    requestId(actor, row.id, period),
    template.source,
  );
  const receipt = storedPeriod.parse({
    templateId: row.id,
    templateVersion: row.version,
    period,
    orderId: order.id,
    createdAt: at.toISOString(),
    mode: approval ? "backfill" : "schedule",
    ...approval,
  });
  await create(tx, actor, SALES_RECURRING_PERIOD_KIND, receipt);
  await audit(
    tx,
    actor,
    "sales.recurring_order.created",
    row.id,
    periodView(receipt),
  );
  return periodView(receipt);
}

function backfillSlot(template: Template, period: string, at: Date) {
  if (template.status !== "active" || recurringOrderDate(at) > template.endsOn)
    throw new DomainError("SALES_RECURRING_TEMPLATE_INACTIVE", 409);
  const slot = recurringOrderSlot(period, template);
  if (!slot || period >= recurringOrderPeriod(at))
    throw new DomainError("SALES_RECURRING_PERIOD_UNAVAILABLE", 409);
  return slot;
}

function backfillHash(s: Scope, row: TemplateRow, period: string) {
  return hash({
    operation: "sales.recurring_order.backfill",
    ...tenant(s),
    actor: s.userId,
    id: row.id,
    version: row.version,
    period,
    snapshot: row.data,
  });
}

export async function previewRecurringOrderBackfill(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  at = new Date(),
) {
  await assertPilotOwner(tx, s);
  const { expectedVersion, period } = salesRecurringPreviewInput.parse(raw);
  const row = await requireTemplate(tx, s, id);
  exactVersion(row, expectedVersion);
  const template = storedTemplate.parse(row.data);
  const slot = backfillSlot(template, period, at);
  const saved = await findPeriod(tx, s, id, period);
  if (!saved) {
    assertProjectRunning(await projectCanRun(tx, s));
    await checkRecurringOrderDraftSource(tx, s, template.source);
  }
  const { currency, lines, shippingCharge } = template.source.snapshot;
  return salesRecurringPreview.parse({
    currency,
    lines: lines.map(
      ({
        id,
        description,
        unit,
        quantity,
        unitNet,
        discountBasisPoints,
        taxBasisPoints,
      }) => ({
        id,
        description,
        unit,
        quantity,
        unitNet,
        discountBasisPoints,
        taxBasisPoints,
      }),
    ),
    totals: salesLineTotals({ currency, lines, shippingCharge }).totals,
    templateId: id,
    templateVersion: row.version,
    period,
    scheduledAt: slot.at.toISOString(),
    title: template.title,
    customerName: template.source.snapshot.customerName,
    approvalHash: backfillHash(s, row, period),
    ...(saved && { existing: periodView(saved) }),
  });
}

export async function confirmRecurringOrderBackfill(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
  at = new Date(),
) {
  await assertPilotOwner(tx, s);
  const { expectedVersion, period, approvalHash } =
    salesRecurringConfirmInput.parse(raw);
  const running = await lockRunningProject(tx, s);
  await lockTemplate(tx, s, id);
  const row = await requireTemplate(tx, s, id);
  const saved = await findPeriod(tx, s, id, period);
  if (
    saved?.approvalHash === approvalHash &&
    saved.approvedBy === s.userId &&
    expectedVersion === saved.templateVersion
  )
    return periodView(saved);
  exactVersion(row, expectedVersion);
  if (approvalHash !== backfillHash(s, row, period))
    throw new DomainError("SALES_RECURRING_APPROVAL_CONFLICT", 409);
  if (saved) return periodView(saved);
  assertProjectRunning(running);
  const template = storedTemplate.parse(row.data);
  backfillSlot(template, period, at);
  await checkRecurringOrderDraftSource(tx, s, template.source);
  return persistPeriod(tx, s, row, template, period, at, {
    approvalHash,
    approvedBy: s.userId,
  });
}

function eligibleSlot(template: Template, at: Date) {
  if (template.status !== "active") return null;
  const slot = recurringOrderSlot(recurringOrderPeriod(at), template);
  return slot && slot.day === recurringOrderDate(at) && slot.at <= at
    ? slot
    : null;
}

const activeWhere = (s: Scope) => ({
  ...templateWhere(s),
  data: { path: ["status"], equals: "active" as const },
});

export const recurringOrderScheduler: SchedulerContribution = {
  async sweep(tx, s, at) {
    if (!recurringPilotEnabled(s) || !(await projectCanRun(tx, s)))
      return { queued: 0 };
    const candidates = await tx.entity.findMany({
      where: activeWhere(s),
      select: selectTemplate,
      orderBy: { id: "asc" },
      take: maxTemplates,
    });
    let count = 0;
    for (const candidate of candidates) {
      if (!eligibleSlot(storedTemplate.parse(candidate.data), at)) continue;
      if (!(await lockRunningProject(tx, s))) break;
      await lockTemplate(tx, s, candidate.id);
      const row = await requireTemplate(tx, s, candidate.id);
      const template = storedTemplate.parse(row.data);
      const slot = eligibleSlot(template, at);
      if (!slot || (await findPeriod(tx, s, row.id, slot.period))) continue;
      let actor: Scope;
      try {
        actor = await currentActor(tx, s, template.approvedBy);
        await checkRecurringOrderDraftSource(tx, actor, template.source);
      } catch (issue) {
        if (
          issue instanceof DomainError &&
          [403, 404, 409, 422].includes(issue.status)
        )
          continue;
        throw issue;
      }
      await persistPeriod(tx, actor, row, template, slot.period, at);
      count++;
    }
    return { queued: count };
  },
  async nextDueAt(tx, s, at) {
    if (!recurringPilotEnabled(s) || !(await projectCanRun(tx, s))) return null;
    const rows = await tx.entity.findMany({
      where: activeWhere(s),
      select: { data: true },
      take: maxTemplates,
    });
    let next: Date | null = null;
    for (const { data } of rows) {
      const candidate = nextRecurringOrderSlot(
        at,
        storedTemplate.parse(data),
      )?.at;
      if (candidate && (!next || candidate < next)) next = candidate;
    }
    return next;
  },
};
