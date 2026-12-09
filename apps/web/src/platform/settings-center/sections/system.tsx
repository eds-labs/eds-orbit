"use client";
import Link from "next/link";
import {
  Audit,
  Integrations,
  Invitations,
  Organizations,
  Overview,
  Projects,
  UserDetail,
  UserList,
  adminHref,
} from "@/platform/administration/admin-area";
import { McpAdmin } from "@/platform/administration/admin-mcp";
import { OrganizationManager } from "@/platform/administration/organization-manager";
import { PageHead } from "@/platform/ui/collection";
import { StudioSystemEntry, studioDescription } from "@/platform/studio/system-entry";
import { studioTitle } from "@/platform/studio/paths";
import { manageHref } from "../routes";
import {
  CATALOG_SECTION,
  SystemCatalog,
} from "../integrations/scopes";
import { SETUP_SECTION, SystemSetup } from "../integrations/setup";
import { Alert } from "@/components/ui/primitives";
import { AiProfileEditor } from "@/platform/administration/ai-knowledge-ui";
import { ModelPricesPanel } from "@/platform/administration/ai-catalog-ui";
import { AiDefaultsPanel } from "@/platform/administration/ai-defaults-ui";
import { SystemAffected } from "../ai/affected-projects";
import { ADMIN } from "../admin-places";
import { aiPaths } from "../ai/paths";
import { AI_SECTION_TEXT, aiText } from "../ai/texts";
import { centerText } from "../texts";
import { flagsOf, type ManagementSection, type SectionProps } from "../types";

// The system scope (system administrators) mounts the administration
// components; the old /admin addresses redirect here. Overview
// already shows the webmail status panel, so the status section needs no
// second copy of it.

const SYSTEM = { kind: "system" } as const;

/**
 * Where an administration component's link leads inside the center: the
 * system section of the redirect table's row for the old administration
 * section ("" is the overview). A section the table does not know keeps its
 * old address; the redirect resolves it.
 */
export function adminLinkInCenter(section: string, id?: string): string {
  const row = ADMIN.get(section);
  if (!row) return adminHref(section, id);
  return manageHref(
    SYSTEM,
    row.area,
    ...row.rest,
    ...(id !== undefined && row.takesId ? [id] : []),
  );
}

function StatusSection({ locale }: SectionProps) {
  return <Overview locale={locale} />;
}

function UsersSection({ id, locale, identity }: SectionProps) {
  return id ? (
    <UserDetail
      id={id}
      locale={locale}
      currentUserId={identity.user.id}
      hrefOf={adminLinkInCenter}
    />
  ) : (
    <UserList locale={locale} hrefOf={adminLinkInCenter} />
  );
}

function InvitationsSection({ locale }: SectionProps) {
  return <Invitations locale={locale} />;
}

const ORGANIZATIONS = {
  label: { en: "Organizations", de: "Organisationen" },
  description: {
    en: "Organizations group members and projects.",
    de: "Organisationen bündeln Mitglieder und Projekte.",
  },
} as const;

function OrganizationsSection({ id, locale }: SectionProps) {
  if (!id) return <Organizations locale={locale} hrefOf={adminLinkInCenter} />;
  // OrganizationManager has no page head of its own (the section is ownHead
  // for the list), so the detail supplies the section's head itself.
  return (
    <>
      <Link className="back-link" href={adminLinkInCenter("organizations")}>
        ← {centerText(locale)("backToList")}
      </Link>
      <PageHead
        title={ORGANIZATIONS.label[locale]}
        description={ORGANIZATIONS.description[locale]}
      />
      <OrganizationManager organizationId={id} locale={locale} asAdministrator />
    </>
  );
}

function ProjectsSection({ locale }: SectionProps) {
  return <Projects locale={locale} hrefOf={adminLinkInCenter} />;
}

function ConnectionsSection({ locale }: SectionProps) {
  return <Integrations locale={locale} />;
}

// The AI area mounts the panels of /admin/ai one per section, with the same
// props as that page, so the forms behave the same in both places.
const SYSTEM_AI = aiPaths(SYSTEM);

function AiStandardSection({ locale, caps }: SectionProps) {
  // While standard models are off the runtime skips them; the advanced
  // profile still fills open values, so only this notice changes.
  return (
    <>
      <SystemAffected
        kind="profile"
        standardApplies={flagsOf(caps).aiDefaults}
        locale={locale}
      />
      <AiDefaultsPanel
        path={SYSTEM_AI.defaults!}
        modelsPath={SYSTEM_AI.models!}
        locale={locale}
      />
    </>
  );
}

function AiModelsSection({ locale, caps }: SectionProps) {
  return (
    <>
      {/* While the catalog is off its prices apply to no project yet. */}
      {flagsOf(caps).aiCatalog ? (
        <SystemAffected kind="catalog" locale={locale} />
      ) : (
        <Alert kind="info">{aiText(locale)("catalogOff")}</Alert>
      )}
      <ModelPricesPanel path={SYSTEM_AI.models!} locale={locale} />
    </>
  );
}

