import { readFileSync, writeFileSync } from "node:fs";
import {
  partnerDetailStudioView,
  partnerQuickEditStudioView,
  partnerStudioPanelId,
  type PartnerStudioPanel,
} from "../packages/studio/src/crm-partner.ts";
import { partnerContactStudioView } from "../packages/studio/src/crm.ts";
import { quickPartnerStudioView } from "../packages/studio/src/crm-quick.ts";
import {
  customerDetailStudioView,
  customerListTable,
  customerQuickStudioView,
} from "../packages/studio/src/sales-customer.ts";
import {
  supplierDetailStudioView,
  supplierQuickStudioView,
  supplierStudioTables,
} from "../packages/studio/src/purchasing-supplier.ts";
import { partnerChildStudioTables, partnerListTable } from "../packages/studio/src/table-references.ts";
import type { StudioTableDefinition } from "../packages/studio/src/table.ts";

const directory = new URL("../docs/erp/requirements/", import.meta.url);
const file = (name: string) =>
  new URL("orbit-studio-07-" + name + ".json", directory);
const read = <T>(name: string): T =>
  JSON.parse(readFileSync(file(name), "utf8"));

type Surface = "crm" | "sales" | "purchasing";
type Status =
  "registered" | "composed" | "protected-native" | "internal" | "missing";
type Element = {
  id: string;
  type: string;
  owningModule: string;
  entity: string;
  dataSource: string | null;
  source?: string | string[];
  api: string[];
  permissions: string[];
  license: string[];
  nativeViews?: string[];
  saveBoundary: string | null;
  status: Status;
  registryIds: string[];
  supportedViews?: string[];
  exception?: string | null;
};

const views = [
  partnerDetailStudioView,
  partnerQuickEditStudioView,
  partnerContactStudioView,
  quickPartnerStudioView,
  customerDetailStudioView,
  customerQuickStudioView,
  supplierDetailStudioView,
  supplierQuickStudioView,
] as const;
const crmExtendedViews = [
  partnerQuickEditStudioView.key,
  partnerDetailStudioView.key,
];
const tables: readonly StudioTableDefinition[] = [
  partnerListTable,
  ...partnerChildStudioTables,
  customerListTable,
  ...supplierStudioTables,
];
const registry = new Map<string, Set<string>>();
function register(id: string, viewKeys: readonly string[]) {
  const available = registry.get(id) ?? new Set<string>();
  for (const key of viewKeys) available.add(key);
  registry.set(id, available);
}
for (const view of views) {
  for (const { id } of view.fields) register(id, [view.key]);
  if ("complexComponents" in view) {
    for (const { id, views } of view.complexComponents) register(id, views);
  }
}
for (const table of tables) {
  const supported =
    table.module === "crm" && table.id !== "crm.partner.list"
      ? crmExtendedViews
      : table.module === "purchasing" && table.id !== "purchasing.supplier.list"
        ? [
            supplierDetailStudioView.key,
            ...(table.id === "purchasing.supplier.sources.list" ? [supplierQuickStudioView.key] : []),
          ]
        : [table.viewKey];
  register(table.id, supported);
  for (const collection of [table.columns, table.filters, table.actions])
    for (const { id } of collection) register(table.id + "." + id, supported);
}

type CRMRow = {
  id: string;
  type: string;
  module: string;
  entity: string;
  source: string;
  api: string[];
  permissions: string[];
  license: string;
  storage: string;
  notes: string;
};
const crmSources = {
  "crm.partner.profiles": "profiles",
  "crm.partner.tax": "tax",
  "crm.partner.changes": "changes",
  "crm.partner.notes.conversation": "conversation",
  "crm.partner.notes.customer_internal": "customer_internal",
  "crm.partner.notes.supplier_internal": "supplier_internal",
  "crm.partner.history.sales": "sales",
  "crm.partner.history.commerce": "commerce",
  "crm.partner.history.finance": "finance",
  "crm.partner.history.logistics": "logistics",
  "crm.partner.history.contract": "contracts",
  "crm.partner.history.purchasing": "purchasing",
  "crm.partner.history.support": "support",
  "crm.partner.history.work": "tasks",
  "crm.partner.history.calendar": "calendar",
  "crm.partner.history.turnover": "finance",
  "crm.partner.accounting-numbers": "accounting",
} as const satisfies Record<string, PartnerStudioPanel>;

