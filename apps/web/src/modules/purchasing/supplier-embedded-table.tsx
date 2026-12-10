"use client";

import type { ReactNode } from "react";
import { useWorkspace } from "@/components/workspace-context";
import { Loading } from "@/components/ui/primitives";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import type { StudioTableDefinition } from "../../../../../packages/studio/src/table";
import styles from "./supplier-workspace.module.css";

export function SupplierEmbeddedTable<Row>({
  enabled,
  definition,
  supplierId,
  section,
  rows,
  rowId,
  selectedId,
  cell,
  fallback,
}: {
  enabled: boolean;
  definition: StudioTableDefinition;
  supplierId: string;
  section: string;
  rows: readonly Row[];
  rowId: (row: Row) => string;
  selectedId?: string | null;
  cell: (row: Row, columnId: string) => ReactNode;
  fallback: ReactNode;
}) {
  const { project, locale } = useWorkspace();
  const model = useStudioTable(project.id, definition.id, enabled);
  if (!enabled) return fallback;
  if (!model.ready) return <Loading />;
  if (!model.layout || !model.definition) return fallback;

  const table = model.definition;
  const title = table.label[locale];
  const returnTo = `/p/${encodeURIComponent(project.id)}/purchasing?${new URLSearchParams(
    {
      supplier: supplierId,
      studioSection: section,
    },
  )}`;
  const columns = model.columns.flatMap((config) => {
    const column = table.columns.find(({ id }) => id === config.id);
    return column
      ? [{ config, column, style: studioColumnStyle(model.columns, column.id) }]
      : [];
  });
  const width = columns.reduce((total, { config }) => total + config.width, 0);
  return (
    <div className={styles.stack}>
      <StudioTableTools model={model} locale={locale} returnTo={returnTo} />
      <div className="table-wrap" role="region" aria-label={title} tabIndex={0}>
        <table
          className={`table-plain-head ${studioTableClassName(model.layout) ?? ""}`}
          data-studio-table={table.id}
          aria-label={title}
          style={{ width, minWidth: width, tableLayout: "fixed" }}
        >
          <colgroup>
            {columns.map(({ config }) => (
              <col key={config.id} style={{ width: config.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map(({ config, column, style }) => (
                <th
                  scope="col"
                  key={config.id}
                  style={style}
                  data-studio-pin={config.pin}
                >
                  {config.label ?? column.label[locale]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = rowId(row);
              return (
                <tr key={id} data-selected={selectedId === id || undefined}>
                  {columns.map(({ config, style }) => (
                    <td
                      key={config.id}
                      style={style}
                      data-studio-pin={config.pin}
                      data-studio-format={config.format}
                    >
                      {cell(row, config.id) ?? "—"}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
