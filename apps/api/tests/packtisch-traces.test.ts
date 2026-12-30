import { describe, expect, it } from "vitest";
import {
  packAction,
  packDraftSchema,
  type PackAction,
  type PackDraft,
} from "../../../packages/schemas/src/packtisch.ts";
import {
  assertPackedTraces,
  capturePackTrace,
  removePackTrace,
  type PickPosition,
} from "../src/modules/packtisch/traces.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const articleId = id(4);
const position = { lineId: id(2), itemId: id(3) };
const dates = { expiryDate: "2027-03-15" };
const lotPolicy = { mode: "lot", expiryRequired: true } as const;
const serialPolicy = { mode: "serial", expiryRequired: false } as const;
const request = { requestId: id(50), generation: 1, revision: 1 };
type Capture = Extract<PackAction, { type: "trace" }>;

function pick(
  traceId: string,
  quantity: string,
  fields: Partial<PickPosition> = {},
): PickPosition {
  return {
    ...position,
    articleId,
    traceId,
    quantity,
    lineNo: 1,
    sku: "TEST",
    itemTitle: "Synthetic article",
    unitCode: "piece",
    lotNumber: "A",
    serialNumber: null,
    ...dates,
    ...fields,
  };
}

function draft(): PackDraft {
  return {
    activePiece: id(10),
    checkedToken: null,
    pieces: [id(10), id(11)].map((pieceId) => ({
      id: pieceId,
      weightG: null,
      dimensionsMm: null,
      packagingId: null,
      positions: [],
    })),
  };
}

function capture(
  pieceId: string,
  trace: Capture["trace"],
  target = position,
): Capture {
  return { ...request, type: "trace", pieceId, position: target, trace };
}

