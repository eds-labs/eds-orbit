import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import { z } from "zod";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  salesCockpitQuery,
  type SalesCockpit,
  type SalesCockpitTask,
  type SalesCockpitTeam,
} from "../../../../../packages/schemas/src/sales-cockpit.ts";
import { offerCompanyLinkProjection } from "../crm/contract.ts";
import { readSalesOpenReceivables } from "../finance/contract.ts";
import { DomainError } from "../../shared.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { readSalesBacklogProjection } from "./backlog.ts";
import { listOpenSalesDiscountApprovals } from "./discount-approvals.ts";
import { customerEmployeeChoices } from "./customer-master.ts";
import { requireModule } from "./gate.ts";
import { readReadyDeliveryInvoiceReferences } from "./invoice-drafts.ts";
import { WRITE } from "./permissions.ts";

type SalesWork = {
  id: string;
  reference: string;
  subject: string | null;
  dueOn: string | null;
  employeeId: string | null;
};

type Candidate = Omit<SalesCockpitTask, "priority" | "owner"> & {
  employeeId?: string | null;
  team: SalesCockpitTeam;
};

async function offerTasks(
  tx: DbTx,
  s: Scope,
  utcDay: string,
): Promise<Candidate[]> {
  const rows = await tx.$queryRaw<SalesWork[]>`
    SELECT offer.id, offer."externalKey" AS reference,
           CASE WHEN jsonb_typeof(offer.snapshot #> '{recipient,name}') = 'string'
             THEN NULLIF(offer.snapshot #>> '{recipient,name}', '') END AS subject,
           to_char(offer."validThrough", 'YYYY-MM-DD') AS "dueOn",
           customer."assignedEmployeeUserId" AS "employeeId"
    FROM "FinanceSaleOffer" offer
    LEFT JOIN (${offerCompanyLinkProjection(s)}) company ON company.id = offer."companyId"
    LEFT JOIN "SalesCustomerProfile" customer
      ON (customer."workspaceId", customer."projectId", customer."partnerId") =
         (offer."workspaceId", offer."projectId", company."counterpartyId")
      AND customer.active
    WHERE offer."workspaceId" = ${s.workspaceId}::uuid
      AND offer."projectId" = ${s.projectId}::uuid
      AND offer."acceptedAt" IS NULL AND offer."rejectedAt" IS NULL
      AND (NOT offer."managedLifecycle" OR offer."releasedAt" IS NOT NULL)
      AND (offer."validThrough" IS NULL OR offer."validThrough" >= ${utcDay}::date)
      AND NOT EXISTS (
        SELECT 1 FROM "FinanceSaleOffer" successor
        WHERE (successor."workspaceId", successor."projectId", successor."externalKey") =
              (offer."workspaceId", offer."projectId", offer."externalKey")
          AND successor.revision > offer.revision
      )
  `;
  return rows.map(({ id, ...row }) => ({
    ...row,
    id: `offer_follow_up:${id}`,
    kind: "offer_follow_up",
    cause: "offer_waiting",
    team: "sales",
    action: { kind: "offer", id },
  }));
}

async function draftTasks(
  tx: DbTx,
  s: Scope,
  limit?: number,
): Promise<Candidate[]> {
  const rows = await tx.$queryRaw<SalesWork[]>`
    SELECT sale.id, sale."externalKey" AS reference,
           CASE WHEN jsonb_typeof(sale."draftSnapshot" -> 'customerName') = 'string'
             THEN NULLIF(sale."draftSnapshot" ->> 'customerName', '') END AS subject,
           sale."draftSnapshot" ->> 'promisedDeliveryOn' AS "dueOn",
           customer."assignedEmployeeUserId" AS "employeeId"
    FROM "FinanceSaleOrder" sale
    LEFT JOIN "SalesCustomerProfile" customer
      ON (customer."workspaceId", customer."projectId", customer."partnerId") =
         (sale."workspaceId", sale."projectId", sale."draftPartnerId")
      AND customer.active
    WHERE sale."workspaceId" = ${s.workspaceId}::uuid
      AND sale."projectId" = ${s.projectId}::uuid
      AND sale.status = 'draft' AND sale."offerId" IS NULL
      AND sale."draftSnapshot" ->> 'schemaVersion' = '1'
      ${
        limit === undefined
          ? Prisma.empty
          : Prisma.sql`ORDER BY sale."createdAt" DESC, sale.id LIMIT ${limit}`
      }
  `;
  return rows.map(({ id, ...row }) => ({
    ...row,
    dueOn: z.iso.date().safeParse(row.dueOn).data ?? null,
    id: `order_clarification:${id}`,
    kind: "order_clarification",
    cause: "draft_needs_release",
    team: "sales",
    action: { kind: "order", id },
  }));
}

