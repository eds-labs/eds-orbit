import { requireModule } from "./gate.ts";
import { companyReference } from "../crm/contract.ts";
import {
  offerCatalog,
  assertOfferReferences,
  reservationReplay,
  applyStockDelta,
} from "../inventory/contract.ts";
import { active as inventoryActive } from "../inventory/contract.ts";
import {
  ids,
  json,
  day,
} from "../../../../../packages/module-contracts/src/domain-values.ts";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import type { DbTx, Prisma } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { readCompanyData } from "../../platform/management/company-data.ts";
import { audit, DomainError, hash } from "../../shared.ts";
import {
  postIssuedDocument,
  canPostIssuedDocument,
  invoiceDetail,
  assertIncomeCategory,
} from "../finance/contract.ts";

import {
  CURRENCY_DECIMALS,
  type Currency,
  convert,
  formatMicros,
  parseAmount,
} from "../finance/contract.ts";
import { invoicePdf } from "./pdf.ts";

const text = z.string().trim().min(1).max(500);
const key = z.string().trim().min(1).max(160);
const qty = z.number().int().positive().max(1_000_000);
export const currency = z.enum(
  Object.keys(CURRENCY_DECIMALS) as [Currency, ...Currency[]],
);
export { ids, json, day };
const fail = (code: string): never => {
  throw new DomainError(code, 409);
};
const found = <T>(v: T | null): T => {
  if (!v) throw new DomainError("NOT_FOUND", 404);
  return v;
};
export const offerSnapshot = z.object({
  businessType: z.enum(["B2B", "B2C"]),
  currency,
  recipient: z.object({
    name: text,
    address: text,
    country: z.string().length(2),
  }),
  lines: z
    .array(
      z
        .object({
          itemId: z.uuid().nullable().optional(),
          articleId: z.uuid().nullable().optional(),
          quantity: qty,
          unitNet: text,
          taxBasisPoints: z.number().int().min(0).max(10000),
          categoryId: z.uuid().nullable().optional(),
          description: text,
        })
        .refine((line) => !(line.itemId && line.articleId), {
          message: "Choose an inventory position or a nonstock article",
        }),
    )
    .min(1)
    .max(100),
});