describe("Packtisch trace evidence", () => {
  it("allocates reserved lot slices in pick order across two parcels and permits corrections", () => {
    const draftState = draft();
    // The ordering is by confirmed pick, independent of UUID sorting.
    const reserved = [
      pick(id(31), "3"),
      pick(id(30), "3"),
      pick(id(32), "2", { lotNumber: "B" }),
    ];
    const a = { kind: "lot", code: "A", ...dates } as const;
    const b = { kind: "lot", code: "B", ...dates } as const;
    capturePackTrace(
      draftState,
      reserved,
      capture(id(10), { ...a, quantity: 4 }),
      lotPolicy,
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), { ...a, quantity: 2 }),
      lotPolicy,
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), { ...b, quantity: 2 }),
      lotPolicy,
    );
    expect(draftState.pieces.map(({ positions }) => positions)).toEqual([
      [
        {
          ...position,
          quantity: "4",
          traces: [
            {
              traceId: id(31),
              quantity: "3",
              confirmedExpiryDate: dates.expiryDate,
            },
            {
              traceId: id(30),
              quantity: "1",
              confirmedExpiryDate: dates.expiryDate,
            },
          ],
        },
      ],
      [
        {
          ...position,
          quantity: "4",
          traces: [
            {
              traceId: id(30),
              quantity: "2",
              confirmedExpiryDate: dates.expiryDate,
            },
            {
              traceId: id(32),
              quantity: "2",
              confirmedExpiryDate: dates.expiryDate,
            },
          ],
        },
      ],
    ]);
    const policies = new Map([[articleId, lotPolicy]]);
    expect(() =>
      assertPackedTraces(draftState, reserved, policies),
    ).not.toThrow();
    removePackTrace(draftState, reserved, {
      ...request,
      type: "remove-trace",
      pieceId: id(11),
      position,
      trace: { kind: "lot", code: "A" },
    });
    expect(draftState.pieces[1]!.positions[0]).toMatchObject({
      quantity: "2",
      traces: [{ traceId: id(32), quantity: "2" }],
    });
    expect(() => assertPackedTraces(draftState, reserved, policies)).toThrow(
      expect.objectContaining({ code: "PACKTISCH_TRACE_INCOMPLETE" }),
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), { ...a, quantity: 2 }),
      lotPolicy,
    );
    expect(() =>
      assertPackedTraces(draftState, reserved, policies),
    ).not.toThrow();
  });

  it("keeps allocations separate when the same receipt trace serves two order lines", () => {
    const draftState = draft();
    const other = { ...position, lineId: id(5) };
    const reserved = [pick(id(30), "2"), pick(id(30), "1", other)];
    const selection = { kind: "lot", code: "A", ...dates } as const;
    capturePackTrace(
      draftState,
      reserved,
      capture(id(10), { ...selection, quantity: 2 }),
      lotPolicy,
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), { ...selection, quantity: 1 }, other),
      lotPolicy,
    );
    expect(() =>
      assertPackedTraces(
        draftState,
        reserved,
        new Map([[articleId, lotPolicy]]),
      ),
    ).not.toThrow();
  });

  it("rejects wrong or duplicate serials across parcels and permits moving a captured unit", () => {
    const draftState = draft();
    const reserved = [
      pick(id(31), "1", {
        serialNumber: "SN-01",
        lotNumber: null,
        expiryDate: null,
      }),
    ];
    const selection = { kind: "serial", code: "SN-01" } as const;
    expect(() =>
      capturePackTrace(
        draftState,
        reserved,
        capture(id(10), { ...selection, code: "WRONG" }),
        serialPolicy,
      ),
    ).toThrow(
      expect.objectContaining({ code: "PACKTISCH_TRACE_NOT_RESERVED" }),
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(10), selection),
      serialPolicy,
    );
    expect(() =>
      capturePackTrace(
        draftState,
        reserved,
        capture(id(11), selection),
        serialPolicy,
      ),
    ).toThrow(
      expect.objectContaining({ code: "PACKTISCH_SERIAL_ALREADY_CAPTURED" }),
    );
    expect(draftState.pieces[1]!.positions).toEqual([]);
    removePackTrace(draftState, reserved, {
      ...request,
      type: "remove-trace",
      pieceId: id(10),
      position,
      trace: selection,
    });
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), selection),
      serialPolicy,
    );
    expect(draftState.pieces[0]!.positions).toEqual([]);
    expect(() =>
      assertPackedTraces(
        draftState,
        reserved,
        new Map([[articleId, serialPolicy]]),
      ),
    ).not.toThrow();
  });

  it("validates lot, quantity and mandatory dates before changing the draft", () => {
    const draftState = draft();
    const reserved = [pick(id(31), "1")];
    const selection = { kind: "lot", code: "A", quantity: 1 } as const;
    const invalid = [
      {
        trace: { ...selection, ...dates, code: "B" },
        reason: "PACKTISCH_TRACE_NOT_RESERVED",
      },
      { trace: selection, reason: "PACKTISCH_EXPIRY_REQUIRED" },
      {
        trace: { ...selection, expiryDate: "2027-03-16" },
        reason: "PACKTISCH_EXPIRY_MISMATCH",
      },
      {
        trace: { ...selection, ...dates, quantity: 2 },
        reason: "PACKTISCH_QUANTITY_EXCEEDED",
      },
    ];
    for (const { trace, reason } of invalid) {
      expect(() =>
        capturePackTrace(
          draftState,
          reserved,
          capture(id(10), trace),
          lotPolicy,
        ),
      ).toThrow(expect.objectContaining({ code: reason }));
      expect(draftState).toEqual(draft());
    }
  });

  it("checks exact allocations and the current policy before completing a traced pick", () => {
    const draftState = draft();
    const reserved = [pick(id(31), "1"), pick(id(32), "1", { lotNumber: "B" })];
    capturePackTrace(
      draftState,
      reserved,
      capture(id(10), { kind: "lot", code: "A", quantity: 1, ...dates }),
      lotPolicy,
    );
    capturePackTrace(
      draftState,
      reserved,
      capture(id(11), { kind: "lot", code: "B", quantity: 1, ...dates }),
      lotPolicy,
    );
    expect(() =>
      assertPackedTraces(
        draftState,
        reserved,
        new Map([[articleId, serialPolicy]]),
      ),
    ).toThrow(
      expect.objectContaining({ code: "PACKTISCH_TRACE_POLICY_CHANGED" }),
    );
    expect(() =>
      assertPackedTraces(
        draftState,
        [reserved[0]!, { ...reserved[1]!, traceId: id(33) }],
        new Map([[articleId, lotPolicy]]),
      ),
    ).toThrow(
      expect.objectContaining({ code: "PACKTISCH_TRACE_NOT_RESERVED" }),
    );
    const first = draftState.pieces[0]!.positions[0]!;
    first.traces![0]!.quantity = "2";
    expect(() =>
      assertPackedTraces(
        draftState,
        reserved,
        new Map([[articleId, lotPolicy]]),
      ),
    ).toThrow(expect.objectContaining({ code: "PACKTISCH_TRACE_INCOMPLETE" }));
  });

  it("reads legacy untracked drafts and rejects quantity-only proof for a tracked pick", () => {
    const draftState = draft();
    draftState.pieces[0]!.positions.push({ ...position, quantity: "1" });
    expect(packDraftSchema.parse(draftState)).toEqual(draftState);
    const untracked = {
      ...pick(id(31), "1"),
      traceId: null,
      lotNumber: null,
      expiryDate: null,
    };
    expect(() =>
      assertPackedTraces(draftState, [untracked], new Map()),
    ).not.toThrow();
    expect(() =>
      assertPackedTraces(
        draftState,
        [pick(id(31), "1")],
        new Map([[articleId, lotPolicy]]),
      ),
    ).toThrow(expect.objectContaining({ code: "PACKTISCH_TRACE_INCOMPLETE" }));
  });

  it("rejects caller-supplied trace IDs and invalid lot quantities in the station contract", () => {
    const valid = capture(id(10), {
      kind: "lot",
      code: "A",
      quantity: 1,
      ...dates,
    });
    expect(packAction.safeParse(valid).success).toBe(true);
    for (const trace of [
      { ...valid.trace, traceId: id(31) },
      { ...valid.trace, quantity: 0 },
      { ...valid.trace, quantity: 1.5 },
      { ...valid.trace, expiryDate: "2027-03-99" },
    ]) {
      expect(packAction.safeParse({ ...valid, trace }).success).toBe(false);
    }
  });
});
