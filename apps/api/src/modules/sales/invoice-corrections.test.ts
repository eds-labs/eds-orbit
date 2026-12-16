import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import type { SalesInvoiceCorrectionPreviewInput } from "../../../../../packages/schemas/src/sales-invoice-correction.ts";
import { DomainError } from "../../shared.ts";
import {
  bookSalesInvoiceCorrection,
  previewSalesInvoiceCorrection,
  readSalesInvoiceCorrections,
} from "./invoice-corrections.ts";

const finance = vi.hoisted(() => ({
  assertSalesInvoiceCorrectionRead: vi.fn(),
  canPostIssuedDocument: vi.fn(),
  postSalesInvoiceCorrection: vi.fn(),
  readSalesInvoiceCorrectionTarget: vi.fn(),
}));
vi.mock("../finance/contract.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../finance/contract.ts")>()),
  ...finance,
}));
vi.mock("./gate.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./gate.ts")>()),
  requireModule: vi.fn(),
}));
vi.mock("../../shared.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../shared.ts")>()),
  audit: vi.fn(),
}));

const originalInvoiceId = randomUUID();
const financeInvoiceId = randomUUID();
const workspaceId = randomUUID();
const projectId = randomUUID();
const positionId = randomUUID();
const orderId = randomUUID();
const orderLineId = randomUUID();
const deliveryId = randomUUID();
const allocationId = randomUUID();
const categoryId = randomUUID();
const actor: Scope = { workspaceId, projectId, userId: "owner", role: "owner" };
const issueDate = "2026-01-02";
const description = "Small original line";
const stored: Array<Record<string, unknown>> = [];
const replacementBlocked: Array<{ originalDeliveryId: string; originalOrderLineId: string }> = [];
const original = {
  id: originalInvoiceId,
  invoiceId: financeInvoiceId,
  sha256: "f".repeat(64),
  snapshot: {
    issueDate,
    currency: "EUR",
    total: "0.11",
    lines: [
      {
        positionId,
        lineId: orderLineId,
        orderId,
        deliveryId,
        orderRevision: 4,
        description,
        quantity: 3,
        unitNet: "0.03",
        unitCode: "pcs",
        taxBasisPoints: 1900,
        amount: "0.09",
        tax: "0.02",
        categoryId,
      },
    ],
  },
};
const tx = {
  financeIssuedInvoice: { findFirst: async () => original },
  salesInvoiceSourceFinding: { findFirst: async () => null },
  salesInvoiceAllocation: {
    findMany: async () => [
      {
        id: allocationId,
        invoiceLineId: positionId,
        orderId,
        orderLineId,
        deliveryId,
        serviceProofId: null,
        orderRevision: 4,
        unitCode: "pcs",
        quantity: "3.000000",
        amount: "0.09",
        tax: "0.02",
      },
    ],
  },
  logisticsReturnReplacement: { findMany: async () => [...replacementBlocked] },
  salesInvoiceCorrection: {
    count: async () => stored.length,
    findFirst: async ({ where }: { where: { requestId: string } }) =>
      stored.find(({ requestId }) => requestId === where.requestId) ?? null,
    findMany: async () => [...stored],
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { ...data, createdAt: new Date() };
      stored.push(row);
      return row;
    },
  },
} as unknown as DbTx;

const target = {
  financeInvoiceId,
  currency: "EUR",
  openAmountMicros: 0n,
  earliestCorrectionDate: issueDate,
  appliedCredits: [],
  lines: [
    {
      description,
      netMicros: 90000n,
      taxMicros: 20000n,
      categoryId,
      postingAvailable: true,
    },
  ],
};
const quantity: SalesInvoiceCorrectionPreviewInput = {
  kind: "quantity",
  taxTreatment: "original_tax",
  reason: "Synthetic approved quantity correction",
  issueDate,
  lines: [{ positionId, quantity: "1" }],
};
const value: SalesInvoiceCorrectionPreviewInput = {
  ...quantity,
  kind: "value",
  lines: [{ positionId, netAmount: "0.04" }],
};

