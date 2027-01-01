"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ErpPageStar } from "@/platform/erp/workspace";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Empty, Loading } from "@/components/ui/primitives";
import { useMutation } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import {
  ErpStudioLayoutTools,
  useErpStudioLayout,
} from "@/platform/studio/erp-layout";
import { StudioLayoutRuntime } from "@/platform/studio/layout-runtime";
import {
  warehouseDetailStudioView,
  warehouseLocationStudioView,
} from "../../../../../packages/studio/src/inventory-warehouses.ts";
import type { StudioView } from "../../../../../packages/studio/src/layout.ts";
import { EmbeddedErpStudioTable } from "@/platform/studio/embedded-erp-table";
import {
  warehouseLocationsTable,
  warehousesTable,
} from "../../../../../packages/studio/src/table-references.ts";
import type { StudioTableDefinition } from "../../../../../packages/studio/src/table.ts";
import { useInventoryAccess } from "./access";
import { inventoryPath } from "./api";
import {
  initializeWarehouse,
  saveWarehouseDefault,
  warehousesPath,
  type StockLocation,
  type WarehouseCatalog,
} from "./warehouse-api";
import {
  locationZoneName,
  WarehouseEditor,
  warehouseError,
  warehouseTypeName,
  type WarehouseEditorTarget,
} from "./warehouse-editor";
import { useInventoryQuery } from "./use-inventory-query";

export function WarehouseWorkspace() {
  const { project, locale } = useWorkspace();
  const overview = useSearchParams().get("view") === "overview";
  return (
    <WarehouseDirectory
      key={project.id}
      projectId={project.id}
      locale={locale}
      overview={overview}
    />
  );
}

function LocationTree({
  childrenByParent,
  parent = null,
  select,
}: {
  childrenByParent: Map<string | null, StockLocation[]>;
  parent?: string | null;
  select: (location: StockLocation) => ReactNode;
}) {
  const children = childrenByParent.get(parent);
  if (!children?.length) return null;
  return (
    <ul className="grid gap-[var(--ods-space-4)] ps-[var(--ods-space-16)]">
      {children.map((location) => (
        <li key={location.id}>
          {select(location)}
          <LocationTree
            parent={location.id}
            childrenByParent={childrenByParent}
            select={select}
          />
        </li>
      ))}
    </ul>
  );
}

function StudioWarehouseDetail({
  projectId,
  enabled,
  view,
  returnTo,
  locale,
  values,
}: {
  projectId: string;
  enabled: boolean;
  view: StudioView;
  returnTo: string;
  locale: Locale;
  values: Record<string, string>;
}) {
  const { layout, active } = useErpStudioLayout(
    projectId,
    enabled,
    view,
    locale,
    () => view.standardLayout,
  );
  return (
    <>
      {active && (
        <div>
          <ErpStudioLayoutTools
            projectId={projectId}
            viewKey={view.key}
            locale={locale}
            returnTo={returnTo}
            active={active}
          />
        </div>
      )}
      <StudioLayoutRuntime
        layout={layout ?? view.standardLayout}
        view={view}
        locale={locale}
        mode="view"
        canRead={() => true}
        canWrite={() => false}
        renderField={(_node, field) => (
          <dl>
            <dt>{field.label[locale]}</dt>
            <dd className="whitespace-pre-line break-words">
              {values[field.binding] ?? "—"}
            </dd>
          </dl>
        )}
      />
    </>
  );
}