function crmDisposition(
  row: CRMRow,
): Pick<Element, "status" | "registryIds" | "exception"> {
  const { id, type, notes } = row;
  const panel = crmSources[id as keyof typeof crmSources];
  const rule = (
    status: Status,
    registryIds: string[],
    exception: string | null = notes || null,
  ) => ({
    status,
    registryIds,
    exception,
  });
  if (type === "missing") return rule("missing", []);
  if (panel)
    return rule(id.endsWith("turnover") ? "composed" : "registered", [
      partnerStudioPanelId(panel),
    ]);
  if (id === "crm.partners") return rule("registered", ["crm.partner.list"]);
  if (type === "column" || type === "filter")
    return rule("registered", [
      id.replace("crm.partners.", "crm.partner.list."),
    ]);
  if (/^crm\.partner\.(address|contact)\.list$/.test(id)) {
    const key = id.includes(".address.") ? "addresses" : "contacts";
    return rule("registered", ["crm.partner." + key]);
  }
  if (type === "action" || type === "editor" || id.endsWith(".confirmDistinct"))
    return rule(
      "protected-native",
      [],
      notes ||
        "Native action preserves its validation, explicit save and owning authorization.",
    );
  if (/\.(id|version)$/.test(id))
    return rule(
      "internal",
      [],
      "Opaque identity or expected version remains internal to the domain adapter.",
    );
  const key = id.split(".").at(-1)!;
  if (id.startsWith("crm.partner.contact."))
    return rule(
      "registered",
      ["erp.partnerContact." + key],
      "Stable AP02 contact field within the protected CRM contact editor.",
    );
  if (id.startsWith("crm.partner.address."))
    return rule(
      "composed",
      [partnerStudioPanelId("addresses")],
      "The native address editor submits the validated address as a unit with the expected CRM version.",
    );
  if (id.startsWith("crm.partner.tax."))
    return rule(
      "composed",
      [partnerStudioPanelId("tax")],
      "Confidential fields use the separately versioned owner-only tax editor.",
    );
  return rule("registered", [id.replace("crm.partner.", "erp.partner.")]);
}

const crm: Element[] = read<{ items: CRMRow[] }>("crm-inventory").items.map(
  (row) => ({
    id: row.id,
    type: row.type,
    owningModule: row.module,
    entity: row.entity,
    dataSource: row.source,
    api: row.api,
    permissions: row.permissions,
    license: ["module:" + row.license],
    saveBoundary: row.storage,
    ...crmDisposition(row),
  }),
);

type SalesRow = Omit<
  Element,
  "type" | "owningModule" | "registryIds" | "status"
> & { kind: string; module: string };
type SalesMapping = {
  inventoryId: string;
  status: string;
  registeredIds: string[];
  reason: string | null;
};
const salesMapping = new Map(
  read<{ rows: SalesMapping[] }>("sales-crosswalk").rows.map((entry) => [
    entry.inventoryId,
    entry,
  ]),
);
const sales: Element[] = read<{ rows: SalesRow[] }>("sales-inventory").rows.map(
  (row) => {
    const mapping = salesMapping.get(row.id);
    if (!mapping)
      throw new Error("Missing Sales baseline disposition for " + row.id);
    const { kind, module, ...record } = row;
    const status: Status = mapping.status.startsWith("registered-")
      ? "registered"
      : mapping.status.startsWith("composed-") ||
          mapping.status === "integrated-platform-preference"
        ? "composed"
        : mapping.status === "missing-domain-capability"
          ? "missing"
          : mapping.status === "native-internal"
            ? "internal"
            : "protected-native";
    return {
      ...record,
      type: kind,
      owningModule: module,
      status,
      registryIds: mapping.registeredIds,
      exception: mapping.reason ?? row.exception ?? null,
    };
  },
);

type SupplierRow = Omit<Element, "owningModule" | "registryIds" | "status"> & {
  module: string;
  views: string[];
  status: string;
};
type SupplierMapping = {
  baselineId: string;
  status: string;
  registryId?: string;
  registryType?: string;
};
const supplierMapping = new Map(
  read<{ entries: SupplierMapping[] }>("purchasing-crosswalk").entries.map(
    (entry) => [entry.baselineId, entry],
  ),
);
const purchasing: Element[] = read<{ items: SupplierRow[] }>(
  "purchasing-inventory",
).items.map((row) => {
  const mapping = supplierMapping.get(row.id);
  if (!mapping)
    throw new Error("Missing Purchasing baseline disposition for " + row.id);
  const { module, views, ...record } = row;
  const registryId =
    mapping.registryType === "filter"
      ? "purchasing.supplier.list." + mapping.registryId
      : mapping.registryId;
  return {
    ...record,
    nativeViews: views,
    owningModule: module,
    status:
      mapping.status === "protected"
        ? "protected-native"
        : (mapping.status as Status),
    registryIds: registryId ? [registryId] : [],
    exception:
      row.exception ??
      (mapping.status === "protected"
        ? "Uses the protected native workflow and its own save or approval boundary."
        : null),
  };
});

