"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Alert,
  Button,
  Field,
  FieldLabel,
  Loading,
} from "@/components/ui/primitives";
import type { SectionProps } from "@/platform/settings-center/types";
import { PageHead } from "@/platform/ui/collection";
import { dashboardStudioHref } from "../dashboard/api";
import { studioTitle } from "./paths";
import { StudioViewList } from "./view-list";
import { StudioTableList } from "./table-list";
import {
  isProfileAdminId,
  profileAdminHref,
  studioProfilesLabel,
} from "./profile-admin-api";
import { requestRecordNavigation } from "@/platform/ui/record-transition";

const StudioProfileAdmin = dynamic(
  () => import("./profile-admin").then((module) => module.StudioProfileAdmin),
  { ssr: false, loading: () => <Loading /> },
);

const StudioDashboardAdmin = dynamic(
  () => import("./dashboard-admin").then((module) => module.StudioDashboardAdmin),
  { ssr: false, loading: () => <Loading /> },
);

export const studioDescription = {
  de: "Layouts für ein Projekt bearbeiten und veröffentlichen.",
  en: "Design and publish layouts for a project.",
} as const;

export function StudioSystemEntry({ caps, locale }: SectionProps) {
  const [picked, setPicked] = useState("");
  const params = useSearchParams();
  const router = useRouter();
  const profilesEnabled = caps?.flags.studioProfiles === true;
  const dashboardsEnabled = caps?.flags.studioDashboards === true;
  const dashboardsPanel = dashboardsEnabled && params.get("panel") === "dashboards";
  const profilesPanel = profilesEnabled && params.get("panel") === "profiles";
  const profile = profilesPanel ? params.get("profile") : null;
  const currentProject = profilesEnabled || dashboardsEnabled
    ? (params.get("project") ?? picked)
    : picked;
  const projects = caps?.projects ?? [];
  const selected =
    projects.find((project) => project.id === currentProject) ?? projects[0];
  const de = locale === "de";

  return (
    <>
      <PageHead
        title={studioTitle[locale]}
        description={studioDescription[locale]}
      >
        {dashboardsEnabled && selected && (
          <Button asChild variant="outline"><Link href={dashboardsPanel
            ? `/manage/system/studio?${new URLSearchParams({ project: selected.id })}`
            : dashboardStudioHref(selected.id)}>
            {dashboardsPanel ? (de ? "Einzellayouts" : "Individual layouts") : "Dashboards"}
          </Link></Button>
        )}
        {profilesEnabled && selected && (
          <Button asChild variant="outline">
            <Link
              href={
                profilesPanel
                  ? `/manage/system/studio?${new URLSearchParams({ project: selected.id })}`
                  : profileAdminHref(selected.id, undefined, true)
              }
            >
              {profilesPanel
                ? de
                  ? "Einzellayouts"
                  : "Individual layouts"
                : studioProfilesLabel[locale]}
            </Link>
          </Button>
        )}
      </PageHead>
      {selected ? (
        <section className="settings-section">
          <Field>
            <FieldLabel htmlFor="system-studio-project">
              {de ? "Projekt" : "Project"}
            </FieldLabel>
            <select
              id="system-studio-project"
              className="input overflow-hidden"
              value={selected.id}
              onChange={(event) => {
                const value = event.target.value;
                if (profilesEnabled || dashboardsEnabled) {
                  requestRecordNavigation(() =>
                    router.push(
                      dashboardsPanel ? dashboardStudioHref(value) : profilesPanel
                        ? profileAdminHref(value, undefined, true)
                        : `/manage/system/studio?${new URLSearchParams({ project: value })}`,
                    ),
                  );
                } else setPicked(value);
              }}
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
          {dashboardsPanel ? <StudioDashboardAdmin
            key={selected.id + ":" + (params.get("dashboard") ?? "")}
            projectId={selected.id} dashboardId={params.get("dashboard")} locale={locale}
          /> : profilesPanel ? (
            <StudioProfileAdmin
              key={selected.id + ":" + (profile ?? "")}
              projectId={selected.id}
              locale={locale}
              projectName={selected.name}
              system
              profileId={isProfileAdminId(profile) ? profile : undefined}
            />
          ) : (
            <>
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
            </>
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
