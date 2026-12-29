import { canReadShipmentCommerce } from "../commerce/contract.ts";
import { inspectBoundShipmentChannel } from "./shipment-tariff.ts";
import { z } from "zod";
import { scopedRead } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  shipmentCommerceChannel,
  shipmentCommerceEligibility,
  shipmentCommerceList,
  type ShipmentCommerceEligibility,
  type ShipmentCommerceList,
} from "../../../../../packages/schemas/src/logistics-commerce-read.ts";
import { defineTool } from "../../platform/agents/tools/registry.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import { LOGISTICS_READ_SCOPE } from "../../platform/mcp/scopes.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { moduleScope } from "../../platform/tenancy/module-roles.ts";
import { authorize } from "../../platform/tenancy/permissions.ts";
import { DomainError, hash } from "../../shared.ts";
import { requireModule } from "./gate.ts";
import { READ } from "./permissions.ts";
import { assessShipment, shipment } from "./service.ts";

const blockedNativePreconditions = new Set([
  "SHIPMENT_DESTINATION_MISMATCH",
  "SHIPMENT_PICKUP_LOCATION_MISMATCH",
  "SUPPLIER_DISPATCH_EXTERNAL",
]);

export async function readShipmentCommerceEligibility(
  scope: Scope,
  shipmentId: string,
  channelId?: string | null,
): Promise<ShipmentCommerceEligibility> {
  authorize(scope, READ);
  return scopedRead(
    scope.workspaceId,
    scope.projectId,
    async (tx) => {
      const row = await shipment(tx, scope, shipmentId);
      const lifecycle = {
        status: row.status,
        bookingState: row.bookingState,
        lastEventAt: row.lastEventAt?.toISOString() ?? null,
      };
      const outcome = await canReadShipmentCommerce(tx, scope)
        ? await inspectBoundShipmentChannel(tx, scope, row, channelId)
        : { status: "disabled" as const };
      const channel: ShipmentCommerceEligibility["channel"] =
        outcome.status === "mapped" ? { status: "mapped", reasonCode: outcome.reasonCode, mapping: "approved", ruleScope: outcome.ruleScope } :
        outcome.status === "blocked" ? {
          status: "blocked", reasonCode: outcome.reasonCode,
          mapping: "mapped" in outcome && outcome.mapped ? "approved" : "unavailable",
        } :
        outcome.status === "internal" && !channelId ? { status: "internal", reasonCode: "INTERNAL_ORDER", mapping: "not_applicable" } : {
          status: "unsupported",
          reasonCode: channelId ? "CHANNEL_INTEGRATION_UNSUPPORTED" : "CHANNEL_REQUIRED",
          mapping: "unsupported",
        };

      const snapshot = (
        local: ShipmentCommerceEligibility["local"],
        asOf: string,
        facts: unknown,
      ) =>
        shipmentCommerceEligibility.parse({
          version: 1,
          shipmentId: row.id,
          asOf,
          revision: hash({
            version: 1,
            workspaceId: scope.workspaceId,
            projectId: scope.projectId,
            shipmentId: row.id,
            lifecycle,
            local,
            facts,
            ...(channel.status !== "unsupported" && { channel, revision: "revision" in outcome ? outcome.revision : null }),
          }),
          local,
          channel,
        });

      try {
        const assessment = await assessShipment(tx, scope, row);
        return snapshot(
          {
            decision: assessment.decision,
            reasonCodes: [
              ...new Set(assessment.issues.map(({ code }) => code)),
            ].sort(),
          },
          assessment.evaluatedAt,
          {
            action: assessment.action,
            revisions: assessment.revisions
              .map(({ domain, id, revision }) => `${domain}:${id}:${revision}`)
              .sort(),
          },
        );
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          !blockedNativePreconditions.has(error.code)
        )
          throw error;
        return snapshot(
          { decision: "blocked", reasonCodes: [error.code] },
          new Date().toISOString(),
          null,
        );
      }
    },
    undefined,
    { consistent: true },
  );
}

