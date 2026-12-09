"use client";

import Link from "next/link";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { studioViewsPath, type StudioViews } from "./api";
import { studioViewHref } from "./paths";
import styles from "./studio.module.css";

export function StudioViewList({
  projectId,
  locale,
}: {
  projectId: string;
  locale: Locale;
}) {
  const resource = useResource<StudioViews>(studioViewsPath(projectId));
  const de = locale === "de";
  if (resource.error) {
    if (resource.error.status === 403 || resource.error.status === 404) {
      return (
        <Alert>
          {de
            ? "Orbit Studio ist für dieses Projekt nicht verfügbar."
            : "Orbit Studio is unavailable for this project."}
        </Alert>
      );
    }
    return (
      <Alert kind="error">
        <p>
          {de
            ? "Die Ansichten konnten nicht geladen werden."
            : "Could not load views."}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={resource.refresh}
        >
          {de ? "Erneut versuchen" : "Try again"}
        </Button>
      </Alert>
    );
  }
  if (!resource.data)
    return (
      <Loading label={de ? "Ansichten werden geladen …" : "Loading views…"} />
    );
  if (!resource.data.views.length)
    return (
      <Alert>
        {de
          ? "Für dieses Projekt stehen keine Ansichten zur Verfügung."
          : "No views are available for this project."}
      </Alert>
    );
  return (
    <ul className={styles.viewList}>
      {resource.data.views.map((view) => (
        <li key={view.key}>
          <div>
            <strong>{view.label[locale]}</strong>
            <small>{view.key}</small>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href={studioViewHref(projectId, view.key)}>
              {view.permissions.edit
                ? de
                  ? "Layout bearbeiten"
                  : "Edit layout"
                : de
                  ? "Layout ansehen"
                  : "View layout"}
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
