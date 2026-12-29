import { z } from "zod";
import {
  Prisma,
  scopedRead,
  type DbTx,
} from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import {
  commercePartnerChannelPage,
  commercePartnerCustomerQuery,
  commercePartnerIdentityPage,
  type CommercePartnerChannelPage,
  type CommercePartnerIdentityPage,
} from "../../../../../packages/schemas/src/commerce-partner-history.ts";
import type { RoutesContribution } from "../../platform/http/routes.ts";
import {
  assertModuleEnabled,
  moduleActive,
} from "../../platform/modules/enforcement.ts";
import { DomainError } from "../../platform/shared.ts";
import { scopeFor } from "../../platform/tenancy/auth.ts";
import { effectiveRole } from "../../platform/tenancy/module-roles.ts";
import { can } from "../../platform/tenancy/permissions.ts";
import { CRM_READ, requirePartnerIdentity } from "../crm/contract.ts";
import { SALES_READ } from "../sales/contract.ts";
import { COMMERCE_READ } from "./permissions.ts";
import { commerceOrderReceiptKind } from "./order-inbox.ts";

type OrderTarget = { partnerId: string } | { orderId: string };
type CustomerTarget = Extract<OrderTarget, { partnerId: string }>;
type PageQuery = z.output<typeof commercePartnerCustomerQuery>;

function ordersForCustomer(scope: Scope, target: OrderTarget) {
  const match =
    "partnerId" in target
      ? Prisma.sql`customer."partnerId" = ${target.partnerId}::uuid`
      : Prisma.sql`sale.id = ${target.orderId}::uuid`;
  // A mutable CommerceCustomerIdentity never reassigns an existing order.
  // Draft release clears draftPartnerId and retains the native customer and company.
  // A new receipt can replace the display number before it updates the native draft.
  return Prisma.sql`
    SELECT sale.id AS "orderId", imported."accountId", channel.id AS "channelId",
           channel.kind AS origin, channel.name AS "channelName",
           CASE WHEN receipt.state = 'draft_created' THEN imported."externalOrderNumber" END AS "externalOrderNumber"
    FROM "CommerceOrderImport" imported
    JOIN "SalesCustomerProfile" customer ON
      (customer."workspaceId", customer."projectId", customer.id) =
      (imported."workspaceId", imported."projectId", imported."customerId")
    JOIN "FinanceSaleOrder" sale ON
      (sale."workspaceId", sale."projectId", sale.id) =
      (imported."workspaceId", imported."projectId", imported."orderId")
    JOIN "CommerceChannel" channel ON
      (channel."workspaceId", channel."projectId", channel."accountId", channel.id) =
      (imported."workspaceId", imported."projectId", imported."accountId", imported."channelId")
    LEFT JOIN "CommerceInboxReceipt" receipt ON
      (receipt."workspaceId", receipt."projectId", receipt."channelId", receipt.id) =
      (imported."workspaceId", imported."projectId", imported."channelId", imported."currentReceiptId")
      AND receipt.kind = ${commerceOrderReceiptKind}
    WHERE imported."workspaceId" = ${scope.workspaceId}::uuid
      AND imported."projectId" = ${scope.projectId}::uuid
      AND ${match}
      AND (
        (sale."draftPartnerId" = customer."partnerId"
          AND sale."draftSnapshot" ->> 'customerId' = customer.id::text)
        OR (
          sale."draftPartnerId" IS NULL
          AND sale."releaseSnapshot" ->> 'customerId' = customer.id::text
          AND sale."releaseSnapshot" ->> 'partnerId' = customer."partnerId"::text
          AND EXISTS (
            SELECT 1 FROM "CrmCompany" company
            WHERE company."workspaceId" = customer."workspaceId"
              AND company."projectId" = customer."projectId"
              AND company.id = sale."releaseCompanyId"
              AND company."counterpartyId" = customer."partnerId"
          )
        )
      )
  `;
}

export async function commercePartnerOrderSource(
  tx: DbTx,
  scope: Scope,
  target: OrderTarget,
) {
  const role = effectiveRole(scope, "commerce");
  if (
    scope.userId.startsWith("api_key:") ||
    role === "none" ||
    !can({ role }, COMMERCE_READ)
  )
    return null;
  if (!(await moduleActive(tx, scope, "commerce"))) return null;
  return ordersForCustomer(scope, target);
}

function resultPage<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return {
    items,
    next: rows.length > limit ? (items.at(-1)?.id ?? null) : null,
  };
}

function accountFields() {
  return Prisma.sql`jsonb_build_object(
    'id', account.id, 'name', account.name, 'platformType', account."platformType",
    'status', account.status
  ) AS account`;
}