export async function listCommerceShipments(
  scope: Scope,
  { cursor, limit }: { cursor: string | null; limit: number | null },
): Promise<ShipmentCommerceList> {
  authorize(scope, READ);
  const size = limit ?? 25;
  return scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
    await requireModule(tx, scope);
    const rows = await tx.financeShipment.findMany({
      where: {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        ...(cursor && { id: { gt: cursor } }),
      },
      orderBy: { id: "asc" },
      take: size + 1,
      select: {
        id: true,
        originShipmentId: true,
        status: true,
        bookingState: true,
        createdAt: true,
        lastEventAt: true,
      },
    });
    const page = rows.slice(0, size);
    return shipmentCommerceList.parse({
      version: 1,
      asOf: new Date().toISOString(),
      items: page.map((row) => ({
        shipmentId: row.id,
        direction: row.originShipmentId ? "return" : "outbound",
        status: row.status,
        bookingState: row.bookingState,
        createdAt: row.createdAt.toISOString(),
        lastEventAt: row.lastEventAt?.toISOString() ?? null,
      })),
      nextCursor: rows.length > size ? page.at(-1)!.id : null,
    });
  });
}

const listInput = z.strictObject({
  cursor: z.uuid().nullable(),
  limit: z.int().min(1).max(50).nullable(),
});
const eligibilityInput = z.strictObject({
  shipmentId: z.uuid(),
  channelId: z
    .string()
    .refine((value) => shipmentCommerceChannel.safeParse(value).success)
    .nullable(),
});
const query = z.strictObject({ channelId: shipmentCommerceChannel.optional() });
const { $schema: _responseDraft, ...response } = z.toJSONSchema(
  shipmentCommerceEligibility,
  { target: "draft-7" },
);
const { $schema: _queryDraft, ...querystring } = z.toJSONSchema(query, {
  target: "draft-7",
  io: "input",
});

export const logisticsCommerceRoutes: RoutesContribution = ({ app, auth }) => {
  app.get<{ Params: { projectId: string; id: string } }>(
    "/api/projects/:projectId/finance/shipping/:id/commerce-eligibility",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: { querystring, response: { 200: response } },
      validatorCompiler: () => (value: unknown) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const scope = await scopeFor(auth, req, req.params.projectId, READ);
      const { channelId } = query.parse(req.query);
      return readShipmentCommerceEligibility(
        scope,
        z.uuid().parse(req.params.id),
        channelId,
      );
    },
  );
};

const logisticsCommerceTool = {
  namespace: "logistics",
  risk: "R0_read" as const,
  permission: READ,
  exposure: { assistant: false, mcp: true },
  mcpScopes: [LOGISTICS_READ_SCOPE],
  mcpProjectRequired: true,
  deferLoading: true,
};

export const logisticsCommerceTools = [
  defineTool({
    name: "logistics_shipments_list",
    ...logisticsCommerceTool,
    description:
      "Read a project shipment page with stable IDs, direction, status and timestamps. Use the returned next cursor or null for the first page. Null limit defaults to 25.",
    parameters: listInput,
    outputSchema: shipmentCommerceList,
    async execute({ scope }, args) {
      return {
        output: await listCommerceShipments(
          moduleScope(scope, "logistics"),
          listInput.parse(args),
        ),
        cards: [],
      };
    },
  }),
  defineTool({
    name: "logistics_shipment_eligibility",
    ...logisticsCommerceTool,
    description:
      "Read native product and transport checks and the authorized Commerce decision. A supplied channel is only checked against the committed shipment source.",
    parameters: eligibilityInput,
    outputSchema: shipmentCommerceEligibility,
    async execute({ scope }, args) {
      const { shipmentId, channelId } = eligibilityInput.parse(args);
      return {
        output: await readShipmentCommerceEligibility(
          moduleScope(scope, "logistics"),
          shipmentId,
          channelId,
        ),
        cards: [],
      };
    },
  }),
];
