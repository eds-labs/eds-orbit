import type { Config } from "../../../../../packages/config/src/index.ts";
import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { getDashboard } from "../../../../../packages/studio/src/dashboard.ts";
import {
  salesOrderReferenceFormKeys,
  salesOrderRelatedReferenceTables,
  type SalesOrderReferenceProfile,
} from "../../../../../packages/studio/src/profile-references.ts";
import { salesOrderListTable } from "../../../../../packages/studio/src/sales-order-list.ts";
import type { StudioProfileView } from "../../../../../packages/studio/src/profile.ts";
import { registeredRegistry } from "../modules/contributions.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { effectiveRole } from "../tenancy/module-roles.ts";
import { can } from "../tenancy/permissions.ts";
import { studioPermissions, type StudioViewRegistration } from "./access.ts";
import {
  dashboardAccess,
  dashboardLayoutContract,
  dashboardStudioPermissions,
  type Dashboard,
} from "./dashboard-access.ts";
import {
  checkedDashboardLayout,
  onlyAvailablePlacements,
  preserveUnavailablePlacements,
  projectDashboardLayout,
} from "./dashboard-projection.ts";
import { formStudioLayout, StudioLayoutError } from "./layouts.ts";
import {
  readStudioProfilePinnedLayout,
  type ProfileViewValidation,
} from "./profile-store.ts";
import {
  allowedDefinition,
  tableLayout,
  type StudioTableRegistration,
} from "./table-routes.ts";

