"use client";
// Shared view helpers of the web platform (WP1.7). Module views import these
// instead of each other, so no module UI depends on another module's files.
import { createContext, useContext } from "react";
import { ArrowRight } from "lucide-react";
import {
  collectionPath,
  useResource,
  value,
  when,
  type Entity,
} from "@/lib/api";
import { Alert, Button, Status } from "@/components/ui/primitives";
import { useWorkspace } from "@/components/workspace-context";
import { fieldLabel } from "@/lib/field-text";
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
  eyebrow,
  as,
}: {
  title: string;
  description: string;
  /** A small line above the title, such as "Module" on a module's overview. */
  eyebrow?: string;
  children?: React.ReactNode;
  /** "h2" when the page is a section of another page, such as the home. */
  as?: "h1" | "h2";
}) {
  const level = useContext(PageHeadLevel);
  const Heading = as ?? level;
  return (
    <div className="page-head">
      <div>
        {eyebrow && <p className="page-eyebrow">{eyebrow}</p>}
        <Heading>{title}</Heading>
        <p>{description}</p>
      </div>
      {children && <div className="page-actions">{children}</div>}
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
    <Alert kind="error">
      <p>{error.message}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        Try again
      </Button>
    </Alert>
  ) : null;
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