function WarehouseDirectory({
  projectId,
  locale,
  overview,
}: {
  projectId: string;
  locale: Locale;
  overview: boolean;
}) {
  const L = (de: string, en: string) => (locale === "de" ? de : en);
  const title = overview
    ? L("Lagerübersicht", "Warehouse overview")
    : L("Lager und Lagerplätze", "Warehouses and locations");
  const base = inventoryPath(projectId);
  const returnTo = `/p/${encodeURIComponent(projectId)}/inventory/warehouses`;
  const stockHref = `/p/${encodeURIComponent(projectId)}/inventory`;
  const query = useInventoryQuery<WarehouseCatalog>(warehousesPath(base));
  const { write } = useInventoryAccess();
  const studio = useShell().features?.studioTables === true;
  const [selectedWarehouse, setWarehouse] = useState<string>();
  const [selectedLocation, setLocation] = useState<string>();
  const [editor, setEditor] = useState<WarehouseEditorTarget>();
  const mutation = useMutation();
  const data = query.data;

  function run(action: () => Promise<WarehouseCatalog>) {
    return mutation.run(async () => {
      try {
        const saved = await action();
        query.refresh(saved);
        return saved;
      } catch (error) {
        throw new Error(warehouseError(error, L));
      }
    });
  }

  if (!data)
    return (
      <>
        <PageHead title={title} description="">
          <ErpPageStar />
        </PageHead>
        {query.error ? (
          <Alert kind="error">
            {L(
              "Die Lagerstruktur konnte nicht geladen werden.",
              "Warehouses could not be loaded.",
            )}
            <Button type="button" onClick={() => query.refresh()}>
              {L("Erneut laden", "Retry")}
            </Button>
          </Alert>
        ) : (
          <Loading label={L("Lager werden geladen …", "Loading warehouses…")} />
        )}
      </>
    );

  if (overview) {
    return (
      <div className="work-stack min-w-0">
        <PageHead title={title} description="">
          <ErpPageStar />
        </PageHead>
        {query.error && (
          <Alert kind="error">
            {L("Die Lagerdaten konnten nicht aktualisiert werden.", "Warehouse data could not be refreshed.")}
            <Button type="button" onClick={() => query.refresh()}>
              {L("Erneut laden", "Retry")}
            </Button>
          </Alert>
        )}
        <Link className="text-link" href={returnTo}>
          {L("Lager und Lagerplätze öffnen", "Open warehouses and locations")}
        </Link>
        {data.warehouses.length ? (
          <ul className="grid gap-[var(--ods-space-12)] sm:grid-cols-2">
            {data.warehouses.map((entry) => {
              const locations = data.locations.filter(({ warehouseId, active }) => warehouseId === entry.id && active);
              const occupied = locations.filter(({ physicallyOccupied }) => physicallyOccupied).length;
              return (
                <li className="panel work-stack min-w-0" key={entry.id}>
                  <h2 className="font-semibold [overflow-wrap:anywhere]">{entry.code} · {entry.name}</h2>
                  <p>{warehouseTypeName(entry.type, L)} · {entry.active ? L("Aktiv", "Active") : L("Inaktiv", "Inactive")}</p>
                  <dl className="record-detail">
                    <div><dt>{L("Aktive Lagerplätze", "Active locations")}</dt><dd>{locations.length}</dd></div>
                    <div><dt>{L("Belegte aktive Lagerplätze", "Occupied active locations")}</dt><dd>{occupied}</dd></div>
                  </dl>
                  <Link className="text-link" href={`${stockHref}?view=stock&warehouseId=${encodeURIComponent(entry.id)}`}>
                    {L("Bestände anzeigen", "View stock")}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <Empty title={L("Keine Lager vorhanden.", "No warehouses yet.")} />}
      </div>
    );
  }

  const warehouse =
    data.warehouses.find(({ id }) => id === selectedWarehouse) ??
    data.warehouses.find(({ id }) => id === data.defaultWarehouseId) ??
    data.warehouses[0];
  const locations = data.locations.filter(
    ({ warehouseId }) => warehouseId === warehouse?.id,
  );
  const location = locations.find(({ id }) => id === selectedLocation);
  const writable = write && data.canWrite && !mutation.pending && !query.error;
  const childrenByParent = new Map<string | null, StockLocation[]>();
  for (const entry of locations) {
    const siblings = childrenByParent.get(entry.parentId);
    if (siblings) siblings.push(entry);
    else childrenByParent.set(entry.parentId, [entry]);
  }

  function table<Row extends { id: string }>({
    definition,
    rows,
    select,
    render,
  }: {
    definition: StudioTableDefinition;
    rows: Row[];
    select: (row: Row) => ReactNode;
    render: (row: Row, columnId: string) => unknown;
  }) {
    const label = definition.label[locale];
    const fallback = rows.length ? (
      <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
        <table className="table-plain-head" aria-label={label}>
          <thead>
            <tr>
              {definition.columns.map((column) => (
                <th key={column.id} scope="col">
                  {column.label[locale]}
                </th>
              ))}
              <th scope="col">{L("Auswahl", "Selection")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.id}>
                {definition.columns.map((column) => {
                  const value = render(entry, column.id);
                  return (
                    <td key={column.id}>
                      {typeof value === "boolean"
                        ? value
                          ? L("Ja", "Yes")
                          : L("Nein", "No")
                        : String(value ?? "—")}
                    </td>
                  );
                })}
                <td>{select(entry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <Empty title={L("Noch keine Einträge.", "There are no records yet.")} />
    );
    return studio ? (
      <EmbeddedErpStudioTable
        projectId={projectId}
        table={definition}
        locale={locale}
        returnTo={returnTo}
        rows={rows}
        rowId={(row) => row.id}
        value={render}
        actions={select}
        fallback={fallback}
      />
    ) : (
      fallback
    );
  }

  const selectLocation = (entry: StockLocation) => (
    <button
      className="link"
      type="button"
      aria-pressed={entry.id === location?.id}
      onClick={() => setLocation(entry.id)}
    >
      {entry.code} · {entry.name}
    </button>
  );

  return (
    <>
      <PageHead title={title} description="">
        <ErpPageStar />
      </PageHead>
      <div className="grid min-w-0 gap-[var(--ods-space-20)]">
        {(query.error || mutation.error) && (
          <Alert kind="error">
            {mutation.error ??
              L(
                "Aktuelle Lagerdaten konnten nicht geladen werden.",
                "Current warehouse data could not be loaded.",
              )}
            {query.error && (
              <Button type="button" onClick={() => query.refresh()}>
                {L("Erneut laden", "Retry")}
              </Button>
            )}
          </Alert>
        )}
        {data.aliasWarnings?.length > 0 && (
          <Alert kind="warning">
            <p>
              {L(
                "Historische Lagerorte mit leeren oder ähnlichen Schlüsseln blieben getrennt.",
                "Historical locations with blank or similar keys were kept separate.",
              )}
            </p>
            <ul className="list-disc ps-[var(--ods-space-20)]">
              {data.aliasWarnings.map(({ kind, locationIds }) => (
                <li key={locationIds.join(",")}>
                  {kind === "blank"
                    ? L("Leerer Schlüssel", "Blank key")
                    : L("Ähnliche Schlüssel", "Similar keys")}
                  {" · "}
                  {locationIds
                    .map(
                      (id) =>
                        data.locations.find((entry) => entry.id === id)?.code ??
                        id,
                    )
                    .join(", ")}
                </li>
              ))}
            </ul>
          </Alert>
        )}
        <div className="flex flex-wrap gap-[var(--ods-space-8)]">
          {writable && (
            <Button
              type="button"
              onClick={() => setEditor({ kind: "warehouse", record: null })}
            >
              {L("Lager anlegen", "Create warehouse")}
            </Button>
          )}
          {writable && !data.defaultWarehouseId && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void run(() => initializeWarehouse(base))}
            >
              {L("Standardlager einrichten", "Set up standard warehouse")}
            </Button>
          )}
        </div>
        {table({
          definition: warehousesTable,
          rows: data.warehouses,
          select: (entry) => (
            <button
              className="link"
              type="button"
              aria-pressed={entry.id === warehouse?.id}
              onClick={() => {
                setWarehouse(entry.id);
                setLocation(undefined);
              }}
            >
              {entry.code} · {entry.name}
            </button>
          ),
          render: (entry, field) =>
            field === "type"
              ? warehouseTypeName(entry.type, L)
              : entry[field as keyof typeof entry],
        })}
        {warehouse && (
          <section
            className="grid min-w-0 gap-[var(--ods-space-16)]"
            aria-labelledby="selected-warehouse"
          >
            <h2 id="selected-warehouse">
              {warehouse.code} · {warehouse.name}
            </h2>
            <StudioWarehouseDetail
              projectId={projectId}
              enabled={studio}
              view={warehouseDetailStudioView}
              returnTo={returnTo}
              locale={locale}
              values={{
                type: warehouseTypeName(warehouse.type, L),
                siteLabel: warehouse.siteLabel ?? "—",
                address: warehouse.address ?? "—",
                defaultLocation:
                  locations.find(({ id }) => id === warehouse.defaultLocationId)
                    ?.name ?? "—",
              }}
            />
            <div className="flex flex-wrap gap-[var(--ods-space-8)]">
              <Link
                className="link"
                href={`${stockHref}?view=stock&warehouseId=${encodeURIComponent(warehouse.id)}`}
              >
                {L("Lagerbestand anzeigen", "Show warehouse stock")}
              </Link>
              {writable && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setEditor({ kind: "warehouse", record: warehouse })
                  }
                >
                  {L("Lager bearbeiten", "Edit warehouse")}
                </Button>
              )}
              {writable && warehouse.active && (
                <Button
                  type="button"
                  onClick={() =>
                    setEditor({
                      kind: "location",
                      warehouseId: warehouse.id,
                      record: null,
                    })
                  }
                >
                  {L("Lagerplatz anlegen", "Create location")}
                </Button>
              )}
            </div>
            {locations.length > 0 && (
              <nav aria-label={L("Lagerplatzhierarchie", "Location hierarchy")}>
                <LocationTree
                  childrenByParent={childrenByParent}
                  select={selectLocation}
                />
              </nav>
            )}
            {table({
              definition: warehouseLocationsTable,
              rows: locations,
              select: selectLocation,
              render: (entry, field) =>
                field === "zone" && entry.zone
                  ? locationZoneName(entry.zone, L)
                  : entry[field as keyof typeof entry],
            })}
            {location && (
              <section
                className="grid min-w-0 gap-[var(--ods-space-12)]"
                aria-labelledby="selected-location"
              >
                <h3 id="selected-location">
                  {location.code} · {location.name}
                </h3>
                <StudioWarehouseDetail
                  projectId={projectId}
                  enabled={studio}
                  view={warehouseLocationStudioView}
                  returnTo={returnTo}
                  locale={locale}
                  values={{
                    volumeLitres:
                      location.volumeLitres?.toLocaleString(locale) ??
                      L("Unbekannt", "Unknown"),
                    maxWeightKg:
                      location.maxWeightKg?.toLocaleString(locale) ??
                      L("Unbekannt", "Unknown"),
                    saleEnabled: location.saleEnabled
                      ? L("Ja", "Yes")
                      : L("Nein", "No"),
                    reservationEnabled: location.reservationEnabled
                      ? L("Ja", "Yes")
                      : L("Nein", "No"),
                  }}
                />
                <div className="flex flex-wrap gap-[var(--ods-space-8)]">
                  <Link
                    className="link"
                    href={`${stockHref}?view=stock&warehouseId=${encodeURIComponent(warehouse.id)}&locationId=${encodeURIComponent(location.id)}`}
                  >
                    {L("Platzbestand anzeigen", "Show location stock")}
                  </Link>
                  {writable && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setEditor({
                          kind: "location",
                          warehouseId: warehouse.id,
                          record: location,
                        })
                      }
                    >
                      {L("Lagerplatz bearbeiten", "Edit location")}
                    </Button>
                  )}
                  {writable &&
                    warehouse.active &&
                    location.active &&
                    location.id !== warehouse.defaultLocationId && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          void run(() =>
                            saveWarehouseDefault(base, warehouse, location.id),
                          )
                        }
                      >
                        {L(
                          "Als Standardlagerplatz setzen",
                          "Set as default location",
                        )}
                      </Button>
                    )}
                  {writable && location.id === warehouse.defaultLocationId && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        void run(() =>
                          saveWarehouseDefault(base, warehouse, null),
                        )
                      }
                    >
                      {L(
                        "Standardzuordnung entfernen",
                        "Clear default location",
                      )}
                    </Button>
                  )}
                </div>
              </section>
            )}
          </section>
        )}
      </div>
      {editor && (
        <WarehouseEditor
          base={base}
          target={editor}
          locations={locations}
          L={L}
          onClose={() => {
            setEditor(undefined);
            query.refresh();
          }}
          onSaved={(saved, id) => {
            query.refresh(saved);
            if (editor.kind === "warehouse") {
              setWarehouse(id);
              setLocation(undefined);
            } else setLocation(id);
            setEditor(undefined);
          }}
        />
      )}
    </>
  );
}