async function listIdentities(
  tx: DbTx,
  scope: Scope,
  { partnerId }: CustomerTarget,
  query: PageQuery,
) {
  const after = query.after
    ? Prisma.sql`AND identity.id > ${query.after}::uuid`
    : Prisma.empty;
  const rows = await tx.$queryRaw<CommercePartnerIdentityPage["items"]>`
    SELECT identity.id, identity."externalRef" AS "externalCustomerId", ${accountFields()}
    FROM "CommerceCustomerIdentity" identity
    JOIN "SalesCustomerProfile" customer ON
      (customer."workspaceId", customer."projectId", customer.id) =
      (identity."workspaceId", identity."projectId", identity."customerId")
    JOIN "CommercePlatformAccount" account ON
      (account."workspaceId", account."projectId", account.id) =
      (identity."workspaceId", identity."projectId", identity."accountId")
    WHERE identity."workspaceId" = ${scope.workspaceId}::uuid
      AND identity."projectId" = ${scope.projectId}::uuid
      AND customer."partnerId" = ${partnerId}::uuid
      ${after}
    ORDER BY identity.id
    LIMIT ${query.limit + 1}
  `;
  return resultPage(rows, query.limit);
}

async function listChannels(
  tx: DbTx,
  scope: Scope,
  target: CustomerTarget,
  query: PageQuery,
) {
  const after = query.after
    ? Prisma.sql`AND channel.id > ${query.after}::uuid`
    : Prisma.empty;
  const rows = await tx.$queryRaw<CommercePartnerChannelPage["items"]>`
    WITH used_channels AS (
      SELECT DISTINCT source."accountId", source."channelId"
      FROM (${ordersForCustomer(scope, target)}) source
    )
    SELECT channel.id, channel.name, channel.kind, channel.status, ${accountFields()}
    FROM "CommerceChannel" channel
    JOIN "CommercePlatformAccount" account ON
      (account."workspaceId", account."projectId", account.id) =
      (channel."workspaceId", channel."projectId", channel."accountId")
    JOIN used_channels used ON (used."accountId", used."channelId") = (account.id, channel.id)
    WHERE channel."workspaceId" = ${scope.workspaceId}::uuid
      AND channel."projectId" = ${scope.projectId}::uuid
      ${after}
    ORDER BY channel.id
    LIMIT ${query.limit + 1}
  `;
  return resultPage(rows, query.limit);
}

async function requireCustomerContext(
  tx: DbTx,
  scope: Scope,
  partnerId: string,
) {
  const crmRole = effectiveRole(scope, "crm");
  const salesRole = effectiveRole(scope, "sales");
  const crm =
    crmRole !== "none" &&
    can({ role: crmRole }, CRM_READ) &&
    (await moduleActive(tx, scope, "crm"));
  const sales =
    !crm &&
    salesRole !== "none" &&
    can({ role: salesRole }, SALES_READ) &&
    (await moduleActive(tx, scope, "sales"));
  if (!(crm || sales)) throw new DomainError("FORBIDDEN", 403);
  await requirePartnerIdentity(tx, scope, partnerId);
}

const params = z.object({
  projectId: z.uuid().toLowerCase(),
  id: z.uuid().toLowerCase(),
});
const response = z.union([
  commercePartnerIdentityPage,
  commercePartnerChannelPage,
]);
const schemaOptions = { target: "draft-7", unrepresentable: "any" } as const;

export const commercePartnerHistoryRoutes: RoutesContribution = ({
  app,
  auth,
}) => {
  app.get(
    "/api/projects/:projectId/commerce/partners/:id/customer-context",
    {
      config: { openApiResponse: "declared", orbitReadOnlyModuleCheck: true },
      schema: {
        params: z.toJSONSchema(params, schemaOptions),
        querystring: z.toJSONSchema(commercePartnerCustomerQuery, {
          ...schemaOptions,
          io: "input",
        }),
        response: { 200: z.toJSONSchema(response, schemaOptions) },
      },
      validatorCompiler: () => (value) => ({ value }),
    },
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      const { projectId, id: partnerId } = params.parse(req.params);
      const scope = await scopeFor(auth, req, projectId, COMMERCE_READ);
      const query = commercePartnerCustomerQuery.parse(req.query);
      return scopedRead(scope.workspaceId, scope.projectId, async (tx) => {
        await assertModuleEnabled(tx, scope, "commerce");
        await requireCustomerContext(tx, scope, partnerId);
        const target = { partnerId };
        return query.kind === "identities"
          ? commercePartnerIdentityPage.parse(
              await listIdentities(tx, scope, target, query),
            )
          : commercePartnerChannelPage.parse(
              await listChannels(tx, scope, target, query),
            );
      });
    },
  );
};
