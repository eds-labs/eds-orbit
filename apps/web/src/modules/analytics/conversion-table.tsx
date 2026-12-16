"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useShell } from "@/platform/shell/shell-context";
import {
  StudioTableTools,
  studioColumnStyle,
  studioTableClassName,
  useStudioTable,
} from "@/platform/studio/table-runtime";
import {
  analyticsConversionsTable,
  analyticsFunnelsTable,
} from "../../../../../packages/studio/src/table-references";
import type { StudioTableDefinition } from "../../../../../packages/studio/src/table";
import styles from "./reports.module.css";
type ProfileTableProps<T> = {
  projectId: string;
  locale: "de" | "en";
  rows: T[];
  rowKey: (row: T) => string;
  cell: (row: T, column: string) => ReactNode;
};
export function ConversionTable<T>({
  kind,
  ...props
}: ProfileTableProps<T> & { kind: "conversions" | "funnels" }) {
  return (
    <AnalyticsProfileTable
      {...props}
      definition={
        kind === "conversions"
          ? analyticsConversionsTable
          : analyticsFunnelsTable
      }
    />
  );
}
export function AnalyticsProfileTable<T>({
  definition: standard,
  projectId,
  locale,
  rows,
  rowKey,
  cell,
}: ProfileTableProps<T> & { definition: StudioTableDefinition }) {
  const enabled = useShell().features?.studioTables === true;
  const path = usePathname();
  const model = useStudioTable(projectId, standard.id, enabled);
  const definition = enabled && model.definition ? model.definition : standard;
  const layout =
    enabled && model.layout ? model.layout : definition.standardLayout;
  const columns = (
    enabled && model.layout
      ? model.columns
      : layout.columns.filter((column) => column.visible)
  ).filter((config) =>
    definition.columns.some((column) => column.id === config.id),
  );
  const width = columns.reduce((sum, column) => sum + column.width, 0);
  return (
    <>
      {enabled && model.definition && (
        <StudioTableTools model={model} locale={locale} returnTo={path} />
      )}
      <div
        className={`table-wrap ${styles.scroll}`}
        tabIndex={0}
        role="region"
        aria-label={definition.label[locale]}
      >
        <table
          className={studioTableClassName(layout)}
          data-studio-table={enabled ? definition.id : undefined}
          style={{ width, minWidth: width, tableLayout: "fixed" }}
        >
          <colgroup>
            {columns.map((config) => (
              <col key={config.id} style={{ width: config.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((config) => (
                <th
                  key={config.id}
                  scope="col"
                  style={studioColumnStyle(columns, config.id)}
                  data-studio-pin={config.pin}
                >
                  {config.label ??
                    definition.columns.find(
                      (column) => column.id === config.id,
                    )!.label[locale]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)}>
                {columns.map((config) => (
                  <td
                    key={config.id}
                    style={studioColumnStyle(columns, config.id)}
                    data-studio-pin={config.pin}
                  >
                    {cell(row, config.id)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
