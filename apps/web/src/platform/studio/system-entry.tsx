"use client";

import { useState } from "react";
import { Alert, Field, FieldLabel } from "@/components/ui/primitives";
import type { SectionProps } from "@/platform/settings-center/types";
import { PageHead } from "@/platform/ui/collection";
import { studioTitle } from "./paths";
import { StudioViewList } from "./view-list";
import { StudioTableList } from "./table-list";

export const studioDescription = {
  de: "Layouts für ein Projekt bearbeiten und veröffentlichen.",
  en: "Design and publish layouts for a project.",
} as const;

export function StudioSystemEntry({ caps, locale }: SectionProps) {
  const [picked, setPicked] = useState("");
  const projects = caps?.projects ?? [];
  const selected =
    projects.find((project) => project.id === picked) ?? projects[0];
  const de = locale === "de";

  return (
    <>
      <PageHead
        title={studioTitle[locale]}
        description={studioDescription[locale]}
      />
      {selected ? (
        <section className="settings-section">
          <Field>
            <FieldLabel htmlFor="system-studio-project">
              {de ? "Projekt" : "Project"}
            </FieldLabel>
            <select
              id="system-studio-project"
              className="input"
              value={selected.id}
              onChange={(event) => setPicked(event.target.value)}
            >
              {projects.map((project) => {
                const organization = caps?.organizations.find(
                  (item) => item.id === project.workspaceId,
                );
                return (
                  <option value={project.id} key={project.id}>
                    {organization
                      ? `${organization.name} · ${project.name}`
                      : project.name}
                  </option>
                );
              })}
            </select>
          </Field>
          <StudioViewList
            key={selected.id}
            projectId={selected.id}
            locale={locale}
          />
          {caps?.flags.studioTables && (
            <StudioTableList
              key={`tables-${selected.id}`}
              projectId={selected.id}
              locale={locale}
            />
          )}
        </section>
      ) : (
        <Alert>
          {de
            ? "Für Orbit Studio brauchst du Zugriff auf ein Projekt."
            : "Orbit Studio requires access to a project."}
        </Alert>
      )}
    </>
  );
}
