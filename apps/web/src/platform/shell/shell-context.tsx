"use client";
import { createContext, useContext, type ComponentType } from "react";
import type { Route, RouteTable } from "./routes";
import type { NavigationCounts } from "./nav-counts";
import type {
  AgentSetup,
  AttentionRenderer,
  AiCeiling,
  ConnectorProvider,
  IntegrationContribution,
  HomeWidget,
  Label,
  PartnerHistoryPanels,
  DeliveryShipmentProps,
  DispatchWorkspaceProps,
  SalesArticleCreationProps,
  SalesOrderQuickProps,
  SettingsSection,
} from "./types";
import type { AttentionResponse } from "@/lib/api";
import type {
  DriveFileActionProps,
  DriveToolbarProps,
} from "@/platform/drive/api";
import type {
  ActionRequestRenderer,
  ChatExtension,
} from "@/platform/assistant/extensions";

/** A module as the shell shows it in the open project. */
export type ShellModule = {
  id: string;
  displayName: Label;
  description: Label;
  /** Position of the module's group in the sidebar (WebModule.groupOrder). */
  groupOrder?: number;
  /** From GET /api/projects/:id/modules; true while unknown (fallback). */
  enabled: boolean;
  /** Current server-advertised module role, distinct from the project role. */
  access?: string;
  /** The module's pages with a navigation entry, in sidebar order. */
  nav: readonly Route[];
  /** Key of the module's first settings section; its sidebar group links there. */
  settingsSection?: string;
};

/** The project's attention items as the shell loaded them (§4.4). */
export type AttentionState = {
  data?: AttentionResponse;
  error?: unknown;
  loading: boolean;
};

export type ShellContextValue = {
  features?: Record<string, boolean>;
  navCounts?: NavigationCounts;
  refreshNavCounts?: () => void;
  table: RouteTable;
  /** Platform pages with a navigation entry, in sidebar order. */
  platformNav: readonly Route[];
  modules: readonly ShellModule[];
  /** Sections of the project home contributed by enabled modules. */
  homeSections: ReadonlyArray<{ moduleId: string; component: ComponentType }>;
  /** Only server-authorized placements are passed to this renderer lookup. */
  dashboardRenderer?: (id: string) => ComponentType | undefined;
  /** Project Home can supply capabilities resolved by its scoped UI providers. */
  homeWidgets?: (scopedFeatures: Record<string, boolean>) => readonly HomeWidget[];
  partnerOverview?: ComponentType<{
    partnerId: string;
    sections?: readonly ("identity" | "addresses" | "contacts")[];
  }>;
  partnerHistories?: PartnerHistoryPanels;
  salesOrderQuick?: ComponentType<SalesOrderQuickProps>;
  dispatchWorkspace?: ComponentType<DispatchWorkspaceProps>;
  deliveryShipmentWorkflow?: ComponentType<DeliveryShipmentProps>;
  salesArticleCreation?: ComponentType<SalesArticleCreationProps>;
  /** The URL of a page in the open project. */
  hrefOf: (key: string) => string;
  /**
   * The settings center address of a project settings section by its old tab
   * key (an old address the shell maps; an address it cannot map stays).
   */
  settingsHref: (key: string) => string;
  /**
   * The open project's settings center address of an area and below
   * ("ai", "budget" → /manage/p/<id>/ai/budget). Module files use it to name
   * their section: the platform cannot import a module, and a module cannot
   * import the center's route builder through the shell.
   */
  projectCenterHref: (area: string, ...rest: string[]) => string;
  /** The project's connections: its place in the center. */
  connectionsHref: () => string;
  /** An organization's settings: its place in the center. */
  organizationSettingsHref: (organizationId: string) => string;
  /**
   * An old settings address as its center address (attention links); when
   * absent, the identity.
   */
  centerLink?: (href: string) => string;
  /** Chat parts of the modules, in registry order (WP2.3). */
  chat: ReadonlyArray<ChatExtension & { access?: string }>;
  /** Inbox views of action request types, by type (WP2.3). */
  actionRequests: Readonly<Record<string, ActionRequestRenderer>>;
  /** The attention items, shared by the sidebar and the home (useAttention). */
  attention: AttentionState;
  /** Texts of attention items by kind: the platform's and every module's. */
  attentionRenderers: Readonly<Record<string, AttentionRenderer>>;
  /**
   * Settings sections of the modules, in registry order (WP2.3b), each with
   * its group set (the module's id unless the section names one).
   */
  settings: readonly SettingsSection[];
  /** Integration sections of the shown modules, each with its module's id. */
  integrations?: ReadonlyArray<IntegrationContribution & { moduleId: string }>;
  /** AI ceilings of the shown modules, each with its module's id. */
  aiCeilings?: ReadonlyArray<AiCeiling & { moduleId: string }>;
  /** Setup links of the modules for the settings overview (WP2.3b). */
  setupLinks: readonly ComponentType[];
  /** Connector providers and extra cards of the modules (WP2.3b). */
  connectors: {
    providers: readonly ConnectorProvider[];
    extras: readonly ComponentType[];
  };
  /** Drive page actions of the enabled modules (WebModule.drive). */
  drive?: {
    fileActions: readonly ComponentType<DriveFileActionProps>[];
    toolbar: readonly ComponentType<DriveToolbarProps>[];
  };
  /** Guided agent setups of the enabled modules, by template key. */
  agentSetups?: Readonly<Record<string, AgentSetup>>;
};

export const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell() {
  const value = useContext(ShellContext);
  if (!value) throw new Error("Shell required");
  return value;
}