async function stockOrderContext(tx: DbTx, s: Scope, ids: string[]) {
  type OrderContext = {
    id: string;
    employeeId: string | null;
    customerName: string | null;
  };
  if (!ids.length) return new Map<string, OrderContext>();
  const orders = await tx.$queryRaw<OrderContext[]>`
    SELECT sale.id, customer."assignedEmployeeUserId" AS "employeeId",
           CASE
             WHEN sale."releaseVersion" IS NOT NULL
              AND jsonb_typeof(sale."releaseSnapshot" #> '{recipient,name}') = 'string'
               THEN NULLIF(sale."releaseSnapshot" #>> '{recipient,name}', '')
             WHEN jsonb_typeof(offer.snapshot #> '{recipient,name}') = 'string'
               THEN NULLIF(offer.snapshot #>> '{recipient,name}', '')
           END AS "customerName"
    FROM "FinanceSaleOrder" sale
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    LEFT JOIN (${offerCompanyLinkProjection(s)}) company
      ON company.id = COALESCE(sale."releaseCompanyId", offer."companyId")
    LEFT JOIN "SalesCustomerProfile" customer
      ON (customer."workspaceId", customer."projectId", customer."partnerId") =
         (sale."workspaceId", sale."projectId", COALESCE(sale."draftPartnerId", company."counterpartyId"))
      AND customer.active
    WHERE sale."workspaceId" = ${s.workspaceId}::uuid
      AND sale."projectId" = ${s.projectId}::uuid
      AND sale.id = ANY(${ids}::uuid[])
  `;
  return new Map(orders.map((order) => [order.id, order]));
}

async function stockTasks(tx: DbTx, s: Scope, limit?: number) {
  const projection = await readSalesBacklogProjection(tx, s, limit).catch(
    (error: unknown) => {
      if (
        error instanceof DomainError &&
        error.code === "MODULE_DEPENDENCY_DISABLED"
      )
        return null;
      throw error;
    },
  );
  if (!projection) return null;
  const { rows, partial } = projection;
  const actionable = rows.filter(
    ({ cause }) => cause !== "availability_unknown",
  );
  const orders = await stockOrderContext(tx, s, [
    ...new Set(actionable.map(({ orderId }) => orderId)),
  ]);
  const items = actionable.map<Candidate>((row) => {
    const available = row.cause === "stock_available";
    const context = orders.get(row.orderId);
    return {
      id: `${available ? "delivery_available" : "stock_shortage"}:${row.orderId}:${row.lineId}`,
      kind: available ? "delivery_available" : "order_clarification",
      cause: available ? "stock_available" : "stock_shortage",
      team: available ? "warehouse" : "sales",
      employeeId: available ? null : context?.employeeId,
      reference: row.orderReference,
      subject: row.article,
      ...(context?.customerName && { customerName: context.customerName }),
      dueOn: row.promisedOn,
      quantity: {
        value: available ? (row.available ?? row.need) : row.need,
        unit: row.unit,
      },
      action:
        row.action === "allocate"
          ? { kind: "allocate", id: row.orderId, lineId: row.lineId }
          : {
              kind: "order",
              id: row.orderId,
              ...(!available && { lineId: row.lineId }),
            },
    };
  });
  return { items, partial };
}

