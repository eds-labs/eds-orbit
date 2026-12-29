import { type DbTx } from "../../../../../packages/db/src/index.ts";
import { loadConfig } from "../../../../../packages/config/src/index.ts";
import {
  commerceDashboardWidgets, type CommerceDashboardMetric, type CommerceMetricValue,
} from "../../../../../packages/module-contracts/src/commerce-dashboard.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { availableErpTargets } from "../../platform/erp/favorites.ts";
import { enabledModules } from "../../platform/modules/enforcement.ts";
import { commerceTenant } from "./contract.ts";
import { commerceNotFound } from "./records.ts";
import {
  countWorkspaceRows, workspaceAccess, workspaceImportRows, workspaceSyncStreams,
} from "./workspace-lists.ts";
import { listingContentIssue, memberListingPrices } from "./workspace-readiness.ts";

export async function workspaceDashboardCatalog(tx: DbTx, scope: Scope) {
  const config = loadConfig();
  const targets = availableErpTargets(scope, await enabledModules(tx, scope), config);
  return Object.entries(commerceDashboardWidgets).flatMap(([key, widget]) =>
    targets.has(widget.target) && (!("feature" in widget) || config[widget.feature] === "true")
      ? [key as CommerceDashboardMetric] : []);
}

const value = (de: string, en: string, count: number | string | null, query?: string): CommerceMetricValue =>
  ({ label: { de, en }, value: count, query });

export async function workspaceMetric(tx: DbTx, scope: Scope, metric: CommerceDashboardMetric): Promise<CommerceMetricValue[]> {
  if (!(await workspaceDashboardCatalog(tx, scope)).includes(metric)) throw commerceNotFound();
  const tenant = commerceTenant(scope);
  const allowed = await workspaceAccess(tx, scope);
  switch (metric) {
    case "channels":
      return [value("Aktiv", "Active", await tx.commerceChannel.count({
        where: { ...tenant, status: "active", account: { status: "active", installation: { status: "active" } } },
      }))];
    case "connections": {
      const [seen, unseen, inactive] = await Promise.all([
        tx.commerceInstallation.count({ where: { ...tenant, status: "active", lastSeenAt: { not: null } } }),
        tx.commerceInstallation.count({ where: { ...tenant, status: "active", lastSeenAt: null } }),
        tx.commerceInstallation.count({ where: { ...tenant, status: { not: "active" } } }),
      ]);
      return [value("Kontakt erfasst", "Contact recorded", seen, "status=active&contact=seen"),
        value("Noch kein Kontakt", "No contact recorded", unseen, "status=active&contact=unseen"), value("Inaktiv oder archiviert", "Inactive or archived", inactive)];
    }
    case "synchronization": {
      const state = await tx.commerceSyncState.findFirst({
        where: { ...tenant, stream: { in: workspaceSyncStreams(allowed) }, lastSuccessAt: { not: null } },
        orderBy: [{ lastSuccessAt: "desc" }, { channelId: "asc" }, { stream: "asc" }],
      });
      return [value("Bestätigt", "Confirmed", state?.lastSuccessAt?.toISOString() ?? null,
        state ? new URLSearchParams({ channel: state.channelId }).toString() : undefined)];
    }
    case "listings": {
      if (!allowed("inventory.read")) throw commerceNotFound();
      const [published, failed] = await Promise.all([
        tx.commerceListing.count({ where: { ...tenant, observedState: "published" } }),
        tx.commerceListing.count({ where: { ...tenant, observedState: "error" } }),
      ]);
      return [value("Veröffentlicht", "Published", published, "observed=published"), value("Fehlerhaft", "Failed", failed, "observed=error")];
    }
    case "content": {
      if (!allowed("inventory.read")) throw commerceNotFound();
      let count = 0;
      let after: string | undefined;
      do {
        const rows: { id: string; channelId: string; articleId: string }[] = await tx.commerceListing.findMany({
          where: { ...tenant, status: "active", desiredState: "published", id: after ? { gt: after } : undefined },
          select: { id: true, channelId: true, articleId: true }, orderBy: { id: "asc" }, take: 50,
        });
        for (const row of rows) if (await listingContentIssue(tx, scope, row)) count++;
        after = rows.length === 50 ? rows.at(-1)?.id : undefined;
      } while (after);
      return [value("Listings mit offenen Stammdaten", "Listings with missing data", count)];
    }
    case "prices": {
      if (!allowed("sales.pricing.read") || !allowed("inventory.read")) throw commerceNotFound();
      const profiles = await tx.commercePriceProfile.findMany({ where: { ...tenant, enabled: true }, select: { id: true, channelId: true } });
      let missing = 0;
      let invalid = 0;
      for (const profile of profiles) {
        let after: string | undefined;
        do {
          const rows: Awaited<ReturnType<DbTx["commerceListing"]["findMany"]>> = await tx.commerceListing.findMany({
            where: { ...tenant, channelId: profile.channelId, status: "active", desiredState: "published", id: after ? { gt: after } : undefined },
            orderBy: { id: "asc" }, take: 50,
          });
          const prices = await memberListingPrices(tx, scope, rows, profile.id);
          missing += rows.length - prices.length;
          invalid += prices.filter(price => price.status === "invalid").length;
          after = rows.length === 50 ? rows.at(-1)?.id : undefined;
        } while (after);
      }
      return [value("Fehlend", "Missing", missing, "status=missing"), value("Ungültig", "Invalid", invalid, "status=invalid")];
    }
    case "conflicts":
      return [value("Offen", "Open", await countWorkspaceRows(tx, scope, "stock-conflicts", allowed))];
    case "imports": {
      if (!allowed("sales.read")) throw commerceNotFound();
      const [row] = await tx.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM (${workspaceImportRows(scope)}) current WHERE status = 'accepted'
      `;
      return [value("Neu eingegangen", "New arrivals", row!.count)];
    }
    case "clarifications":
      return [value("Klärung erforderlich", "Needs clarification", await countWorkspaceRows(tx, scope, "clarifications", allowed))];
    case "followUp":
      return [value("Offen", "Open", await countWorkspaceRows(tx, scope, "open-follow-up", allowed))];
  }
}
