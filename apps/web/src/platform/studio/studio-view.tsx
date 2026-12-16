"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useWorkspace } from "@/components/workspace-context";
import { Alert, Button, Loading } from "@/components/ui/primitives";
import { useResource } from "@/lib/api";
import { useShell } from "@/platform/shell/shell-context";
import { PageHead } from "@/platform/ui/collection";
import {
  studioDetailPath,
  type StudioDetail,
  type StudioPersonalDetail,
} from "./api";
import { dashboardProjectStudioHref } from "../dashboard/api";
import { studioProjectHref, studioReturnHref, studioTitle } from "./paths";
import { StudioViewList } from "./view-list";
import { StudioTableList } from "./table-list";
import { studioTablePath, type StudioTableDetail } from "./table-api";
import {
  isProfileAdminId,
  profileAdminHref,
  studioProfilesLabel,
} from "./profile-admin-api";

const StudioDesigner = dynamic(
  () => import("./designer").then((module) => module.StudioDesigner),
  { ssr: false, loading: () => <Loading /> },
);

const StudioTableDesigner = dynamic(
  () => import("./table-designer").then((module) => module.StudioTableDesigner),
  { ssr: false, loading: () => <Loading /> },
);

const StudioDashboardAdmin = dynamic(
  () => import("./dashboard-admin").then((module) => module.StudioDashboardAdmin),
  { ssr: false, loading: () => <Loading /> },
);

const StudioProfileAdmin = dynamic(
  () => import("./profile-admin").then((module) => module.StudioProfileAdmin),
  { ssr: false, loading: () => <Loading /> },
);

export function StudioView() {
  const { project, locale } = useWorkspace();
  const { features } = useShell();
  const tablesEnabled = Boolean(features?.studioTables ||
    features?.studioPartnerFull ||
    features?.studioCustomers ||
    features?.studioSalesWorkspaces ||
    features?.studioReturns ||
    features?.studioSuppliers);
  const pathname = usePathname();
  const search = useSearchParams();
  const prefix = studioProjectHref(project.id);
  const suffix = pathname?.startsWith(`${prefix}/`)
    ? pathname.slice(prefix.length + 1)
    : "";
  const parts = suffix.split("/");
  const profilesEnabled = features?.studioProfiles === true;
  const profilesRoute = profilesEnabled && parts[0] === "profiles";
  const dashboardsRoute = features?.studioDashboards === true && parts[0] === "dashboards";
  const viewKey =
    !profilesRoute && !dashboardsRoute &&
    parts.length === 1 &&
    /^[a-z][a-z0-9.-]{0,99}$/.test(parts[0])
      ? parts[0]
      : null;
  const personal = search.get("personal") === "1";
  const path = viewKey ? studioDetailPath(project.id, viewKey) : null;
  const personalPath =
    personal && path && features?.studioProfiles === true
      ? path + "/personal"
      : null;
  const tableId =
    parts.length === 2 &&
    parts[0] === "tables" &&
    /^[a-z][a-z0-9.-]{0,99}$/.test(parts[1])
      ? parts[1]
      : null;
  const tablePath =
    tableId && tablesEnabled ? studioTablePath(project.id, tableId) : null;
  const resource = useResource<StudioDetail>(personal ? null : path);
  const own = useResource<StudioPersonalDetail>(personalPath);
  const table = useResource<StudioTableDetail>(tablePath);
  const de = locale === "de";
  const returnTo = studioReturnHref(project.id, search.get("returnTo"));

  if (dashboardsRoute && parts.length <= 2) {
    return <StudioDashboardAdmin
      key={project.id + ":" + suffix} projectId={project.id}
      dashboardId={parts[1]} locale={locale} system={false}
    />;
  }

  if (
    profilesRoute &&
    (parts.length === 1 || (parts.length === 2 && isProfileAdminId(parts[1])))
  ) {
    return (
      <StudioProfileAdmin
        key={project.id + ":" + suffix}
        projectId={project.id}
        profileId={parts[1]}
        projectName={project.name}
        locale={locale}
      />
    );
  }

  if (personalPath && own.path === personalPath && own.data) {
    return (
      <StudioDesigner
        key={personalPath}
        initial={own.data.detail}
        initialPersonal={own.data}
        locale={locale}
        path={personalPath}
        returnTo={returnTo}
      />
    );
  }

  if (!personal && resource.data && path && resource.path === path && viewKey) {
    return (
      <StudioDesigner
        key={path}
        initial={resource.data}
        locale={locale}
        path={path}
        returnTo={returnTo}
      />
    );
  }

  if (tablePath && table.path === tablePath && table.data) {
    return (
      <StudioTableDesigner
        key={tablePath}
        initial={table.data}
        locale={locale}
        path={tablePath}
        returnTo={returnTo}
      />
    );
  }

  const currentPath = personal ? personalPath : (path ?? tablePath);
  const currentResource = tableId ? table : personal ? own : resource;
  return (
    <>
      <PageHead title={studioTitle[locale]} description={project.name}>
        {features?.studioDashboards && !suffix && <Button variant="outline" asChild>
          <Link href={dashboardProjectStudioHref(project.id)}>Dashboards</Link>
        </Button>}
        {profilesEnabled && project.role === "owner" && !suffix && (
          <Button variant="outline" asChild>
            <Link href={profileAdminHref(project.id)}>
              {studioProfilesLabel[locale]}
            </Link>
          </Button>
        )}
        {(currentPath || tableId) && (
          <Button variant="outline" asChild>
            <Link href={returnTo}>
              {de ? "Editor verlassen" : "Exit editor"}
            </Link>
          </Button>
        )}
      </PageHead>
      {pathname === prefix || pathname === `${prefix}/` ? (
        <>
          <StudioViewList projectId={project.id} locale={locale} />
          {tablesEnabled && (
            <StudioTableList projectId={project.id} locale={locale} />
          )}
        </>
      ) : currentResource.error &&
        currentResource.error.status !== 403 &&
        currentResource.error.status !== 404 ? (
        <Alert kind="error">
          <p>
            {de
              ? "Das Layout konnte nicht geladen werden."
              : "Could not load the layout."}
          </p>
          <Button variant="outline" size="sm" onClick={currentResource.refresh}>
            {de ? "Erneut versuchen" : "Try again"}
          </Button>
        </Alert>
      ) : currentPath && !currentResource.error ? (
        <Loading label={de ? "Layout wird geladen …" : "Loading layout…"} />
      ) : (
        <Alert>
          {de
            ? "Diese Ansicht ist nicht verfügbar."
            : "This view is unavailable."}
        </Alert>
      )}
    </>
  );
}