async function unbilledDeliveryTasks(
  tx: DbTx,
  s: Scope,
  search: string | undefined,
): Promise<Candidate[]> {
  if (!can(s, WRITE)) return [];
  // The cheap quantity test excludes closed sources before the native draft
  // context checks frozen revisions, partner eligibility, legacy provenance,
  // and exact remaining availability.
  // Keep the database shortcut conservative when JavaScript and PostgreSQL
  // could lowercase a non-ASCII string differently.
  const text = search && /^[\x20-\x7e]+$/u.test(search) ? search : null;
  const originalCustomer = Prisma.sql`COALESCE(
    offer.snapshot #>> '{recipient,name}',
    sale."releaseSnapshot" #>> '{recipient,name}'
  )`;
  const deliveries = await tx.$queryRaw<{ id: string }[]>`
    SELECT delivery.id
    FROM "FinanceDelivery" delivery
    JOIN "FinanceSaleOrder" sale
      ON (sale."workspaceId", sale."projectId", sale.id) =
         (delivery."workspaceId", delivery."projectId", delivery."orderId")
    LEFT JOIN "FinanceSaleOffer" offer
      ON (offer."workspaceId", offer."projectId", offer.id) =
         (sale."workspaceId", sale."projectId", sale."offerId")
    WHERE delivery."workspaceId" = ${s.workspaceId}::uuid
      AND delivery."projectId" = ${s.projectId}::uuid
      AND NOT sale."immediateSale" AND NOT sale."noChargeReplacement"
      ${
        text
          ? Prisma.sql`AND (
        strpos(lower(delivery."externalKey"), ${text}) > 0
        OR strpos(lower(${originalCustomer}), ${text}) > 0
        OR octet_length(delivery."externalKey") <> char_length(delivery."externalKey")
        OR octet_length(${originalCustomer}) <> char_length(${originalCustomer})
        OR delivery."orderRevision" IS DISTINCT FROM COALESCE(sale."releaseVersion", 1)
        OR EXISTS (
          SELECT 1 FROM "SalesDeliverySource" source
          WHERE (source."workspaceId", source."projectId", source."deliveryId") =
                (delivery."workspaceId", delivery."projectId", delivery.id)
        )
      )`
          : Prisma.empty
      }
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(delivery.lines) = 'array'
               THEN delivery.lines ELSE '[]'::jsonb END
        ) AS position(value)
        WHERE CASE WHEN position.value ->> 'quantity' ~ '^[0-9]{1,16}([.][0-9]{1,6})?$'
          THEN (position.value ->> 'quantity')::numeric > COALESCE((
            SELECT sum(allocation.quantity)
            FROM "SalesInvoiceAllocation" allocation
            WHERE (allocation."workspaceId", allocation."projectId", allocation."deliveryId") =
                  (delivery."workspaceId", delivery."projectId", delivery.id)
              AND allocation."orderLineId"::text = lower(position.value ->> 'lineId')
          ), 0)
          ELSE FALSE END
      )
    ORDER BY delivery.id
  `;
  const ready = await readReadyDeliveryInvoiceReferences(
    tx,
    s,
    deliveries.map(({ id }) => id),
  );
  return ready.map(({ id, reference, customerName }) => ({
    id: `billing_open:delivery:${id}`,
    kind: "billing_open",
    cause: "delivery_unbilled",
    team: "sales",
    reference,
    subject: customerName,
    dueOn: null,
    action: { kind: "invoice_draft", id },
  }));
}

async function billingTasks(
  tx: DbTx,
  s: Scope,
  team: SalesCockpitTeam | undefined,
  search: string | undefined,
): Promise<Candidate[] | null> {
  const [unbilled, receivables] = await Promise.all([
    !team || team === "sales" ? unbilledDeliveryTasks(tx, s, search) : [],
    readSalesOpenReceivables(tx, s),
  ]);
  if (!receivables && !unbilled.length) return null;
  return [
    ...unbilled,
    ...(receivables?.map<Candidate>(
      ({ id, issuedId, reference, subject, dueOn, partiallyPaid }) => ({
        id: `billing_open:${issuedId}`,
        kind: "billing_open",
        cause: partiallyPaid ? "receivable_partially_paid" : "receivable_open",
        team: "finance",
        reference,
        subject,
        dueOn,
        action: { kind: "finance_invoice", id },
      }),
    ) ?? []),
  ];
}

async function discountApprovalTasks(tx: DbTx, s: Scope): Promise<Candidate[]> {
  const approvals = await listOpenSalesDiscountApprovals(tx, s);
  return approvals.flatMap(({ selector, reference, customerName, request }) =>
    request
      ? [
          {
            id: `discount_approval:${request.id}`,
            kind: "discount_approval",
            cause: "discount_approval_pending",
            team: "sales",
            reference,
            subject: customerName ?? null,
            dueOn: request.expiresAt.slice(0, 10),
            action: {
              kind: selector.kind === "offer_order" ? "offer" : "order",
              id: selector.id,
            },
          },
        ]
      : [],
  );
}

function taskPriority(
  task: Pick<Candidate, "dueOn" | "cause" | "kind">,
  today: string,
): SalesCockpitTask["priority"] {
  if (task.dueOn && task.dueOn < today) return "urgent";
  if (
    task.dueOn === today ||
    task.cause === "stock_shortage" ||
    task.kind === "delivery_available"
  )
    return "high";
  return "normal";
}