beforeEach(() => {
  stored.length = 0;
  replacementBlocked.length = 0;
  vi.resetAllMocks();
  finance.canPostIssuedDocument.mockResolvedValue(true);
  finance.readSalesInvoiceCorrectionTarget.mockResolvedValue(target);
  finance.postSalesInvoiceCorrection.mockImplementation(
    async (_tx, _s, input) => ({
      financeInvoiceId,
      appliedCreditInvoiceId: null,
      customerCreditInvoiceId: randomUUID(),
      appliedAmountMicros: 0n,
      customerCreditAmountMicros: input.lines.reduce(
        (gross: bigint, line: { netMicros: bigint; taxMicros: bigint }) =>
          gross + line.netMicros + line.taxMicros,
        0n,
      ),
    }),
  );
});

async function reviewAndBook(draft: SalesInvoiceCorrectionPreviewInput) {
  const { approvalHash } = await previewSalesInvoiceCorrection(
    tx,
    actor,
    originalInvoiceId,
    draft,
  );
  const input = {
    ...draft,
    approvalHash,
    requestId: randomUUID(),
    confirmed: true,
  };
  return {
    input,
    result: await bookSalesInvoiceCorrection(
      tx,
      actor,
      originalInvoiceId,
      input,
    ),
  };
}

describe("verified Sales corrections", () => {
  it("keeps an exclusive replacement source out of correction proposals and stale bookings", async () => {
    const { approvalHash } = await previewSalesInvoiceCorrection(
      tx,
      actor,
      originalInvoiceId,
      quantity,
    );
    replacementBlocked.push({ originalDeliveryId: deliveryId, originalOrderLineId: orderLineId });
    expect(await readSalesInvoiceCorrections(tx, actor, originalInvoiceId)).toMatchObject({
      canBook: false,
      lines: [],
    });
    await expect(
      bookSalesInvoiceCorrection(tx, actor, originalInvoiceId, {
        ...quantity,
        approvalHash,
        requestId: randomUUID(),
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: "RETURN_REPLACEMENT_CORRECTION_CONFLICT" });
    expect(finance.postSalesInvoiceCorrection).not.toHaveBeenCalled();
  });

  it("uses the frozen source, exact cumulative tax and original Finance position", async () => {
    const seen = [];
    for (let correction = 0; correction < 3; correction += 1) {
      seen.push((await reviewAndBook(quantity)).result);
    }
    expect(seen.map(({ netMicros }) => netMicros)).toEqual([
      "30000",
      "30000",
      "30000",
    ]);
    expect(seen.map(({ taxMicros }) => taxMicros)).toEqual([
      "10000",
      "0",
      "10000",
    ]);
    expect(stored[0]!.lines).toMatchObject([
      {
        positionId,
        quantity: "1",
        allocationId,
        orderId,
        orderLineId,
        deliveryId,
        orderRevision: 4,
        taxBasisPoints: 1900,
      },
    ]);
    expect(finance.postSalesInvoiceCorrection).toHaveBeenCalledWith(
      tx,
      actor,
      expect.objectContaining({
        lines: [
          {
            originalPosition: 0,
            description,
            categoryId,
            netMicros: 30000n,
            taxMicros: 10000n,
          },
        ],
      }),
    );
    expect(
      await readSalesInvoiceCorrections(tx, actor, originalInvoiceId),
    ).toMatchObject({
      canBook: true,
      lines: [{ availableQuantity: "0", availableNetMicros: "0" }],
    });
    await expect(
      previewSalesInvoiceCorrection(tx, actor, originalInvoiceId, quantity),
    ).rejects.toMatchObject({
      code: "SALES_INVOICE_CORRECTION_EXCEEDS_ORIGINAL",
    });
  });

  it("caps value corrections and later quantity corrections against one original net", async () => {
    await reviewAndBook(value);
    const second = await reviewAndBook(quantity);
    expect(second.result).toMatchObject({ netMicros: "30000", taxMicros: "0" });
    await expect(
      previewSalesInvoiceCorrection(tx, actor, originalInvoiceId, quantity),
    ).rejects.toMatchObject({
      code: "SALES_INVOICE_CORRECTION_EXCEEDS_ORIGINAL",
    });

    const final = await reviewAndBook({
      ...value,
      lines: [{ positionId, netAmount: "0.02" }],
    });
    expect(final.result).toMatchObject({
      kind: "value",
      netMicros: "20000",
      taxMicros: "10000",
    });
    expect(final.result.lines[0]).not.toHaveProperty("quantity");
  });

  it("returns an exact replay and rejects altered or cross-invoice reuse", async () => {
    const { input, result } = await reviewAndBook(quantity);
    expect(
      await bookSalesInvoiceCorrection(tx, actor, originalInvoiceId, input),
    ).toEqual(result);
    await expect(
      bookSalesInvoiceCorrection(tx, actor, originalInvoiceId, {
        ...input,
        reason: "Changed after booking",
      }),
    ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
    await expect(
      bookSalesInvoiceCorrection(tx, actor, randomUUID(), input),
    ).rejects.toMatchObject({ code: "RETRY_CONFLICT" });
    expect(finance.postSalesInvoiceCorrection).toHaveBeenCalledTimes(1);
  });

  it("fences stale approval, unallocated historic credits and early issuance", async () => {
    const { approvalHash } = await previewSalesInvoiceCorrection(
      tx,
      actor,
      originalInvoiceId,
      quantity,
    );
    finance.readSalesInvoiceCorrectionTarget.mockResolvedValueOnce({
      ...target,
      openAmountMicros: 20000n,
    });
    await expect(
      bookSalesInvoiceCorrection(tx, actor, originalInvoiceId, {
        ...quantity,
        approvalHash,
        requestId: randomUUID(),
        confirmed: true,
      }),
    ).rejects.toMatchObject({
      code: "SALES_INVOICE_CORRECTION_APPROVAL_CONFLICT",
    });

    finance.readSalesInvoiceCorrectionTarget.mockResolvedValueOnce({
      ...target,
      appliedCredits: [{ id: randomUUID(), totalMicros: 20000n }],
    });
    await expect(
      previewSalesInvoiceCorrection(tx, actor, originalInvoiceId, quantity),
    ).rejects.toMatchObject({
      code: "SALES_CORRECTION_FINANCE_UNATTRIBUTED_CREDIT",
    });

    finance.readSalesInvoiceCorrectionTarget.mockResolvedValueOnce({
      ...target,
      earliestCorrectionDate: "2026-01-03",
    });
    await expect(
      previewSalesInvoiceCorrection(tx, actor, originalInvoiceId, quantity),
    ).rejects.toMatchObject({ code: "SALES_INVOICE_CORRECTION_DATE_INVALID" });
    expect(finance.postSalesInvoiceCorrection).not.toHaveBeenCalled();
  });

  it("hides correction history without current Finance authority", async () => {
    await reviewAndBook(quantity);
    finance.assertSalesInvoiceCorrectionRead.mockRejectedValue(
      new DomainError("FORBIDDEN", 403),
    );
    await expect(
      readSalesInvoiceCorrections(tx, actor, originalInvoiceId),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("blocks unavailable historic posting targets before booking and preserves replay", async () => {
    const booked = await reviewAndBook(quantity);
    const review = await previewSalesInvoiceCorrection(
      tx,
      actor,
      originalInvoiceId,
      quantity,
    );
    finance.readSalesInvoiceCorrectionTarget.mockResolvedValue({
      ...target,
      lines: target.lines.map((line) => ({ ...line, postingAvailable: false })),
    });

    await expect(
      previewSalesInvoiceCorrection(tx, actor, originalInvoiceId, quantity),
    ).rejects.toMatchObject({
      code: "SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE",
      status: 409,
    });
    await expect(
      bookSalesInvoiceCorrection(tx, actor, originalInvoiceId, {
        ...quantity,
        approvalHash: review.approvalHash,
        confirmed: true,
        requestId: randomUUID(),
      }),
    ).rejects.toMatchObject({
      code: "SALES_CORRECTION_FINANCE_LINES_UNAVAILABLE",
      status: 409,
    });
    expect(
      await bookSalesInvoiceCorrection(
        tx,
        actor,
        originalInvoiceId,
        booked.input,
      ),
    ).toEqual(booked.result);
    expect(finance.postSalesInvoiceCorrection).toHaveBeenCalledTimes(1);
  });
});