function AiAdvancedSection({ locale }: SectionProps) {
  return (
    <>
      <SystemAffected kind="profile" locale={locale} />
      <AiProfileEditor path={SYSTEM_AI.profile!} locale={locale} scopeLabel="System" />
    </>
  );
}

function McpSection({ locale }: SectionProps) {
  return <McpAdmin locale={locale} />;
}

function AuditSection({ locale }: SectionProps) {
  return <Audit locale={locale} />;
}

export const systemSections: readonly ManagementSection[] = [
  {
    id: "studio",
    scope: "system",
    area: "studio",
    order: 0,
    capability: "system.overview",
    feature: "studio",
    ownHead: true,
    label: studioTitle,
    description: studioDescription,
    component: StudioSystemEntry,
  },
  {
    id: "status",
    scope: "system",
    area: "overview",
    order: 0,
    capability: "system.overview",
    ownHead: true,
    label: { en: "System status", de: "Systemstatus" },
    description: {
      en: "Users, organizations, projects and the state of this Orbit installation, without project content.",
      de: "Benutzer, Organisationen, Projekte und der Zustand dieser Orbit-Installation, ohne Projektinhalte.",
    },
    component: StatusSection,
  },
  {
    id: "users",
    scope: "system",
    area: "users",
    order: 0,
    capability: "system.users",
    takesId: true,
    ownHead: true,
    label: { en: "Users", de: "Benutzer" },
    description: {
      en: "Every account of the installation with its memberships.",
      de: "Alle Konten der Installation mit ihren Mitgliedschaften.",
    },
    component: UsersSection,
  },
  {
    id: "invitations",
    scope: "system",
    area: "users",
    order: 10,
    capability: "system.users",
    ownHead: true,
    label: { en: "Invitations", de: "Einladungen" },
    description: {
      en: "Open invitations of every organization; new ones are made in the organization.",
      de: "Offene Einladungen aller Organisationen; neue entstehen in der Organisation.",
    },
    component: InvitationsSection,
  },
  {
    id: "organizations",
    scope: "system",
    area: "organizations",
    order: 0,
    capability: "system.organizations",
    takesId: true,
    ownHead: true,
    ...ORGANIZATIONS,
    component: OrganizationsSection,
  },
  {
    id: "projects",
    scope: "system",
    area: "organizations",
    order: 10,
    capability: "system.organizations",
    ownHead: true,
    label: { en: "Projects", de: "Projekte" },
    description: {
      en: "Every project of every organization, metadata only.",
      de: "Alle Projekte aller Organisationen, nur Metadaten.",
    },
    component: ProjectsSection,
  },
  {
    id: "integrations",
    scope: "system",
    area: "integrations",
    // First, so the area's address opens the catalog.
    order: -10,
    capability: "system.connections",
    ...CATALOG_SECTION,
    component: SystemCatalog,
  },
  {
    id: "setup",
    scope: "system",
    area: "integrations",
    // After the catalog, before the panels it guides through.
    order: -5,
    capability: "system.connections",
    takesId: true,
    ...SETUP_SECTION,
    component: SystemSetup,
  },
  {
    id: "connections",
    scope: "system",
    area: "integrations",
    order: 0,
    capability: "system.connections",
    ownHead: true,
    label: { en: "Central connections", de: "Zentrale Verbindungen" },
    description: {
      en: "Central connections such as AI providers; infrastructure secrets stay in the environment.",
      de: "Zentrale Verbindungen wie KI-Anbieter; Infrastruktur-Geheimnisse bleiben in der Umgebung.",
    },
    component: ConnectionsSection,
  },
  {
    id: "standard",
    scope: "system",
    area: "ai",
    order: 0,
    capability: "system.ai",
    ...AI_SECTION_TEXT.standard,
    component: AiStandardSection,
  },
  {
    id: "models",
    scope: "system",
    area: "ai",
    order: 10,
    capability: "system.ai",
    ...AI_SECTION_TEXT.models,
    component: AiModelsSection,
  },
  {
    id: "advanced",
    scope: "system",
    area: "ai",
    order: 20,
    capability: "system.ai",
    advanced: true,
    ...AI_SECTION_TEXT.advanced,
    component: AiAdvancedSection,
  },
  {
    id: "clients",
    scope: "system",
    area: "mcp",
    order: 0,
    capability: "system.mcp",
    ownHead: true,
    label: { en: "MCP clients", de: "MCP-Clients" },
    description: {
      en: "Orbit as an MCP server for external clients such as ChatGPT, with every active grant.",
      de: "Orbit als MCP-Server für externe Clients wie ChatGPT, mit jeder aktiven Freigabe.",
    },
    component: McpSection,
  },
  {
    id: "audit",
    scope: "system",
    area: "security",
    order: 0,
    capability: "system.audit",
    ownHead: true,
    label: { en: "Audit log", de: "Protokoll" },
    description: {
      en: "Administrative changes, without content, addresses or passwords.",
      de: "Administrative Änderungen, ohne Inhalte, Adressen oder Passwörter.",
    },
    component: AuditSection,
  },
];