export function studioProfileCatalog(
  forms: readonly StudioViewRegistration[],
  tables: readonly StudioTableRegistration[],
  config: Config,
) {
  const orders = tables.find(
    ({ definition }) => definition.viewKey === salesOrderListTable.viewKey,
  );
  const orderForms = forms.filter(({ view }) =>
    salesOrderReferenceFormKeys.has(view.key),
  );

  async function orderReferenceDefinition(
    tx: DbTx,
    scope: Scope,
    reference?: SalesOrderReferenceProfile,
  ) {
    if (!orders || orderForms.length !== salesOrderReferenceFormKeys.size)
      return null;
    const active = await enabledModules(tx, scope);
    const canEdit = (table: StudioTableRegistration) => {
      const { module } = table.definition;
      return (
        active.has(module) &&
        studioPermissions(scope, { ...table, view: { module } }).edit
      );
    };
    if (
      !canEdit(orders) ||
      !orderForms.every((form) => studioPermissions(scope, form).edit)
    )
      return null;
    const order = await allowedDefinition(tx, scope, orders.definition, active);
    if (!order) return null;
    if (!reference) return { order, related: [] };

    const related = await Promise.all(
      salesOrderRelatedReferenceTables(reference).map(
        async ({ definition, source }) => {
          const registration = tables.find(
            ({ definition: entry }) => entry.viewKey === definition.viewKey,
          );
          if (!registration || !canEdit(registration)) return null;
          if (source) {
            const permission = registeredRegistry()
              .modules.find(({ id }) => id === source.module)
              ?.permissions.find(({ key }) => key === source.permission);
            const role = effectiveRole(scope, source.module);
            if (
              !active.has(source.module) ||
              !permission ||
              role === "none" ||
              !can({ role }, permission)
            )
              return null;
          }
          return allowedDefinition(tx, scope, registration.definition, active);
        },
      ),
    );
    return { order, related: related.filter((table) => table !== null) };
  }

  async function readableCatalog(tx: DbTx, scope: Scope) {
    const active = await enabledModules(tx, scope);
    const availableForms = forms.flatMap((registration) => {
      const { view } = registration;
      return active.has(view.module) &&
        studioPermissions(scope, registration).view
        ? [
            {
              key: view.key,
              kind: "form" as const,
              module: view.module,
              label: view.label,
            },
          ]
        : [];
    });
    const availableTables = await Promise.all(
      tables.map(async (registration) => {
        const {
          definition: { id, viewKey, module, label },
        } = registration;
        if (
          !active.has(module) ||
          !studioPermissions(scope, { ...registration, view: { module } }).view
        )
          return [];
        return (await allowedDefinition(
          tx,
          scope,
          registration.definition,
          active,
        ))
          ? [{ key: viewKey, id, kind: "table" as const, module, label }]
          : [];
      }),
    );
    const availableDashboards =
      config.ORBIT_STUDIO_DASHBOARDS === "true"
        ? (await dashboardAccess(tx, scope, config, active)).dashboards.flatMap(
            (dashboard) =>
              dashboardStudioPermissions(scope, dashboard).view
                ? [
                    {
                      key: dashboard.id,
                      kind: "dashboard" as const,
                      module: dashboard.module,
                      label: dashboard.title,
                    },
                  ]
                : [],
          )
        : [];
    return [
      ...availableForms,
      ...availableTables.flat(),
      ...availableDashboards,
    ];
  }

  async function validateProfileView(
    tx: DbTx,
    scope: Scope,
    entry: StudioProfileView,
    context?: ProfileViewValidation,
  ) {
    let dashboard: Dashboard | undefined;
    if (entry.kind === "dashboard") {
      const wasSaved =
        context?.stored ||
        JSON.stringify(context?.previous) === JSON.stringify(entry);
      if (config.ORBIT_STUDIO_DASHBOARDS !== "true" && !wasSaved)
        throw new DomainError("STUDIO_PROFILE_VIEW_UNAVAILABLE", 400);
      if (wasSaved) {
        dashboard = getDashboard(entry.viewKey);
        if (!dashboard)
          throw new DomainError("STUDIO_PROFILE_VIEW_UNAVAILABLE", 400);
        if (entry.source === "configuration") {
          checkedDashboardLayout(dashboard.id, entry.configuration, "stored");
          return;
        }
      } else {
        const access = await dashboardAccess(tx, scope, config);
        dashboard = access.dashboards.find(({ id }) => id === entry.viewKey);
        if (!dashboard || !dashboardStudioPermissions(scope, dashboard).edit)
          throw new DomainError("STUDIO_PROFILE_VIEW_UNAVAILABLE", 400);
        if (entry.source === "configuration") {
          const available = access.widgetsFor(dashboard.id);
          const previous = context?.previous;
          const previousConfiguration =
            previous?.kind === "dashboard" &&
            (previous.source === "configuration"
              ? previous.configuration
              : previous.source === "revision"
                ? (await readStudioProfilePinnedLayout(tx, scope, previous))
                    ?.configuration
                : undefined);
          if (!previousConfiguration) {
            onlyAvailablePlacements(
              checkedDashboardLayout(dashboard.id, entry.configuration),
              available,
            );
            return;
          }
          const old = checkedDashboardLayout(
            dashboard.id,
            previousConfiguration,
            "stored",
          );
          const submitted = checkedDashboardLayout(
            dashboard.id,
            entry.configuration,
            "stored",
          );
          // Profile clients may submit a projected layout or keep the complete
          // document. Existing unavailable placements are carried forward
          // without accepting modifications to those instances.
          const protectedById = new Map(
            old.sections.flatMap(({ widgets }) =>
              widgets
                .filter(({ widgetId }) => !available.has(widgetId))
                .map((item) => [item.id, item]),
            ),
          );
          for (const { widgets } of submitted.sections)
            for (const item of widgets)
              if (
                !available.has(item.widgetId) &&
                JSON.stringify(protectedById.get(item.id)) !==
                  JSON.stringify(item)
              )
                throw new DomainError(
                  "STUDIO_DASHBOARD_WIDGET_UNAVAILABLE",
                  403,
                );
          const projected = checkedDashboardLayout(
            dashboard.id,
            projectDashboardLayout(submitted, available),
          );
          return {
            ...entry,
            configuration: preserveUnavailablePlacements(
              projected,
              old,
              available,
            ),
          };
        }
      }
    }
    const active = dashboard
      ? new Set<string>()
      : await enabledModules(tx, scope);
    const form =
      entry.kind === "form"
        ? forms.find(({ view }) => view.key === entry.viewKey)
        : undefined;
    const table =
      entry.kind === "table"
        ? tables.find(({ definition }) => definition.viewKey === entry.viewKey)
        : undefined;
    let validate:
      | ((
          input: unknown,
          mode: "publish" | "stored",
        ) =>
          | { ok: true }
          | { ok: false; issues: readonly { path: string; message: string }[] })
      | undefined;
    if (
      form &&
      active.has(form.view.module) &&
      studioPermissions(scope, form).edit
    )
      validate = formStudioLayout(form.view).validate;
    if (table) {
      const { module } = table.definition;
      if (
        active.has(module) &&
        studioPermissions(scope, { ...table, view: { module } }).edit
      ) {
        const definition = await allowedDefinition(
          tx,
          scope,
          table.definition,
          active,
        );
        if (definition) validate = tableLayout(definition).validate;
      }
    }
    if (dashboard) validate = dashboardLayoutContract(dashboard).validate;
    if (!validate)
      throw new DomainError("STUDIO_PROFILE_VIEW_UNAVAILABLE", 400);
    if (entry.source === "standard") return;
    if (entry.source === "revision") {
      const revision = await tx.studioLayoutRevision.findFirst({
        where: {
          workspaceId: scope.workspaceId,
          projectId: scope.projectId,
          layoutId: entry.layoutId,
          revision: entry.revision,
          status: { in: ["published", "archived"] },
          publishedAt: { not: null },
          layout: { viewKey: entry.viewKey },
        },
        select: { configuration: true },
      });
      if (!revision)
        throw new DomainError("STUDIO_PROFILE_REFERENCE_INVALID", 400);
      if (revision.configuration === null) return;
      const result = validate(revision.configuration, "stored");
      if (!result.ok) throw new StudioLayoutError(result.issues);
      return;
    }
    const result = validate(entry.configuration, "publish");
    if (!result.ok) throw new StudioLayoutError(result.issues);
  }

  return { readableCatalog, validateProfileView, orderReferenceDefinition };
}