export async function releaseIssuer(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  if (s.role !== "owner") throw new DomainError("FORBIDDEN", 403);
  const input = z
    .object({
      profileVersion: z.number().int().positive(),
      confirmed: z.literal(true),
      fields: z
        .array(
          z.enum([
            "legalName",
            "legalForm",
            "address",
            "taxNumber",
            "vatId",
            "registerName",
            "registerNumber",
          ]),
        )
        .min(2),
      bankAccountIds: z.array(z.uuid()).max(10).default([]),
      contact: z.string().trim().max(500).default(""),
    })
    .strict()
    .parse(raw);
  const source = await readCompanyData(tx, s, true);
  if (source.version !== input.profileVersion || !source.profile)
    fail("ISSUER_PROFILE_CHANGED");
  const profile = source.profile!;
  if (
    !input.fields.includes("legalName") ||
    !input.fields.includes("address") ||
    !profile.legalName ||
    !profile.address.street ||
    !profile.address.country
  )
    fail("ISSUER_INCOMPLETE");
  const accounts = profile.bankAccounts.filter((a) =>
    input.bankAccountIds.includes(a.id),
  );
  if (accounts.length !== new Set(input.bankAccountIds).size)
    fail("ISSUER_BANK_UNKNOWN");
  const snapshot = {
    ...Object.fromEntries(
      [...new Set(input.fields)].map((f) => [f, profile[f]]),
    ),
    bankAccounts: accounts,
    contact: input.contact,
  };
  const row = await tx.financeIssuerRelease.create({
    data: {
      ...ids(s),
      profileVersion: source.version,
      snapshot: json(snapshot),
      approvedBy: s.userId,
    },
  });
  await audit(tx, s, "sales.issuer.released", row.id, {
    profileVersion: source.version,
    fields: input.fields,
    bankAccountCount: accounts.length,
  });
  return row;
}
async function assertSellableLines(
  tx: DbTx,
  s: Scope,
  lines: z.output<typeof offerSnapshot>["lines"],
  operation: "new" | "accept",
) {
  const references = [];
  for (const line of lines) {
    if (line.itemId) references.push({ itemId: line.itemId });
    else if (line.articleId) references.push({ articleId: line.articleId });
  }
  await assertOfferReferences(tx, s, references, operation);
}
export async function createOffer(tx: DbTx, s: Scope, raw: unknown) {
  await requireModule(tx, s);
  const i = z
    .object({
      companyId: z.uuid(),
      externalKey: key,
      revision: z.number().int().positive(),
      snapshot: offerSnapshot,
    })
    .strict()
    .parse(raw);
  await companyReference(tx, s, i.companyId);
  const previous = await tx.financeSaleOffer.findFirst({
    where: {
      projectId: s.projectId,
      externalKey: i.externalKey,
      revision: i.revision,
    },
  });
  if (previous) {
    if (
      hash(previous.snapshot) !== hash(i.snapshot) ||
      previous.companyId !== i.companyId
    )
      fail("RETRY_CONFLICT");
    return previous;
  }
  if (
    await tx.financeSaleOffer.findFirst({
      where: {
        projectId: s.projectId,
        externalKey: i.externalKey,
        acceptedAt: { not: null },
      },
    })
  )
    fail("OFFER_ALREADY_ACCEPTED");
  await assertSellableLines(tx, s, i.snapshot.lines, "new");
  for (const line of i.snapshot.lines) {
    if (line.categoryId) await assertIncomeCategory(tx, s, line.categoryId);
    if (parseAmount(line.unitNet, i.snapshot.currency) <= 0n)
      fail("PRICE_INVALID");
  }
  const row = await tx.financeSaleOffer.create({
    data: { ...ids(s), ...i, snapshot: json(i.snapshot) },
  });
  await audit(tx, s, "sales.offer.created", row.id, { revision: i.revision });
  return row;
}
export async function acceptOffer(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { id, projectId: s.projectId },
    }),
  );
  if (offer.acceptedAt) return offer;
  const newer = await tx.financeSaleOffer.count({
    where: {
      projectId: s.projectId,
      externalKey: offer.externalKey,
      revision: { gt: offer.revision },
    },
  });
  if (newer) fail("OFFER_SUPERSEDED");
  // Acceptance converts an offer draft into a commitment. The portal already
  // authorized its exact offer for external buyers without Inventory roles.
  await assertSellableLines(
    tx,
    s,
    offerSnapshot.parse(offer.snapshot).lines,
    "accept",
  );
  const accepted = await tx.financeSaleOffer.update({
    where: { id },
    data: { acceptedAt: new Date(), acceptedBy: s.userId },
  });
  await audit(tx, s, "sales.offer.accepted", id, { revision: offer.revision });
  return accepted;
}
export async function createOrder(tx: DbTx, s: Scope, offerId: string) {
  await requireModule(tx, s);
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { id: offerId, projectId: s.projectId },
    }),
  );
  if (!offer.acceptedAt) fail("OFFER_NOT_ACCEPTED");
  const existing = await tx.financeSaleOrder.findFirst({
    where: { projectId: s.projectId, offerId },
  });
  if (existing) return orderView(tx, s, existing.id);
  const snapshot = offerSnapshot.parse(offer.snapshot);
  const order = await tx.financeSaleOrder.create({
    data: { ...ids(s), offerId, externalKey: offer.externalKey },
  });
  await tx.financeSaleLine.createMany({
    data: snapshot.lines.map((l, position) => ({
      ...ids(s),
      ...l,
      orderId: order.id,
      position,
    })),
  });
  await audit(tx, s, "sales.order.created", order.id, { offerId });
  return orderView(tx, s, order.id);
}
export async function orderView(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const order = found(
    await tx.financeSaleOrder.findFirst({
      where: { id, projectId: s.projectId },
    }),
  );
  const lines = await tx.financeSaleLine.findMany({
    where: { orderId: id, projectId: s.projectId },
    orderBy: { position: "asc" },
  });
  const deliveries = await tx.financeDelivery.findMany({
    where: { orderId: id, projectId: s.projectId },
  });
  const invoices = await tx.financeIssuedInvoice.findMany({
    where: {
      projectId: s.projectId,
      deliveryId: { in: deliveries.map((d) => d.id) },
    },
    select: { id: true, deliveryId: true, invoiceId: true, number: true },
  });
  return {
    ...order,
    lines: lines.map((l) => ({
      ...l,
      outstanding: l.quantity - l.delivered - l.canceled,
    })),
    deliveries,
    invoices,
  };
}
const positions = z
  .array(z.object({ lineId: z.uuid(), quantity: qty }).strict())
  .min(1)
  .max(100)
  .refine((x) => new Set(x.map((l) => l.lineId)).size === x.length);
