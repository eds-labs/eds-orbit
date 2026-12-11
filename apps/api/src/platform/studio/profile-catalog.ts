import type { DbTx } from "../../../../../packages/db/src/index.ts";
import type { Scope } from "../../../../../packages/schemas/src/index.ts";
import { salesOrderReferenceFormKeys } from "../../../../../packages/studio/src/profile-references.ts";
import { salesOrderListTable } from "../../../../../packages/studio/src/sales-order-list.ts";
import type { StudioProfileView } from "../../../../../packages/studio/src/profile.ts";
import { enabledModules } from "../modules/enforcement.ts";
import { DomainError } from "../shared.ts";
import { studioPermissions, type StudioViewRegistration } from "./access.ts";
import { formStudioLayout, StudioLayoutError } from "./layouts.ts";
import {
  allowedDefinition,
  tableLayout,
  type StudioTableRegistration,
} from "./table-routes.ts";

export function studioProfileCatalog(
  forms: readonly StudioViewRegistration[],
  tables: readonly StudioTableRegistration[],
) {
  const orders = tables.find(
    ({ definition }) => definition.viewKey === salesOrderListTable.viewKey,
  );
  const orderForms = forms.filter(({ view }) =>
    salesOrderReferenceFormKeys.has(view.key),
  );

  async function orderReferenceDefinition(tx: DbTx, scope: Scope) {
    if (!orders || orderForms.length !== salesOrderReferenceFormKeys.size)
      return null;
    const active = await enabledModules(tx, scope);
    const { module } = orders.definition;
    if (
      !active.has(module) ||
      !studioPermissions(scope, { ...orders, view: { module } }).edit ||
      !orderForms.every((form) => studioPermissions(scope, form).edit)
    )
      return null;
    return allowedDefinition(tx, scope, orders.definition, active);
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
    return [...availableForms, ...availableTables.flat()];
  }

  async function validateProfileView(
    tx: DbTx,
    scope: Scope,
    entry: StudioProfileView,
  ) {
    const active = await enabledModules(tx, scope);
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
