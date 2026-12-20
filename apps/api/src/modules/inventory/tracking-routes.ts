import { z } from "zod";
import { Prisma, type DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { DomainError } from "../../shared.ts";
import type { RouteContext } from "../../platform/http/routes.ts";
import type { InventoryRouteContract } from "./directory.ts";
import { inModule } from "./http.ts";
import { READ, WRITE } from "./permissions.ts";
import {
  postTrackedMovement,
  trackedMovementInput,
  trackedMovementReceipt,
} from "./tracked-movements.ts";
import {
  changeTrackingPolicy,
  readTrackingPolicy,
  trackingPolicyView,
  trackingSlices,
} from "./tracking-policy.ts";

const uuid = z.uuid();
const cursorView = z.string().regex(/^[0-9a-f-]{36}\.[0-9a-f-]{36}$/i);
const trackingQuery = z.strictObject({
  cursor: cursorView.optional(),
  traceCursor: uuid.optional(),
});
const traceView = z.object({
  id: uuid,
  itemId: uuid,
  lotId: uuid.nullable(),
  lotCode: z.string().nullable(),
  expiresOn: z.iso.date().nullable(),
  serial: z.string().nullable(),
  onHand: z.int(),
  reserved: z.int(),
  inspectionOnHand: z.int(),
  receivedAt: z.iso.datetime(),
  expired: z.boolean(),
});
const movementView = z.object({
  traceId: uuid,
  movementId: uuid,
  delta: z.int(),
  reservedDelta: z.int(),
  inspectionDelta: z.int(),
  reversesMovementId: uuid.nullable(),
  kind: z.string(),
  createdAt: z.iso.datetime(),
});
const trackingView = z.object({
  policy: trackingPolicyView,
  items: z.array(traceView),
  movements: z.array(movementView),
  nextCursor: cursorView.nullable(),
  nextTraceCursor: uuid.nullable(),
});
const pageSize = 50;

async function read(
  tx: DbTx,
  scope: Scope,
  articleId: string,
  { cursor, traceCursor }: z.infer<typeof trackingQuery> = {},
) {
  const policy = await readTrackingPolicy(tx, scope, articleId);
  const items = await trackingSlices(
    tx,
    scope,
    { articleId },
    { cursor: traceCursor, take: pageSize + 1 },
  );
  const identity = Prisma.sql`t."workspaceId" = ${scope.workspaceId}::uuid
    AND t."projectId" = ${scope.projectId}::uuid AND t."articleId" = ${articleId}::uuid`;
  let older = Prisma.empty;
  if (cursor) {
    const [movementId, traceId] = cursor.split(".");
    const [pointer] = await tx.$queryRaw<{ createdAt: Date }[]>`
      SELECT m."createdAt" FROM "InventoryStockTraceMovement" d
      JOIN "InventoryStockTrace" t
        ON (t."workspaceId",t."projectId",t.id) = (d."workspaceId",d."projectId",d."traceId")
      JOIN "FinanceStockMovement" m
        ON (m."workspaceId",m."projectId",m.id) = (d."workspaceId",d."projectId",d."movementId")
      WHERE ${identity} AND d."movementId" = ${uuid.parse(movementId)}::uuid AND d."traceId" = ${uuid.parse(traceId)}::uuid
    `;
    if (!pointer) throw new DomainError("NOT_FOUND", 404);
    older = Prisma.sql`AND (m."createdAt", d."movementId", d."traceId")
      < (${pointer.createdAt}, ${movementId}::uuid, ${traceId}::uuid)`;
  }
  const movements = await tx.$queryRaw<
    (Omit<z.infer<typeof movementView>, "createdAt"> & { createdAt: Date })[]
  >`
    SELECT d."traceId",d."movementId",d.delta,d."reservedDelta",d."inspectionDelta",d."reversesMovementId",m.kind,m."createdAt"
    FROM "InventoryStockTraceMovement" d
    JOIN "InventoryStockTrace" t
      ON (t."workspaceId",t."projectId",t.id) = (d."workspaceId",d."projectId",d."traceId")
    JOIN "FinanceStockMovement" m
      ON (m."workspaceId",m."projectId",m.id) = (d."workspaceId",d."projectId",d."movementId")
    WHERE ${identity} ${older}
    ORDER BY m."createdAt" DESC, d."movementId" DESC, d."traceId" DESC LIMIT ${pageSize + 1}
  `;
  const last = movements[pageSize - 1];
  return {
    policy,
    items: items
      .slice(0, pageSize)
      .map((row) => ({ ...row, receivedAt: row.receivedAt.toISOString() })),
    movements: movements
      .slice(0, pageSize)
      .map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    nextCursor:
      movements.length > pageSize && last
        ? last.movementId + "." + last.traceId
        : null,
    nextTraceCursor: items.length > pageSize ? items[pageSize - 1]!.id : null,
  };
}

export function registerTrackingRoutes(
  { app, auth }: Pick<RouteContext, "app" | "auth">,
  base: string,
  contract: InventoryRouteContract,
) {
  const articlePath = `${base}/articles/:id/tracking`;
  app.get(
    articlePath,
    contract(trackingView, { querystring: trackingQuery }),
    (req) =>
      inModule(auth, req, READ, (tx, scope, params) =>
        read(tx, scope, uuid.parse(params.id), trackingQuery.parse(req.query)),
      ),
  );
  app.patch(
    articlePath,
    contract(trackingView, { body: trackingPolicyView }),
    (req) =>
      inModule(auth, req, WRITE, async (tx, scope, params) => {
        const id = uuid.parse(params.id);
        await changeTrackingPolicy(
          tx,
          scope,
          id,
          trackingPolicyView.parse(req.body),
        );
        return read(tx, scope, id);
      }),
  );
  app.post(
    `${base}/stock-items/:id/tracked-movements`,
    contract(trackedMovementReceipt, { body: trackedMovementInput }),
    (req) =>
      inModule(auth, req, WRITE, (tx, scope, params) =>
        postTrackedMovement(
          tx,
          scope,
          uuid.parse(params.id),
          trackedMovementInput.parse(req.body),
        ),
      ),
  );
}
