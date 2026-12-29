import type { ComponentType, PropsWithChildren, ReactNode } from "react";
import type { BusinessWorkspaceId } from "../../../../../packages/module-contracts/src/catalog";
import type { LucideIcon } from "lucide-react";
import type {
  ActionRequestRenderer,
  ChatExtension,
} from "@/platform/assistant/extensions";
import type { AttentionItem } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { AgentConfig } from "@/platform/agents/types";
import type { PartnerSalesHistoryReturnContext } from "@/platform/ui/partner-sales-navigation";
import type {
  DriveFileActionProps,
  DriveToolbarProps,
} from "@/platform/drive/api";

// The web side of the module contract (plans/orbit-modularization/03 §10).
// It lives in the web app rather than packages/module-contracts because it
// references React components; the server never reads it.

export type Label = { en: string; de: string };

/**
 * The text of an attention item (UI restructure §4.3), from its kind and
 * params only: short, and never more than the params carry.
 */
export type AttentionText = { title: string; detail?: string; action: Label };
export type AttentionRenderer = (
  item: AttentionItem,
  locale: Locale,
) => AttentionText;

/** A navigation entry; views without one are reachable by URL only. */
export type NavEntry = {
  /** Navigation needs this advertised feature; direct URLs retain server guards. */
  feature?: string;
  label: Label;
  icon: LucideIcon;
  /** Optional project-scoped counter kept visible on the sidebar group. */
  count?: {
    path(projectId: string): string;
    label(total: number, complete: boolean, locale: Locale): string;
  };
  /** The linked page describes a planned feature. */
  planned?: true;
  /** Optional subgroup for local module navigation. */
  section?: { id: string; label: Label };
  /** Position in the sidebar, shared by the platform and all modules. */
  order: number;
  /** Position among available views in the shared business workspace. */
  workspace?: { id: BusinessWorkspaceId; order: number };
  /** Shown in the mobile bottom bar, optionally with a shorter label. */
  mobile?: true | Label;
  /**
   * Position in the mobile bottom bar (UI restructure); required in effect
   * for every entry with `mobile`, and invalid without it.
   */
  mobileRank?: number;
};

/** A page of the platform or of a module. */
export type ViewDef = {
  /** Unique across the app; also the stable name used by legacy links. */
  key: string;
  /** Path below the owner's root: "" for the root itself, else one segment. */
  path: string;
  /**
   * The page also owns every path below its own, such as
   * /p/:projectId/agents/<agentId>/executions/<id>, and reads the rest of
   * the pathname itself. Not for a root view (path "").
   */
  subpaths?: true;
  /**
   * Missing for a redirect-only entry: an old address the route table still
   * recognises and the redirect sends to the settings center; the shell
   * renders no page for it.
   */
  component?: ComponentType;
  nav?: NavEntry;
  /** Server-advertised feature may replace or hide navigation without losing the route. */
  alternateNav?: { feature: string; nav: NavEntry | null };
  /**
   * The sidebar group of the page (UI restructure): "top" or "project" for
   * platform pages, else the owning module's id, which is the default for a
   * module page. A module page cannot name another module's group.
   */
  navGroup?: string;
  /** Paths from before WP1.7 that redirect here, such as "/missions". */
  legacyPaths?: readonly string[];
  /**
   * For a page without its own navigation entry: the key of the owner's
   * entry it belongs to, highlighted while the page is open (WP3.3).
   */
  navKey?: string;
  /** The page's name in the breadcrumb when it has no navigation entry. */
  title?: Label;
  /**
   * A platform page that only works while this module is on (WP2.4), such
   * as the approvals inbox that still lists marketing's items.
   */
  requiresModule?: string;
};

/**
 * A page outside any project, such as the OAuth consent of an MCP client at
 * /connect. It has no navigation entry and none of the project chrome.
 */
export type StandaloneView = {
  key: string;
  /** Path below the site root, without a leading slash: "connect/login". */
  path: string;
  /** Missing for a redirect-only entry (see ViewDef.component). */
  component?: ComponentType;
  title: Label;
  /**
   * "required" shows the sign-in first when there is no session; "none" opens
   * at once (an error page must work whatever the state of the session).
   */
  session: "required" | "none";
  /** Signing in on this page continues the OAuth authorization in its URL. */
  oauthLogin?: true;
};

/**
 * A section of the project settings (WP2.3b). Sections join the tab they
 * name; a module section shows above the platform's content of that tab.
 */
