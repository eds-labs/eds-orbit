import { z } from "zod";
import { stockTraceCode } from "./inventory-manual-movements.ts";
import { storedParcelPositions } from "./logistics-parcel-lines.ts";
import { salesPickListPreviewView } from "./sales-pick-list.ts";

export const packId = z.uuid().toLowerCase();
export const packOrderBarcodePrefix = "ORBIT:";
export const packOrderBarcode = z
  .string()
  .length(packOrderBarcodePrefix.length + 36)
  .refine(
    (value) =>
      value.startsWith(packOrderBarcodePrefix) &&
      packId.safeParse(value.slice(packOrderBarcodePrefix.length)).success,
  );
const label = z.string().trim().min(1).max(120);
export const packRole = z.enum(["operator", "supervisor"]);
export const packStationInput = z.strictObject({
  expectedRevision: z.int().positive().optional(),
  name: label,
  site: label,
  warehouseId: packId,
  enabled: z.boolean(),
  printRoutes: z.record(z.string().max(40), packId),
  grants: z
    .array(z.strictObject({ userId: label, role: packRole }))
    .max(250)
    .refine(
      (grants) =>
        new Set(grants.map((grant) => grant.userId)).size === grants.length,
    ),
});
export const packRouteInput = z.strictObject({
  warehouseId: packId,
  methodId: packId,
  enabled: z.boolean(),
  expectedRevision: z.int().positive().optional(),
});
export const packDeviceInput = z.strictObject({ label });
export const packEnrollInput = z.strictObject({
  deviceId: packId,
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expectedStationId: packId.optional(),
});
export const packCompatibilityView = z.strictObject({
  product: z.literal("Orbit ERP"),
  serverVersion: z.string().max(120),
  protocol: z.strictObject({ min: z.int().positive(), max: z.int().positive() }),
  minDesktopVersion: z.string(),
});
export const packProjectList = z.strictObject({
  items: z.array(z.strictObject({ id: packId, name: z.string(), workspaceName: z.string() })),
  cursor: packId.nullable(),
});
export const packSetupView = z.strictObject({
  items: z.array(z.strictObject({
    id: packId, name: z.string(), site: z.string(), warehouseName: z.string(),
  })),
});
export const packHeartBeatInput = z.strictObject({ appVersion: label });
export const packQueueQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(120).optional(),
  q: z.string().trim().min(1).max(120).optional(),
});
export const packQueueView = z.strictObject({
  items: z.array(
    z.strictObject({
      id: packId,
      orderId: packId,
      pickId: packId,
      warehouseId: packId,
      methodId: packId,
      orderReference: z.string(),
      customer: z.string().nullable().optional(),
      methodName: z.string().nullable().optional(),
      positionCount: z.int().nonnegative().optional(),
      deliveredOn: z.iso.date(),
      promisedDeliveryOn: z.iso.date().nullable(),
    }),
  ),
  cursor: z.string().nullable(),
});
export const packRecoveriesView = z.strictObject({
  items: z.array(
    z.strictObject({
      id: packId,
      taskId: packId,
      orderId: packId,
      stationId: packId,
      reference: z.string(),
      generation: z.int(),
      revision: z.int(),
      status: z.enum(["paused", "booked"]),
    }),
  ),
});
export const packClaimInput = z.union([
  z.strictObject({ taskId: packId }),
  z.strictObject({ barcode: packOrderBarcode }),
]);
export const packSessionQuery = z.strictObject({
  observationId: packId.optional(),
});
export const packMutation = z.strictObject({
  requestId: packId,
  generation: z.int().positive(),
  revision: z.int().positive(),
  contractVersion: z.literal(4).optional(),
});
export const packPosition = z.strictObject({ lineId: packId, itemId: packId });
const quantity = z.string().regex(/^\d{1,9}(?:\.\d{1,6})?$/);
const tracePortion = z.strictObject({ traceId: packId, quantity });
const materialSelection = z.strictObject({
  itemId: packId,
  traceId: packId.optional(),
});
const packTraceIdentity = z.strictObject({
  kind: z.enum(["serial", "lot"]),
  code: stockTraceCode,
});
const packTraceCapture = z.discriminatedUnion("kind", [
  packTraceIdentity.extend({ kind: z.literal("serial"), expiryDate: z.iso.date().optional() }),
  packTraceIdentity.extend({
    kind: z.literal("lot"),
    quantity: z.int().positive().max(999_999_999),
    expiryDate: z.iso.date().optional(),
  }),
]);
export const packAction = z.discriminatedUnion("type", [
  packMutation.extend({
    type: z.literal("trace"),
    pieceId: packId,
    position: packPosition,
    trace: packTraceCapture,
  }),
  packMutation.extend({
    type: z.literal("remove-trace"),
    pieceId: packId,
    position: packPosition,
    trace: packTraceIdentity,
  }),
  packMutation.extend({
    type: z.literal("scan"),
    pieceId: packId,
    code: z.string().min(1).max(256),
  }),
  packMutation.extend({
    type: z.literal("quantity"),
    pieceId: packId,
    position: packPosition,
    quantity,
  }),
  packMutation.extend({
    type: z.literal("move"),
    sourcePieceId: packId,
    targetPieceId: packId,
    position: packPosition,
    contents: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("quantity"), quantity }),
      z.strictObject({
        kind: z.literal("trace"),
        traces: z.array(tracePortion).min(1).max(100),
      }),
    ]),
  }),
  packMutation.extend({
    type: z.literal("piece"),
    pieceId: packId,
    packagingId: packId.nullable(),
    dimensionsMm: z
      .tuple([
        z.int().positive().max(10000),
        z.int().positive().max(10000),
        z.int().positive().max(10000),
      ])
      .nullable(),
    weightG: z.int().positive().max(10000000).nullable(),
    inspectionConfirmed: z.literal(true).optional(),
    expectedPackagingVersion: z.int().positive().optional(),
    material: materialSelection.optional(),
    weightSource: z.enum(["scale", "manual"]).optional(),
  }),
  packMutation.extend({ type: z.literal("active-piece"), pieceId: packId }),
  packMutation.extend({ type: z.literal("remove-piece"), pieceId: packId }),
  packMutation.extend({ type: z.literal("renew") }),
  packMutation.extend({ type: z.literal("pause") }),
  packMutation.extend({ type: z.literal("cancel"), confirmed: z.literal(true) }),
  packMutation.extend({ type: z.literal("check") }),
  packMutation.extend({ type: z.literal("book") }),
]);
export const packResolveInput = packMutation.extend({
  action: z.enum(["resume", "takeover", "release"]),
  reason: z.string().trim().min(3).max(400),
});
const receiptPosition = packPosition.extend({
  quantity,
  traces: z.array(tracePortion.extend({
    confirmedExpiryDate: z.iso.date().optional(),
  })).min(1).optional(),
});
export const packDraftSchema = z.strictObject({
  activePiece: packId,
  nextPieceNumber: z.int().positive().max(2_147_483_647).optional(),
  pieces: z
    .array(
      z.strictObject({
        id: packId,
        number: z.int().positive().max(2_147_483_647).optional(),
        packagingId: packId.nullable(),
        dimensionsMm: z.tuple([z.int(), z.int(), z.int()]).nullable(),
        weightG: z.int().nullable(),
        weightSource: z.enum(["scale", "manual"]).optional(),
        material: materialSelection.optional(),
        inspection: z.strictObject({
          fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
          packagingVersion: z.int().positive().nullable(),
        }).optional(),
        inspectionCurrent: z.boolean().optional(),
        positions: z.array(receiptPosition).max(100),
        shipmentLines: storedParcelPositions.optional(),
      }),
    )
    .min(1)
    .max(30),
  checkedToken: z.string().nullable(),
});
export const packSessionView = z.strictObject({
  id: packId,
  taskId: packId,
  orderId: packId,
  stationId: packId,
  status: z.string(),
  leaseUntil: z.iso.datetime(),
  generation: z.int(),
  revision: z.int(),
  hasEvidence: z.boolean(),
  draft: packDraftSchema,
  deliveryId: packId.nullable(),
  observation: z
    .strictObject({
      requestId: packId,
      outcome: z.enum(["accepted", "rejected"]),
      reason: z.string().optional(),
    })
    .optional(),
});
export const packOrderView = z.strictObject({
  id: packId,
  orderId: packId,
  pickId: packId,
  reference: z.string().nullable(),
  status: z.string(),
  methodId: packId,
  methodName: z.string().nullable().optional(),
  weightRequired: z.boolean().optional(),
  blocker: z.string().nullable(),
  groups: salesPickListPreviewView.shape.groups,
  articles: z.array(
    z.strictObject({
      id: packId,
      ean: z.string().nullable(),
      identifiers: z.array(
        z.strictObject({
          articleId: packId,
          kind: z.string(),
          value: z.string(),
          unitCode: z.string().nullable(),
        }),
      ),
    }),
  ),
  session: packSessionView.nullable(),
});
export const packContextView = z.strictObject({
  projectId: packId,
  stationId: packId,
  deviceId: packId,
  warehouseId: packId,
  stationName: z.string(),
  hasOpenWork: z.boolean().optional(),
  hasPendingPrint: z.boolean().optional(),
  role: packRole,
  multiParcel: z.boolean().optional(),
  current: z.strictObject({ id: packId, taskId: packId }).nullable(),
});
export const packPackagingView = z.strictObject({
  items: z.array(
    z.strictObject({
      id: packId,
      code: z.string(),
      name: z.string(),
      outerLengthMm: z.number(),
      outerWidthMm: z.number(),
      outerHeightMm: z.number(),
      tareGrams: z.number(),
      version: z.number().int().positive().optional(),
      maxPayloadGrams: z.number().int().positive().optional(),
      trackMaterial: z.boolean(),
    }),
  ),
});
export const packMaterialQuery = z.strictObject({ itemId: packId.optional() });
export const packMaterialView = z.strictObject({
  positions: z.array(z.strictObject({
    itemId: packId,
    available: z.int().positive(),
    traceRequired: z.boolean(),
    locationCode: z.string(),
  })),
  traces: z.array(z.strictObject({
    traceId: packId,
    serialNumber: z.string().nullable(),
    lotCode: z.string().nullable(),
    expiresOn: z.iso.date().nullable(),
    available: z.int().positive(),
  })),
});
export type PackDraft = z.infer<typeof packDraftSchema>;
export type PackAction = z.infer<typeof packAction>;
export type PackResolve = z.infer<typeof packResolveInput>;
