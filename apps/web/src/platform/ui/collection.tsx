"use client";
// Shared view helpers of the web platform (WP1.7). Module views import these
// instead of each other, so no module UI depends on another module's files.
import { createContext, useContext, type ComponentProps, type Key, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import {
  collectionPath,
  useResource,
  value,
  when,
  type Entity,
} from "@/lib/api";
import { Button, Empty, ErrorState, Status } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { fieldLabel } from "@/lib/field-text";
import styles from "./layout-patterns.module.css";
export function useCollection(name: string) {
  const { project, revision } = useWorkspace();
  return useResource<{ items: Entity[] }>(
    collectionPath(project.id, `${name}?revision=${revision}`),
  );
}
/**
 * The default heading level of PageHead. A page that embeds whole views below
 * its own h1 (the settings center) provides "h2", so each page keeps one h1.
 */
export const PageHeadLevel = createContext<"h1" | "h2">("h1");

export function PageHead({
  title,
  description,
  children,
  actions,
  eyebrow,
  as,
  headingProps,
}: {
  title: string;
  description?: ReactNode;
  /** A small line above the title, such as "Module" on a module's overview. */
  eyebrow?: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** "h2" when the page is a section of another page, such as the home. */
  as?: "h1" | "h2";
  headingProps?: Omit<ComponentProps<"h1">, "children">;
}) {
  const level = useContext(PageHeadLevel);
  const Heading = as ?? level;
  return (
    <div className="page-head">
      <div>
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <Heading {...headingProps}>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {(actions || children) && (
        <div className="page-actions">{actions ?? children}</div>
      )}
    </div>
  );
}
export function ResourceError({
  error,
  retry,
}: {
  error: Error | null;
  retry: () => void;
}) {
  return error ? (
    <ErrorState title={error.message} retry={retry} retryLabel="Try again" />
  ) : null;
}
export function DataList<Item>({
  items,
  render,
  getKey,
  empty = "No entries yet.",
}: {
  items: readonly Item[];
  render: (item: Item, index: number) => ReactNode;
  getKey?: (item: Item) => Key;
  empty?: string;
}) {
  return items.length ? (
    <ul className={styles.dataList} role="list">
      {items.map((item, index) => (
        <li key={getKey?.(item) ?? index}>{render(item, index)}</li>
      ))}
    </ul>
  ) : (
    <Empty title={empty} />
  );
}
const stackedFieldClass: Record<string, string> = {
  status: "stacked-table-status",
  createdAt: "stacked-table-date",
  updatedAt: "stacked-table-date",
};

export function EntityRows({
  items,
  fields,
  onSelect,
  stackOnMobile = false,
}: {
  items: Entity[];
  fields: string[];
  onSelect?: (e: Entity) => void;
  stackOnMobile?: boolean;
}) {
  const { locale, project, t } = useWorkspace();
  return (
    <div className="table-wrap">
      <table
        className={
          stackOnMobile ? "table-plain-head stacked-table" : "table-plain-head"
        }
        role={stackOnMobile ? "table" : undefined}
      >
        <thead role={stackOnMobile ? "rowgroup" : undefined}>
          <tr role={stackOnMobile ? "row" : undefined}>
            {fields.map((f) => (
              <th
                key={f}
                scope="col"
                role={stackOnMobile ? "columnheader" : undefined}
              >
                {fieldLabel(locale, f)}
              </th>
            ))}
            {onSelect && (
              <th
                scope="col"
                className={stackOnMobile ? "stacked-table-action" : undefined}
                role={stackOnMobile ? "columnheader" : undefined}
              >
                <span className="sr-only">{t("review")}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody role={stackOnMobile ? "rowgroup" : undefined}>
          {items.map((e) => (
            <tr key={e.id} role={stackOnMobile ? "row" : undefined}>
              {fields.map((f, i) => (
                <td
                  key={f}
                  role={stackOnMobile ? "cell" : undefined}
                  className={stackOnMobile ? stackedFieldClass[f] : undefined}
                >
                  {f === "status" ? (
                    <Status value={e.data.status} />
                  ) : f === "createdAt" || f === "updatedAt" ? (
                    when(e[f], locale, project.timezone)
                  ) : i === 0 && onSelect ? (
                    <button className="row-button" onClick={() => onSelect(e)}>
                      {value(
                        e,
                        f,
                        f === "title" && e.kind === "insights"
                          ? "Performance insight"
                          : "—",
                      )}
                    </button>
                  ) : (
                    value(e, f)
                  )}
                </td>
              ))}
              {onSelect && (
                <td
                  className={stackOnMobile ? "stacked-table-action" : undefined}
                  role={stackOnMobile ? "cell" : undefined}
                >
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`${t("review")} ${value(e, fields[0])}`}
                    onClick={() => onSelect(e)}
                  >
                    <ArrowRight />
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