export type SettingsSection = {
  /** Navigation visibility only; the section hook and server remain authoritative. */
  access?: "owner";
  tab: {
    key: string;
    label: Label;
    /** Position within the tab's group of the settings list. */
    order: number;
    /**
     * The group of the settings list (UI restructure §5.4): "project" or a
     * module id. The shell sets a module's sections to the module's group.
     */
    group?: string;
  };
  /** Position among the modules' sections of the tab. */
  order: number;
  /**
   * What this section is for: the settings center shows it as the page
   * head's explanation and searches it. Without one, the center falls back
   * to the module's description. The old settings page does not use it.
   */
  description?: Label;
  /** Extra search words of the settings center. */
  keywords?: Label;
  /**
   * A hook, called on every render of the settings page in registry order:
   * the content, or null while the section is hidden. `label` overrides the
   * tab's label; `notice` shows above every tab (e.g. a load error).
   */
  useSection(): {
    content: ReactNode;
    label?: Label;
    notice?: ReactNode;
  } | null;
};

/**
 * An AI spending ceiling a module keeps in its own settings. The settings
 * center lists it read-only and links to the section that edits it.
 */
export type AiCeiling = {
  /** Unique within the module. */
  key: string;
  label: Label;
  /** The settings-center section that edits it, below the project's modules area ("finance/ai"). */
  section: string;
  /**
   * Called on every render in registry order (a hook): the ceiling, or null
   * while loading or when the module's settings cannot be read.
   */
  useCeiling(): { micros: number; period: "day" | "month"; on?: boolean } | null;
};

/**
 * A section a module adds to the Integrations area of the project scope of
 * the settings center (ADR 0027). Its address is
 * /manage/p/:projectId/integrations/<module id>/<id>; it is shown only while
 * the module is shown for the project.
 */
export type IntegrationContribution = {
  /** Section id segment, /^[a-z][a-z0-9-]*$/. */
  id: string;
  label: Label;
  description: Label;
  order: number;
  /** Catalog ids this section manages; their cards link here. */
  providers?: readonly string[];
  /** The component renders its own PageHead. */
  ownHead?: true;
  /** Shown only while the installation advertises this feature (as nav.feature). */
  feature?: string;
  component: ComponentType;
};

/** A connection provider a module manages on the connectors page (WP2.3b). */
export type ConnectorProvider = {
  id: string;
  name: string;
  description: string;
  capability: string;
  /** A note shown whether or not the provider is configured. */
  note?: string;
  /** Details shown below the state of a configured connector. */
  Details?: ComponentType<{ connector: Record<string, any> }>;
  /** Owner actions beside "Configure" for a configured connector. */
  Actions?: ComponentType<{ connector: Record<string, any> }>;
  /** Label of the capability check; null for providers without one. */
  checkLabel: string | null;
  /** Extra fields of the generic credential form. */
  fields?: ReadonlyArray<{ name: string; label: string; required: boolean }>;
  /** Replaces the generic credential form. */
  Configure?: ComponentType<{ onClose(): void }>;
};

/** One step of a module's guided agent setup; it edits the new agent's draft. */
export type AgentSetupStepProps = {
  config: AgentConfig;
  locale: Locale;
  disabled?: boolean;
  onChange(next: AgentConfig): void;
};

/**
 * A guided setup for one of the module's agent templates (ADR 0021 Phase 2):
 * the module's own steps, shown before the platform's budget and create
 * steps. Activation stays the owner's step on the agent's page.
 */
export type AgentSetup = {
  validate?(config: AgentConfig, locale: Locale): string[];
  prepare?(config: AgentConfig): AgentConfig;
  steps: ReadonlyArray<{
    key: string;
    title: Label;
    component: ComponentType<AgentSetupStepProps>;
  }>;
};

export type HomeWidgetSize = "compact" | "wide";

export type HomeWidget = {
  /** Stable, namespaced ID stored with the user's layout. */
  id: string;
  title: Label;
  description: Label;
  defaultSize: HomeWidgetSize;
  /** Catalog entry only for the Studio dashboard runtime. */
  studioOnly?: true;
  /** Widgets with a default order also appear in the standard layout. */
  defaultOrder?: number;
  feature?: string;
  minAccess?: "editor" | "owner";
  component: ComponentType;
};