function summarize(surface: Surface, records: Element[]) {
  const uniqueFields = new Set(
    views
      .filter(({ module }) => module === surface)
      .flatMap(({ fields }) => fields.map(({ id }) => id)),
  );
  const uniqueComponents = new Set(
    views
      .filter(({ module }) => module === surface)
      .flatMap((view) =>
        "complexComponents" in view
          ? view.complexComponents.map(({ id }) => id)
          : [],
      ),
  );
  const surfaceTables = tables.filter(({ module }) => module === surface);
  const status = (status: Status) =>
    records.filter((row) => row.status === status).length;
  return {
    registryFields: uniqueFields.size,
    registryComponents: uniqueComponents.size,
    registryTables: surfaceTables.length,
    registryColumns: surfaceTables.reduce(
      (sum, table) => sum + table.columns.length,
      0,
    ),
    registryFilters: surfaceTables.reduce(
      (sum, table) => sum + table.filters.length,
      0,
    ),
    registrySorts: surfaceTables.reduce(
      (sum, table) => sum + table.sorts.length,
      0,
    ),
    baseline: records.length,
    present: records.length - status("missing"),
    placeableOrComposed: status("registered") + status("composed"),
    protectedNative: status("protected-native"),
    internal: status("internal"),
    missing: status("missing"),
  };
}

const domains = { crm, sales, purchasing };
for (const [surface, records] of Object.entries(domains)) {
  if (new Set(records.map(({ id }) => id)).size !== records.length)
    throw new Error("Duplicate baseline row in " + surface);
  for (const row of records) {
    for (const id of row.registryIds)
      if (!registry.has(id))
        throw new Error(
          "Registry ID " +
            id +
            " from " +
            surface +
            "/" +
            row.id +
            " is unavailable",
        );
    row.supportedViews = [
      ...new Set(row.registryIds.flatMap((id) => [...registry.get(id)!])),
    ];
  }
}

const output =
  JSON.stringify(
    {
      schemaVersion: 1,
      baseline: "ee0a6ba3",
      computation: {
        registry:
          "Distinct IDs across quick and full layouts. CRM totals include the existing 13-field contact and three-component read-only quick pilots. Table totals include every referenced AP07 table.",
        baseline:
          "One row per inventoried element with listed API, authority and ownership. Counts are coverage of these rows, not coverage of ERP requirements.",
        present: "Baseline minus missing domain functions.",
        placeableOrComposed:
          "Rows mapped to an independent registry ID or retained within a registered native component. Multiple rows may share a registry ID.",
        excluded:
          "Protected native interactions and internal metadata remain available at their owning boundaries.",
      },
      summary: Object.fromEntries(
        Object.entries(domains).map(([key, records]) => [
          key,
          summarize(key as Surface, records),
        ]),
      ),
      views: views.map((view) => ({
        key: view.key,
        module: view.module,
        entity: view.entity,
        fields: view.fields.map(
          ({ id, binding, readPermission, writePermission, requiredIn }) => ({
            id,
            binding,
            readPermission,
            writePermission,
            requiredIn,
          }),
        ),
        components:
          "complexComponents" in view
            ? view.complexComponents.map(
                ({ id, permission, license, state, dataNeeds }) => ({
                  id,
                  permission,
                  license: license ?? null,
                  state,
                  dataNeeds,
                }),
              )
            : [],
      })),
      tables: tables.map((table) => ({
        id: table.id,
        viewKey: table.viewKey,
        module: table.module,
        entity: table.entity,
        presentation: [...registry.get(table.id)!],
        adapter: table.adapterId,
        pagination: table.pagination,
        readPermission: table.permission,
        writePermission: table.writePermission,
        license: table.license ?? "module:" + table.module,
        legacyPreferenceId: table.legacyPreferenceId ?? null,
        columns: table.columns.map(
          ({ id, renderer, permission, protected: required }) => ({
            id,
            renderer,
            permission: permission ?? table.permission,
            protected: Boolean(required),
          }),
        ),
        filters: table.filters.map(
          ({ id, queryKey, permission, protected: required }) => ({
            id,
            queryKey,
            permission: permission ?? table.permission,
            protected: Boolean(required),
          }),
        ),
        sorts: table.sorts.map(({ id, queryKey }) => ({ id, queryKey })),
        protectedActions: table.actions.map(({ id, permission }) => ({
          id,
          permission: permission ?? table.permission,
        })),
      })),
      baselineCoverage: domains,
    },
    null,
    2,
  ) + "\n";

const destination = file("coverage");
if (process.argv.includes("--check")) {
  if (readFileSync(destination, "utf8") !== output)
    throw new Error(
      "AP07 coverage is out of sync. Run node --import tsx scripts/studio-partner-coverage.ts",
    );
  console.log("AP07 coverage matches the registries and baseline inventories.");
} else {
  writeFileSync(destination, output);
}