const priorityRank = { urgent: 0, high: 1, normal: 2 } as const;

async function projectSalesCockpit(
  tx: DbTx,
  s: Scope,
  raw: unknown,
  clarificationLimit?: number,
): Promise<SalesCockpit & { partial: boolean }> {
  await requireModule(tx, s);
  const { q, kind, team, sort, direction, page, pageSize } =
    salesCockpitQuery.parse(raw);
  const now = new Date();
  const search = q?.toLowerCase();
  const project = await tx.project.findFirst({
    where: { id: s.projectId, workspaceId: s.workspaceId },
    select: { timezone: true },
  });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: project?.timezone ?? "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [offers, drafts, stock, bills, discounts] = await Promise.all([
    clarificationLimit === undefined
      ? offerTasks(tx, s, now.toISOString().slice(0, 10))
      : [],
    draftTasks(
      tx,
      s,
      clarificationLimit === undefined ? undefined : clarificationLimit + 1,
    ),
    stockTasks(tx, s, clarificationLimit),
    clarificationLimit === undefined ? billingTasks(tx, s, team, search) : null,
    clarificationLimit === undefined && (!team || team === "sales")
      ? discountApprovalTasks(tx, s)
      : null,
  ]);
  const candidates = [
    ...offers,
    ...drafts.slice(0, clarificationLimit),
    ...(discounts ?? []),
    ...(stock?.items ?? []),
    ...(bills ?? []),
  ];
  const people = candidates.some(({ employeeId }) => employeeId)
    ? new Map(
        (await customerEmployeeChoices(s)).map(({ userId, name }) => [
          userId,
          name,
        ]),
      )
    : new Map<string, string>();
  const counts: SalesCockpit["counts"] = {
    offer_follow_up: 0,
    order_clarification: 0,
    ...(discounts && { discount_approval: 0 }),
    ...(stock && { delivery_available: 0 }),
    ...(bills && { billing_open: 0 }),
  };
  const matching: SalesCockpitTask[] = [];
  for (const {
    employeeId,
    team: responsibleTeam,
    ...candidate
  } of candidates) {
    if (team && team !== responsibleTeam) continue;
    const person = employeeId ? (people.get(employeeId) ?? null) : null;
    if (
      search &&
      ![
        candidate.reference,
        candidate.subject,
        candidate.customerName,
        person,
      ].some((value) => value?.toLowerCase().includes(search))
    )
      continue;
    counts[candidate.kind] = (counts[candidate.kind] ?? 0) + 1;
    if (kind && kind !== candidate.kind) continue;
    matching.push({
      ...candidate,
      owner: { team: responsibleTeam, person },
      priority: taskPriority(candidate, today),
    });
  }

  const order = direction === "asc" ? 1 : -1;
  matching.sort((a, b) => {
    const byPriority = priorityRank[a.priority] - priorityRank[b.priority];
    if (sort === "priority" && byPriority) return order * byPriority;
    if (sort !== "reference") {
      if (a.dueOn && b.dueOn && a.dueOn !== b.dueOn)
        return order * a.dueOn.localeCompare(b.dueOn);
      if (Boolean(a.dueOn) !== Boolean(b.dueOn)) return a.dueOn ? -1 : 1;
    }
    const byReference = a.reference.localeCompare(b.reference, undefined, {
      numeric: true,
    });
    return order * byReference || a.id.localeCompare(b.id);
  });
  const offset = (page - 1) * pageSize;
  return {
    items: matching.slice(offset, offset + pageSize),
    total: matching.length,
    page,
    pageSize,
    counts,
    partial:
      clarificationLimit !== undefined &&
      (drafts.length > clarificationLimit || Boolean(stock?.partial)),
  };
}

export async function readSalesCockpit(
  tx: DbTx,
  s: Scope,
  raw: unknown,
): Promise<SalesCockpit> {
  const { partial: _partial, ...cockpit } = await projectSalesCockpit(
    tx,
    s,
    raw,
  );
  return cockpit;
}

export async function readSalesClarifications(
  tx: DbTx,
  s: Scope,
  query: Pick<
    z.input<typeof salesCockpitQuery>,
    "q" | "sort" | "direction" | "page" | "pageSize"
  >,
) {
  const { counts: _counts, ...page } = await projectSalesCockpit(
    tx,
    s,
    { ...query, kind: "order_clarification", team: "sales" },
    500,
  );
  return page;
}
