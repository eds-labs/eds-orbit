"use client";

import Link from "next/link";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  studioTableHref,
  studioTablesPath,
  type StudioTableSummary,
} from "./table-api";
import styles from "./studio.module.css";

export function StudioTableList({
  projectId,
  locale,
}: {
  projectId: string;
  locale: Locale;
}) {
  const resource = useResource<{ tables: StudioTableSummary[] }>(
    studioTablesPath(projectId),
  );
  const de = locale === "de";
  return (
    <section aria-label={de ? "Tabellenlayouts" : "Table layouts"}>
      <h2>{de ? "Tabellenlayouts" : "Table layouts"}</h2>
      {resource.error ? (
        <Alert kind="error">
          {de
            ? "Tabellenlayouts konnten nicht geladen werden."
            : "Could not load table layouts."}{" "}
          <Button size="sm" variant="outline" onClick={resource.refresh}>
            {de ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      ) : !resource.data ? (
        <Loading
          label={
            de ? "Tabellenlayouts werden geladen …" : "Loading table layouts…"
          }
        />
      ) : resource.data.tables.length ? (
        <ul className={styles.viewList}>
          {resource.data.tables.map((table) => (
            <li key={table.id}>
              <div>
                <strong>{table.label[locale]}</strong>
                <small>{table.id}</small>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link
                  prefetch={false}
                  href={studioTableHref(projectId, table.id)}
                >
                  {table.permissions.edit
                    ? de
                      ? "Tabellenlayout bearbeiten"
                      : "Edit table layout"
                    : de
                      ? "Tabellenlayout ansehen"
                      : "View table layout"}
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <Alert>
          {de
            ? "Für dieses Projekt stehen keine Tabellenlayouts zur Verfügung."
            : "No table layouts are available for this project."}
        </Alert>
      )}
    </section>
  );
}
