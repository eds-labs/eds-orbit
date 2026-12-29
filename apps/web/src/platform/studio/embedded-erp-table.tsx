"use client";

import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import type { StudioTableDefinition } from "../../../../../packages/studio/src/table.ts";
import {
  StudioTableCell,
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "./table-runtime";

export function EmbeddedErpStudioTable<Row>({
  projectId,
  table,
  locale,
  returnTo,
  rows,
  rowId,
  value,
  actions,
  fallback,
  sorting,
}: {
  projectId: string;
  table: StudioTableDefinition;
  locale: Locale;
  returnTo: string;
  rows: readonly Row[];
  rowId: (row: Row) => string;
  value: (row: Row, columnId: string) => unknown;
  actions?: (row: Row) => ReactNode;
  fallback: ReactNode;
  sorting?: { id: string; direction: "asc" | "desc" };
}) {
  const model = useStudioTable(projectId, table.id, true);
  if (!model.definition || !model.layout) return fallback;
  const definition = model.definition;
  const columns = model.columns.flatMap((config) => {
    const column = definition.columns.find(({ id }) => id === config.id);
    return column ? [{ config, column }] : [];
  });
  const title = table.label[locale];

  return (
    <>
      <StudioTableTools model={model} locale={locale} returnTo={returnTo} />
      {rows.length ? (
        <div
          className="min-w-0 overflow-auto"
          role="region"
          aria-label={title}
          tabIndex={0}
        >
          <table
            aria-label={title}
            className={studioTableClassName(model.layout)}
            data-studio-table={table.id}
          >
            <thead>
              <tr>
                {columns.map(({ config, column }) => (
                  <th
                    scope="col"
                    aria-sort={sorting?.id === column.id ? sorting.direction === "asc" ? "ascending" : "descending" : undefined}
                    key={column.id}
                    style={studioColumnStyle(model.columns, column.id)}
                  >
                    {config.label ?? column.label[locale]}
                  </th>
                ))}
                {actions && (
                  <th scope="col">
                    {locale === "de" ? "Aktionen" : "Actions"}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={rowId(row)}>
                  {columns.map(({ config, column }) => (
                    <td
                      key={column.id}
                      style={studioColumnStyle(model.columns, column.id)}
                    >
                      <StudioTableCell
                        column={column}
                        config={config}
                        value={value(row, column.id)}
                        locale={locale}
                      />
                    </td>
                  ))}
                  {actions && <td>{actions(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        fallback
      )}
    </>
  );
}