/** The web manifest of a module, mounted at /p/:projectId/<id>. */
export type WebModule = {
  /** Same id as the server module (GET /api/projects/:id/modules). */
  id: string;
  /**
   * Off unless the project enabled it, like support (WP5.1): hidden until
   * the module states load and say it is on.
   */
  optIn?: true;
  /**
   * The least module access that sees the module at all. Below it the
   * shell hides the module's navigation, home card, settings sections and
   * other contributions, and a deep link shows a no-access notice; the
   * server's own permission checks are unchanged. Finance sets "editor":
   * its data is sensitive, so viewers get none of it.
   */
  minAccess?: "editor" | "owner";
  displayName: Label;
  description: Label;
  /** Position of the module's group in the sidebar (UI restructure). */
  groupOrder?: number;
  views: readonly ViewDef[];
  homeWidgets?: readonly HomeWidget[];
  /** Authorized common partner data shown in business-role profiles. */
  partnerOverview?: ComponentType<{
    partnerId: string;
    sections?: readonly ("identity" | "addresses" | "contacts")[];
  }>;
  /** Message cards and sections of the platform chat (WP2.3). */
  chat?: ChatExtension;
  /** The approvals inbox view of the module's action request types (WP2.3). */
  actionRequests?: Readonly<Record<string, ActionRequestRenderer>>;
  /** Texts of the module's attention items, by kind (UI restructure §4.3). */
  attention?: Readonly<Record<string, AttentionRenderer>>;
  /** Sections of the project settings (WP2.3b). */
  settings?: readonly SettingsSection[];
  /** Sections of the settings center's Integrations area (ADR 0027). */
  integrations?: readonly IntegrationContribution[];
  /** AI ceilings of the module's settings, listed by the settings center. */
  aiCeilings?: readonly AiCeiling[];
  /** Setup links of the settings overview, before the platform's own. */
  setupLinks?: readonly ComponentType[];
  /** Providers and extra cards of the connectors page (WP2.3b). */
  connectors?: {
    providers?: readonly ConnectorProvider[];
    /** Cards shown after the platform's own connections. */
    extras?: readonly ComponentType[];
  };
  /** Guided setups of the module's agent templates, by template key. */
  agentSetups?: Readonly<Record<string, AgentSetup>>;
  /**
   * Actions on the Google Drive page (design 2026-11-05 §5.3): per file and
   * in its toolbar. Each component checks its own role and file type and
   * renders nothing where it does not apply.
   */
  drive?: {
    fileActions?: readonly ComponentType<DriveFileActionProps>[];
    toolbar?: readonly ComponentType<DriveToolbarProps>[];
  };
};

type PartnerHistoryPanelProps = {
  partnerId: string;
  collapsible?: boolean;
  showAccountingNumbers?: boolean;
};

export type PartnerHistoryPanels = Readonly<
  Record<
    "finance" | "logistics" | "crmAudit" | "purchasing" | "commerce",
    ComponentType<PartnerHistoryPanelProps>
  > & {
    sales: ComponentType<
      PartnerHistoryPanelProps & { returnContext?: PartnerSalesHistoryReturnContext }
    >;
  }
>;

export type SalesOrderQuickProps = {
  id: string;
  mode: "quick";
  onUpdated?: () => void;
};

export type SalesArticleCreation = {
  articleId: string;
  sku: string;
  name: string;
  unit: string;
} & ({ itemId: string; location: string } | { itemId?: never; location?: never });

export type SalesArticleCreationProps = {
  projectId: string;
  locale: Locale;
  locations?: readonly string[];
  onClose: () => void;
  onCreated: (article: SalesArticleCreation) => void;
};

export type DeliveryShipmentProps = {
  deliveryId: string;
  reference: string;
  onChanged?: () => void;
};

export type DispatchWorkspaceProps = {
  prepareShipment: ComponentType<DeliveryShipmentProps>;
};

/** Everything the shell can show, assembled by the composition root. */
export type WebRegistry = {
  /** Platform pages, mounted at /p/:projectId/<path>. */
  platform: readonly ViewDef[];
  modules: readonly WebModule[];
  /** A project-lifetime context that survives remounts of the active view. */
  projectContext?: ComponentType<PropsWithChildren>;
  salesArticleCreation?: ComponentType<SalesArticleCreationProps>;
  /** Cross-module record panels retain their own source gates and API contracts. */
  partnerHistories?: PartnerHistoryPanels;
  salesOrderQuick?: ComponentType<SalesOrderQuickProps>;
  dispatchWorkspace?: ComponentType<DispatchWorkspaceProps>;
  deliveryShipmentWorkflow?: ComponentType<DeliveryShipmentProps>;
  homeWidgets?: readonly HomeWidget[];
  /** Texts of the platform's own attention items, by kind. */
  attention?: Readonly<Record<string, AttentionRenderer>>;
  /** Pages outside any project, mounted at their own path. */
  standalone?: readonly StandaloneView[];
};