export async function reserve(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({ externalKey: key, lines: positions })
    .strict()
    .parse(raw);
  await orderView(tx, s, orderId);
  const requestHash = hash({ orderId, ...i });
  const prefix = `reserve:${hash(i.externalKey)}:`;
  if (await reservationReplay(tx, s, prefix, requestHash))
    return orderView(tx, s, orderId);
  for (const p of i.lines) {
    const line = found(
      await tx.financeSaleLine.findFirst({
        where: { id: p.lineId, orderId, projectId: s.projectId },
      }),
    );
    if (!line.itemId) fail("SERVICE_RESERVATION_NOT_REQUIRED");
    if (
      p.quantity >
      line.quantity - line.delivered - line.reserved - line.canceled
    )
      fail("STOCK_UNAVAILABLE");
    await applyStockDelta(tx, s, {
      itemId: line.itemId!,
      externalKey: prefix + line.id,
      requestHash,
      kind: "reservation",
      delta: 0,
      reservedDelta: p.quantity,
      reason: orderId,
    });
    await tx.financeSaleLine.update({
      where: { id: line.id },
      data: { reserved: { increment: p.quantity } },
    });
  }
  return orderView(tx, s, orderId);
}
export async function deliver(
  tx: DbTx,
  s: Scope,
  orderId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({ externalKey: key, deliveredOn: day, lines: positions })
    .strict()
    .parse(raw);
  const requestHash = hash({ orderId, ...i });
  const old = await tx.financeDelivery.findFirst({
    where: { projectId: s.projectId, externalKey: i.externalKey },
  });
  if (old) {
    if (old.requestHash !== requestHash) fail("RETRY_CONFLICT");
    return old;
  }
  await orderView(tx, s, orderId);
  for (const p of i.lines) {
    const line = found(
      await tx.financeSaleLine.findFirst({
        where: { id: p.lineId, orderId, projectId: s.projectId },
      }),
    );
    if (
      p.quantity >
      (line.itemId
        ? line.reserved
        : line.quantity - line.delivered - line.canceled)
    )
      fail("QUANTITY_NOT_RESERVED");
    await tx.financeSaleLine.update({
      where: { id: line.id },
      data: {
        reserved: { decrement: line.itemId ? p.quantity : 0 },
        delivered: { increment: p.quantity },
      },
    });
    if (line.itemId)
      await applyStockDelta(tx, s, {
        itemId: line.itemId,
        externalKey: `delivery:${i.externalKey}:${line.id}`,
        requestHash,
        kind: "delivery",
        delta: -p.quantity,
        reservedDelta: -p.quantity,
        reason: orderId,
      });
  }
  const row = await tx.financeDelivery.create({
    data: {
      ...ids(s),
      orderId,
      externalKey: i.externalKey,
      requestHash,
      deliveredOn: new Date(i.deliveredOn),
      lines: json(i.lines),
    },
  });
  await audit(tx, s, "sales.delivered", row.id, { orderId });
  return row;
}
export async function cancelRemainder(tx: DbTx, s: Scope, orderId: string) {
  await requireModule(tx, s);
  const order = await orderView(tx, s, orderId);
  for (const line of order.lines) {
    if (!line.outstanding) continue;
    if (line.itemId)
      await applyStockDelta(tx, s, {
        itemId: line.itemId,
        externalKey: `cancel:${line.id}`,
        requestHash: hash({ orderId }),
        kind: "cancellation",
        delta: 0,
        reservedDelta: -line.reserved,
        reason: orderId,
      });
    await tx.financeSaleLine.update({
      where: { id: line.id },
      data: { reserved: 0, canceled: { increment: line.outstanding } },
    });
  }
  await tx.financeSaleOrder.update({
    where: { id: orderId },
    data: { status: "closed" },
  });
  return orderView(tx, s, orderId);
}
export async function issueDelivery(
  tx: DbTx,
  s: Scope,
  deliveryId: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const i = z
    .object({
      issuerReleaseId: z.uuid(),
      issueDate: day,
      dueDate: day,
      confirmed: z.literal(true),
    })
    .strict()
    .parse(raw);
  if (i.dueDate < i.issueDate) fail("DUE_DATE_INVALID");
  const previous = await tx.financeIssuedInvoice.findFirst({
    where: { projectId: s.projectId, deliveryId },
  });
  if (previous) {
    const snap = previous.snapshot as { issueDate: string; dueDate: string };
    if (
      previous.issuerReleaseId !== i.issuerReleaseId ||
      snap.issueDate !== i.issueDate ||
      snap.dueDate !== i.dueDate
    )
      fail("RETRY_CONFLICT");
    return issuedView(tx, s, previous.id);
  }
  const delivery = found(
    await tx.financeDelivery.findFirst({
      where: { projectId: s.projectId, id: deliveryId },
    }),
  );
  const order = await orderView(tx, s, delivery.orderId);
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { projectId: s.projectId, id: order.offerId },
    }),
  );
  const company = await companyReference(tx, s, offer.companyId);
  const issuer = found(
    await tx.financeIssuerRelease.findFirst({
      where: { projectId: s.projectId, id: i.issuerReleaseId },
    }),
  );
  const original = offerSnapshot.parse(offer.snapshot);
  const lines = positions.parse(delivery.lines).map((p) => {
    const l = order.lines.find((l) => l.id === p.lineId)!;
    const net = parseAmount(l.unitNet, original.currency) * BigInt(p.quantity);
    const rate = (l.taxBasisPoints / 10000).toFixed(4);
    const tax = convert(net, rate, CURRENCY_DECIMALS[original.currency]);
    return {
      lineId: l.id,
      description: l.description,
      quantity: p.quantity,
      unitNet: l.unitNet,
      taxBasisPoints: l.taxBasisPoints,
      amount: formatMicros(net, original.currency),
      tax: formatMicros(tax, original.currency),
      categoryId: l.categoryId,
      allocation: [],
    };
  });
  const number = `INV-${i.issueDate.slice(0, 4)}-${String(1 + (await tx.financeIssuedInvoice.count({ where: { projectId: s.projectId, number: { startsWith: `INV-${i.issueDate.slice(0, 4)}-` } } }))).padStart(6, "0")}`;
  const issuedId = randomUUID();
  const bookingInput = {
    kind: "invoice" as const,
    direction: "receivable" as const,
    counterpartyId: company.counterpartyId,
    number,
    currency: original.currency,
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    lines: lines.map(
      ({ lineId, quantity, unitNet, taxBasisPoints, ...l }) => l,
    ),
  };
  const booking =
    (await canPostIssuedDocument(tx, s)) && lines.every((l) => l.categoryId)
      ? await postIssuedDocument(tx, s, {
          sourceModule: "sales",
          sourceDocumentId: issuedId,
          document: bookingInput,
        })
      : null;
  const total = lines.reduce(
    (a, l) =>
      a +
      parseAmount(l.amount, original.currency) +
      parseAmount(l.tax, original.currency),
    0n,
  );
  const snapshot = {
    number,
    issuer: issuer.snapshot,
    recipient: original.recipient,
    businessType: original.businessType,
    currency: original.currency,
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    deliveredOn: delivery.deliveredOn.toISOString().slice(0, 10),
    offerId: offer.id,
    offerRevision: offer.revision,
    deliveryId,
    lines: lines.map((line) => {
      const articleId = order.lines.find(
        ({ id }) => id === line.lineId,
      )?.articleId;
      return articleId ? { ...line, articleId } : line;
    }),
    total: formatMicros(total, original.currency),
  };
  let pdf: Buffer;
  try {
    pdf = invoicePdf(snapshot);
  } catch {
    throw new DomainError("INVOICE_PDF_CHARACTER_UNSUPPORTED", 422);
  }
  const row = await tx.financeIssuedInvoice.create({
    data: {
      ...ids(s),
      id: issuedId,
      deliveryId,
      issuerReleaseId: issuer.id,
      invoiceId: booking?.invoiceId ?? null,
      number,
      snapshot: json(snapshot),
      pdf: Uint8Array.from(pdf),
      sha256: createHash("sha256").update(pdf).digest("hex"),
    },
  });
  await audit(tx, s, "sales.invoice.issued", row.id, {
    deliveryId,
    invoiceId: booking?.invoiceId ?? null,
    issuerReleaseId: issuer.id,
  });
  return issuedView(tx, s, row.id);
}
export async function issuedView(tx: DbTx, s: Scope, id: string) {
  await requireModule(tx, s);
  const row = found(
    await tx.financeIssuedInvoice.findFirst({
      where: { projectId: s.projectId, id },
    }),
  );
  const { pdf, ...view } = row;
  return {
    ...view,
    finance:
      row.invoiceId && (await canPostIssuedDocument(tx, s))
        ? await invoiceDetail(tx, s, row.invoiceId)
        : null,
    accountingStatus: row.invoiceId ? "posted" : "pending",
  };
}
export async function salesOverview(tx: DbTx, s: Scope) {
  await requireModule(tx, s);
  const where = { projectId: s.projectId };
  let catalog: Awaited<ReturnType<typeof offerCatalog>> = {
    items: [],
    nonstockArticles: [],
  };
  if (await inventoryActive(tx, s)) {
    try {
      catalog = await offerCatalog(tx, s);
    } catch (error) {
      if (!(error instanceof DomainError) || ![403, 404].includes(error.status))
        throw error;
    }
  }
  return {
    ...catalog,
    offers: await tx.financeSaleOffer.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    orders: await Promise.all(
      (await tx.financeSaleOrder.findMany({ where, take: 100 })).map((o) =>
        orderView(tx, s, o.id),
      ),
    ),
    drafts: [],
    issuers: await tx.financeIssuerRelease.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  };
}

export async function handoffIssuedInvoice(
  tx: DbTx,
  s: Scope,
  id: string,
  raw: unknown,
) {
  await requireModule(tx, s);
  const input = z
    .object({ categories: z.record(z.string(), z.uuid()).default({}) })
    .strict()
    .parse(raw);
  const row = found(
    await tx.financeIssuedInvoice.findFirst({
      where: { projectId: s.projectId, id },
    }),
  );
  if (row.invoiceId) return issuedView(tx, s, id);
  const delivery = found(
    await tx.financeDelivery.findFirst({
      where: { projectId: s.projectId, id: row.deliveryId },
    }),
  );
  const order = await orderView(tx, s, delivery.orderId);
  const offer = found(
    await tx.financeSaleOffer.findFirst({
      where: { projectId: s.projectId, id: order.offerId },
    }),
  );
  const company = await companyReference(tx, s, offer.companyId);
  const snapshot = row.snapshot as {
    currency: string;
    issueDate: string;
    dueDate: string;
    lines: Array<{
      lineId: string;
      description: string;
      amount: string;
      tax: string;
      categoryId: string | null;
    }>;
  };
  const document = {
    kind: "invoice",
    direction: "receivable",
    counterpartyId: company.counterpartyId,
    number: row.number,
    currency: snapshot.currency,
    issueDate: snapshot.issueDate,
    dueDate: snapshot.dueDate,
    lines: snapshot.lines.map((l) => ({
      description: l.description,
      amount: l.amount,
      tax: l.tax,
      categoryId: l.categoryId ?? input.categories[l.lineId],
      allocation: [],
    })),
  };
  const result = await postIssuedDocument(tx, s, {
    sourceModule: "sales",
    sourceDocumentId: row.id,
    document,
  });
  await tx.financeIssuedInvoice.update({
    where: { id: row.id },
    data: { invoiceId: result.invoiceId },
  });
  return issuedView(tx, s, id);
}
