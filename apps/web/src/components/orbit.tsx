"use client";
import { DashboardLinks } from "@/platform/dashboard/runtime";
import { mediaQueries } from "@/platform/design-tokens/tokens.generated";
import { dashboardRuntimeHref } from "@/platform/dashboard/api";
import { dashboardRegistry } from "../../../../packages/studio/src/dashboard";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  CircleCheck,
  ChevronDown,
  Menu,
  X,
  Plus,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
  Building2,
  FolderOpen,
  ArrowUpRight,
} from "lucide-react";
import {
  post,
  useMutation,
  useResource,
  type Identity,
  type Project,
} from "@/lib/api";
import { translate, type Locale, type Text } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Alert, Button, Loading, Modal, Badge } from "./ui/primitives";
import {
  DataForm,
  str,
  type FormField,
  type FormValues,
} from "@/platform/ui/form";
import {
  WorkspaceContext,
  type WorkspaceContextValue,
} from "./workspace-context";
import { requestRecordNavigation } from "@/platform/ui/record-transition";
import { NotificationBell } from "./notification-bell";
import {
  availableHomeWidgets,
  knownModuleStates,
  waitsForModuleStates,
  type SettledModuleStates,
  moduleShown,
  defaultProject,
  homeSections,
  keptSuffix,
  locate,
  navOrder,
  pickerHref,
  projectHref,
  routeEnabled,
  rewriteLegacyHref,
  projectAwareHref,
  routeTable,
  moduleAiCeilings,
  moduleIntegrations,
  moduleSettings,
  navigationForFeatures,
  routesForFeatures,
  type Route,
} from "@/platform/shell/routes";
import {
  ShellContext,
  type ShellContextValue,
} from "@/platform/shell/shell-context";
import { StandaloneContext } from "@/platform/shell/standalone-context";
import {
  buildNavGroups,
  moduleSettingsHref,
  navEntryHref,
  withCenterEntry,
  withSettingsLinks,
  mobileCurrentKey,
  businessNavigation,
  businessBreadcrumbs,
  businessActiveKey,
  businessAreaOf,
  businessMobileEntries,
  localModuleNavigation,
  localActiveKey,
} from "@/platform/shell/nav-groups";
import { shellLinks } from "@/platform/shell/shell-links";
import { ModuleNavigation } from "@/platform/shell/module-navigation";
import { NavBadge } from "@/platform/shell/sidebar-nav";
import { useNavigationCounts } from "@/platform/shell/nav-counts";
import { useScrollTopOnNavigate } from "@/platform/shell/scroll-reset";
import { redirectScreen } from "@/platform/shell/redirect-screen";
import { OldAddressScreen } from "@/platform/shell/former-address";
import { moduleSettingsSection } from "@/platform/shell/settings-nav";
import {
  attentionRenderers,
  clearAttentionCache,
  navBadges,
  useAttentionLoad,
} from "@/platform/shell/attention";
import {
  clearSessionCache,
  useSessionResource,
} from "@/platform/shell/session";
import { signedQuery, signIn } from "@/platform/connect/oauth-flow";
import type { WebRegistry } from "@/platform/shell/types";
import { NotFound } from "@/platform/shell/not-found";
import { UserMenu } from "@/platform/shell/user-menu";
import {
  OrganizationPicker,
  ProjectPicker,
  projectFields,
} from "@/platform/shell/pickers";
import { agentPaths } from "@/platform/agents/api";
import { agentPlatformVisible } from "@/platform/agents/logic";
import { drivePaths, type DriveStatus } from "@/platform/drive/api";
import { driveFeature, type DriveFeature } from "@/platform/drive/feature";
import { OrganizationAgents } from "@/platform/agents/org-agents";
import { AssistantProvider } from "@/platform/assistant/assistant-provider";
import { AssistantLauncher } from "@/platform/assistant/assistant-bubble";
import type { AssistantLinks } from "@/platform/assistant/links";
import {
  centerState,
  manageTitleKey,
  useManagementCapabilities,
} from "@/platform/settings-center/capabilities";
import { ScopeView } from "@/platform/settings-center/scope-view";
import {
  capabilitiesWanted,
  centerLink,
  locationToDecide,
  mapOldAddress,
  mayBeOldAddress,
  moduleTabIndex,
  retryAction,
  redirectFor,
  shownFromStates,
  systemAdminOnlyFor,
  type OldAddress,
  type Redirect,
} from "@/platform/settings-center/redirects";
import { erpDashboard } from "../../../../packages/module-contracts/src/erp-navigation";
import {
  erpAreaId,
  isErpRoute,
  projectErpNavigation,
} from "@/platform/erp/navigation";
import {
  ErpBreadcrumbs,
  ErpNavigation,
  erpDrawerMedia,
  erpNavigationId,
  ErpRouteWorkspace,
  ErpSection,
  ErpSidebarNav,
  ErpSidebarResizeHandle,
  defaultErpSidebarWidth,
  readErpSidebarWidth,
  saveErpSidebarWidth,
} from "@/platform/erp/workspace";
import { ErpFavoritesMutationError } from "@/platform/erp/favorites";
import { PLATFORM_TAB_KEYS } from "@/platform/settings-center/sections/project";

const LAST_PROJECT = "orbit.project";
type ModuleStates = {
  features?: Record<string, boolean>;
  modules: Array<{ id: string; enabled: boolean; effectiveEnabled?: boolean; access?: string }>;
};

const lastProject = () => {
  try {
    return localStorage.getItem(LAST_PROJECT);
  } catch {
    return null;
  }
};

/**
 * The web shell (WP1.7): sign-in, organization and project pickers, and the
 * project pages from the route registry the composition root passes in. The
 * shell imports no module; it learns them from `registry`.
 */
export function Orbit({ registry }: { registry: WebRegistry }) {
  // Cached across the remount on every navigation (session.ts).
  const setup = useSessionResource<{
    configured: boolean;
    passwordReset?: boolean;
  }>("/setup");
  const identity = useSessionResource<Identity>(
    setup.data?.configured ? "/me" : null,
  );
  return (
    <OrbitSession
      key={identity.data?.user.id ?? "guest"}
      registry={registry}
      setup={setup}
      identity={identity}
    />
  );
}

function OrbitSession({
  registry,
  setup,
  identity,
}: {
  registry: WebRegistry;
  setup: ReturnType<
    typeof useSessionResource<{ configured: boolean; passwordReset?: boolean }>
  >;
  identity: ReturnType<typeof useSessionResource<Identity>>;
}) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const table = useMemo(() => routeTable(registry), [registry]);
  const place = locate(pathname, table);
  const [locale, setLocale] = useState<Locale>("en"),
    [localeLoaded, setLocaleLoaded] = useState(false),
    [menu, setMenu] = useState<"orbit" | "erp" | null>(null),
    [newProject, setNewProject] = useState(false),
    [createdProject, setCreatedProject] = useState(""),
    [revision, setRevision] = useState(0),
    [compact, setCompact] = useState(false);
  const [erpSidebarWidth, setErpSidebarWidth] = useState<number>(defaultErpSidebarWidth);
  const userId = identity.data?.user.id;
  useEffect(() => {
    if (userId) setErpSidebarWidth(readErpSidebarWidth(userId));
  }, [userId]);
  const menuTrigger = useRef<HTMLElement | null>(null);
  function openMenu(
    trigger: HTMLElement | null,
    kind: "orbit" | "erp" = "orbit",
  ) {
    menuTrigger.current = trigger;
    setMenu(kind);
  }
  function openErpNavigation() {
    if (matchMedia(erpDrawerMedia).matches) {
      const trigger = document.activeElement;
      openMenu(
        trigger instanceof HTMLElement && trigger !== document.body
          ? trigger
          : document.getElementById("erp-menu-toggle"),
        "erp",
      );
    } else {
      document.getElementById(erpNavigationId)?.querySelector("nav")?.focus();
    }
  }
  const t: Text = (key) => translate(locale, key);
  const mutation = useMutation(() => {
    setNewProject(false);
    identity.refresh();
  });
  const signout = useMutation(identity.refresh);
  // The settings center (/manage) is always there.
  // Only with a session: a signed-out visitor must not request anything.
  const manage = place.kind === "manage" && identity.data ? place.target : null;
  // An old settings address opens its place in the settings center. It is
  // read in render only once /me has loaded, so never on the server; a
  // legacy address counts as the project address it leads to.
  const legacyProjectId =
    place.kind === "legacy" && identity.data
      ? defaultProject(identity.data, lastProject())
      : null;
  // The location after the commit of the router's pathname: the render that
  // first sees a client navigation still finds the previous page's search
  // and hash in window.location (locationToDecide).
  // Keyed on the session as well, so it is recorded once /me has loaded.
  const [committed, setCommitted] = useState<OldAddress | null>(null);
  const committedKey = identity.data ? pathname : null;
  useEffect(() => {
    if (committedKey === null) return;
    setCommitted({
      pathname: committedKey,
      search: window.location.search,
      hash: window.location.hash,
    });
  }, [committedKey]);
  const location =
    identity.data && typeof window !== "undefined"
      ? locationToDecide(
          pathname,
          {
            pathname: window.location.pathname,
            search: window.location.search,
            hash: window.location.hash,
          },
          committed,
        )
      : null;
  const addressPath =
    place.kind !== "legacy"
      ? pathname
      : legacyProjectId
        ? projectHref(legacyProjectId, place.route)
        : null;
  const oldAddress: OldAddress | null =
    location && location !== "wait" && addressPath
      ? { pathname: addressPath, ...location }
      : null;
  // Until the commit, a path the table may map waits; a center page or any
  // other path cannot map with any search, so it renders at once.
  const locationWaits =
    location === "wait" &&
    place.kind !== "manage" &&
    addressPath !== null &&
    mayBeOldAddress(addressPath);
  const settingsTabs = useMemo(
    () => moduleTabIndex(registry.modules),
    [registry],
  );
  // A system administrator who does not own an organization manages it on
  // its system page (P54-D4); for the redirect and for links alike.
  const member = identity.data;
  const systemAdminOnly = useMemo(
    () =>
      member ? systemAdminOnlyFor(member) : (_organizationId: string) => false,
    [member],
  );
  const mapContext = {
    table,
    tabs: settingsTabs,
    platformKeys: PLATFORM_TAB_KEYS,
    systemAdminOnly,
  };
  const projectId =
    place.kind === "view" || place.kind === "notFound"
      ? place.projectId
      : manage?.scope?.kind === "project"
        ? manage.scope.projectId
        : undefined;
  const project = projectId
    ? identity.data?.projects.find((p) => p.id === projectId)
    : undefined;
  // A project the cached identity does not list may have been added since
  // (in another tab, by an invitation): ask the server before "not found".
  const unlisted = Boolean(
    projectId && identity.data && !project && identity.cached,
  );
  const refreshIdentity = identity.refresh;
  useEffect(() => {
    if (unlisted) refreshIdentity();
  }, [unlisted, refreshIdentity]);
  // Mapped before the module states are known: whether it maps, and every
  // result but "wait", do not depend on them (pinned in redirects.test.tsx).
  // An old address of a project the member does not have keeps the shell's
  // own answer for an unknown project (not found, or the loading screen of
  // a project just created); no old page renders there either.
  const firstMapping =
    oldAddress && !(place.kind === "view" && !project)
      ? mapOldAddress(oldAddress, { ...mapContext, moduleShown: () => null })
      : null;
  // Refetched with the workspace revision, so a module switch shows at once.
  // A legacy address on its way to the center needs the states of the
  // project it leads to (a moved settings key depends on them).
  const statesProjectId =
    project?.id ??
    (firstMapping !== null || locationWaits ? legacyProjectId : null) ??
    undefined;
  const statesPath = statesProjectId
    ? `/projects/${encodeURIComponent(statesProjectId)}/modules?revision=${revision}`
    : null;
  const moduleStates = useResource<ModuleStates>(statesPath);
  const currentModuleStates =
    moduleStates.path === statesPath ? moduleStates.data : null;
  const currentModuleError =
    moduleStates.errorPath === statesPath ? moduleStates.error : null;
  // Whether the last address the shell knew needed the capabilities.
  // /me confirms the profile. Apps or the personal assistant can still expose
  // account settings on installations where the profile itself is disabled.
  const capsNeeded = manage !== null || firstMapping !== null ||
    Boolean(project && !identity.data?.account);
  const [capsBefore, setCapsBefore] = useState(false);
  const capsBeforeKey = identity.data && !locationWaits ? capsNeeded : null;
  useEffect(() => {
    if (capsBeforeKey !== null) setCapsBefore(capsBeforeKey);
  }, [capsBeforeKey]);
  const caps = useManagementCapabilities(
    capabilitiesWanted({
      signedIn: Boolean(identity.data),
      needed: capsNeeded,
      locationWaits,
      before: capsBefore,
    }),
  );
  // An expired session also loads the identity again, so the shell shows the
  // sign-in instead of failing on every retry.
  const retryCapabilities = () => {
    if (retryAction(caps.error) === "identity") identity.refresh();
    caps.refresh();
  };
  const center =
    place.kind === "manage"
      ? centerState({
          target: place.target,
          caps: caps.data,
          loading: caps.loading,
          error: caps.error,
          lastProjectId: lastProject(),
        })
      : null;
  // The last settled load per project (null states: it failed), kept while a
  // refresh refetches them.
  const [lastStates, setLastStates] =
    useState<SettledModuleStates<ModuleStates> | null>(null);
  useEffect(() => {
    if (!project) return;
    if (currentModuleStates)
      setLastStates({ projectId: project.id, states: currentModuleStates });
    else if (currentModuleError)
      // A failure after a success keeps the states that loaded.
      setLastStates((last) =>
        last?.projectId === project.id && last.states
          ? last
          : { projectId: project.id, states: null },
      );
  }, [project?.id, currentModuleStates, currentModuleError]);
  const knownStates = knownModuleStates(
    currentModuleStates,
    lastStates,
    project?.id,
  );
  // The redirect's own record of the last settled module states, tagged with
  // the project whose path they were loaded for: on a project switch the
  // resource still holds the previous project's answer for a render, and
  // lastStates may record it, which must not decide a redirect.
  const statesNow: SettledModuleStates<ModuleStates> | null = !statesProjectId
    ? null
    : moduleStates.path === statesPath && moduleStates.data
      ? { projectId: statesProjectId, states: moduleStates.data }
      : moduleStates.error && moduleStates.errorPath === statesPath
        ? { projectId: statesProjectId, states: null }
        : null;
  const [statesSettled, setStatesSettled] =
    useState<SettledModuleStates<ModuleStates> | null>(null);
  useEffect(() => {
    if (statesNow) setStatesSettled(statesNow);
    // `statesNow` is rebuilt every render; its fields identify it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statesNow?.projectId, statesNow?.states]);
  const redirect: Redirect = locationWaits
    ? { kind: "wait" }
    : redirectFor(
        firstMapping === "wait" && oldAddress
          ? mapOldAddress(oldAddress, {
              ...mapContext,
              moduleShown: shownFromStates(
                registry.modules,
                {
                  projectId: statesProjectId,
                  settled: statesNow ?? statesSettled,
                },
                false,
              ),
            })
          : firstMapping,
        // An error from an earlier request (before this one was enabled or
        // while it loads) is not this request's answer.
        { caps: caps.failed ? undefined : caps.data },
      );
  const redirectKey = redirect.kind === "go" ? redirect.href : redirect.kind;
  // Links: an old settings address renders as its center address. A moved
  // key is decided only by the settled module states of the
  // project the shell loads them for; any other project, or states not yet
  // settled, keep the old address, and the redirect decides on arrival.
  const centerMap = useMemo((): ((href: string) => string) => {
    const ctx = {
      table,
      tabs: settingsTabs,
      platformKeys: PLATFORM_TAB_KEYS,
      systemAdminOnly,
      moduleShown: shownFromStates(
        registry.modules,
        { projectId: statesProjectId, settled: statesSettled },
        null,
      ),
    };
    return (href) => centerLink(href, ctx);
  }, [
    table,
    settingsTabs,
    registry,
    statesProjectId,
    statesSettled,
    systemAdminOnly,
  ]);
  // The agents entry (ADR 0021, WP1.8): owners and editors only, and only
  // while the agents API answers (it is 404 with ORBIT_AGENT_PLATFORM off).
  const memberRole = project
    ? project.role ||
      identity.data?.workspaces.find((w) => w.id === project.workspaceId)
        ?.role ||
      "viewer"
    : undefined;
  const agentsPath =
    project && (memberRole === "owner" || memberRole === "editor")
      ? agentPaths.templates(project.id)
      : null;
  const agentsProbe = useResource<unknown>(agentsPath);
  const agentPlatform = Boolean(
    agentsPath &&
    agentsProbe.path === agentsPath &&
    agentPlatformVisible(memberRole, agentsProbe),
  );
  // The Google Drive page (design 2026-11-05 §5.2): listed while the project
  // has a Drive folder. The status is read from Orbit, not from Google.
  // It reloads with the workspace revision, like the module states.
  const drivePath = project
    ? `${drivePaths(project.id).status}?revision=${revision}`
    : null;
  const driveStatus = useResource<DriveStatus>(drivePath);
  const [driveKnown, setDriveKnown] = useState<DriveFeature>(null);
  const drive = project
    ? driveFeature(
        driveStatus.errorPath === drivePath ? null : driveKnown,
        project.id,
        driveStatus.path === drivePath ? driveStatus.data : null,
      )
    : null;
  // Kept in state so a reload keeps it (render-time update, converges at once).
  if (
    drive?.projectId !== driveKnown?.projectId ||
    drive?.enabled !== driveKnown?.enabled
  )
    setDriveKnown(drive);
  const googleDrive = drive?.enabled === true;
  // Shared by the sidebar badges and the home page (§4.4), through a 30 s
  // cache that outlives the remount on navigation (ruling R15).
  const attention = useAttentionLoad(
    identity.data?.user.id,
    project?.id,
    revision,
    pathname,
  );
  // Responses are filtered for the member: none survives a signed-out state.
  const signedOut =
    identity.error?.status === 401 ||
    (!identity.loading && !identity.data && !identity.error);
  useEffect(() => {
    if (signedOut) clearAttentionCache();
  }, [signedOut]);
  const renderers = useMemo(() => attentionRenderers(registry), [registry]);
  // Card links of the personal assistant open in the card's project (WP3.8).
  const projectsOfMember = identity.data?.projects;
  const assistantLinks = useMemo(
    (): AssistantLinks => ({
      hrefFor: (id, href) => projectAwareHref(table, id, href, centerMap),
      projectName: (id) => projectsOfMember?.find((p) => p.id === id)?.name,
    }),
    [table, projectsOfMember, centerMap],
  );
  useEffect(() => {
    try {
      const lang = localStorage.getItem("orbit.locale");
      if (lang === "de" || lang === "en") setLocale(lang);
    } catch {
      /* Defaults apply without storage. */
    }
    setLocaleLoaded(true);
    try {
      setCompact(localStorage.getItem("orbit.nav.compact.v2") === "true");
    } catch {
      /* Optional display preference. */
    }
  }, []);
  // A language saved in the account (ADR 0013) wins over this browser's.
  const accountLocale = identity.data?.user.locale;
  useEffect(() => {
    if (localeLoaded && (accountLocale === "de" || accountLocale === "en"))
      setLocale(accountLocale);
  }, [localeLoaded, accountLocale]);
  useEffect(() => {
    document.documentElement.lang = locale;
    // Not before the stored choice is read, or the default would replace it.
    if (!localeLoaded) return;
    try {
      localStorage.setItem("orbit.locale", locale);
    } catch {
      /* Defaults apply without storage. */
    }
  }, [locale, localeLoaded]);
  useEffect(() => {
    setMenu(null);
  }, [pathname]);
  useScrollTopOnNavigate(pathname);
  useEffect(() => {
    if (!project) return;
    try {
      localStorage.setItem(LAST_PROJECT, project.id);
    } catch {
      /* The start page then falls back to the pickers. */
    }
  }, [project]);
  // Start page, legacy paths and module roots lead to a project page.
  useEffect(() => {
    const me = identity.data;
    if (!me) return;
    // An old settings address (a legacy one after its project is chosen)
    // goes to the center in one step.
    if (redirect.kind === "wait") return;
    if (redirect.kind === "go") {
      router.replace(redirect.href);
      return;
    }
    // The address says why it does not lead on; a legacy one stays put.
    if (redirect.kind === "closed" || redirect.kind === "failed") return;
    if (place.kind === "redirect") {
      const suffix = keptSuffix(window.location.search, window.location.hash);
      const rewritten = rewriteLegacyHref(
        table,
        place.projectId,
        pathname + suffix,
      );
      router.replace(
        rewritten !== pathname + suffix
          ? rewritten
          : projectHref(place.projectId, place.route) + suffix,
      );
    }
    if (place.kind !== "start" && place.kind !== "legacy") return;
    const id = defaultProject(me, lastProject());
    const home = table.routes.find((r) => !r.segments.length)!;
    router.replace(
      !id
        ? pickerHref(me)
        : place.kind === "start"
          ? projectHref(id, home)
          : projectHref(id, place.route) +
            keptSuffix(window.location.search, window.location.hash),
    );
    // `place` is derived from the pathname; `redirectKey` stands for `redirect`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity.data, pathname, table, redirectKey]);
  // A bare /manage leads to the scope `centerState` picks.
  const centerRedirect = center?.kind === "redirect" ? center.href : null;
  useEffect(() => {
    if (centerRedirect) router.replace(centerRedirect);
  }, [centerRedirect, router]);
  useEffect(() => {
    if (!menu) return;
    const previous = menuTrigger.current;
    const sidebar = document.getElementById(
      menu === "erp" ? erpNavigationId : "workspace-navigation",
    );
    const focusable = () =>
      Array.from(
        sidebar?.querySelectorAll<HTMLElement>(
          "a[href],button:not([disabled]),select:not([disabled])",
        ) || [],
      ).filter((node) => node.getClientRects().length > 0);
    focusable()[0]?.focus();
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handle(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        setMenu(null);
        return;
      }
      if (e.key === "Tab") {
        const nodes = focusable();
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", handle);
    const drawerMedia = matchMedia(
      menu === "erp" ? erpDrawerMedia : mediaQueries["orbit-shell-mobile"],
    );
    const closeOnDesktop = () => {
      if (!drawerMedia.matches && (menu === "erp" || !sidebar?.closest(".erp-shell"))) {
        setMenu(null);
      }
    };
    drawerMedia.addEventListener("change", closeOnDesktop);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener("keydown", handle);
      drawerMedia.removeEventListener("change", closeOnDesktop);
      if (previous?.getClientRects().length) previous.focus({ preventScroll: true });
    };
  }, [menu]);
  const base = useMemo((): Omit<ShellContextValue, "attention"> | null => {
    if (!project) return null;
    const states = currentModuleError ? undefined : knownStates?.modules;
    // Build navigation only from the current member’s server-confirmed availability.
    // A module the member has no access to (WP4.5) is hidden like a disabled one.
    // So is one whose `minAccess` the member's access does not reach.
    const enabled = (id: string) => {
      const module = registry.modules.find((m) => m.id === id);
      return (
        Boolean(states) &&
        moduleShown(states, id, module?.optIn === true, module?.minAccess)
      );
    };
    const features: Record<string, boolean> = {
      ...(currentModuleError ? {} : knownStates?.features),
      agentPlatform,
      googleDrive,
      appDecisions:
        memberRole === "owner" ||
        memberRole === "editor" ||
        Boolean(states?.some((state) => state.access === "editor")),
    };
    const nav = navOrder(navigationForFeatures(table.routes, features));
    const active = registry.modules.filter((m) => enabled(m.id));
    const hrefOf = (key: string) => {
      const route = table.routes.find((r) => r.key === key);
      if (route) return projectHref(project.id, route);
      const dashboard = dashboardRegistry.find(({ routeKey }) => routeKey === key);
      return dashboard ? dashboardRuntimeHref(project.id, dashboard.id) : "/";
    };
    const dashboardRenderers = new Map([
      ...(registry.homeWidgets ?? []),
      ...registry.modules.flatMap((module) => module.homeWidgets ?? []),
    ].map(({ id, component }) => [id, component]));
    return {
      features,
      table: {
        ...table,
        routes: routesForFeatures(table.routes, features),
      },
      platformNav: nav.filter((r) => !r.moduleId && routeEnabled(r, enabled)),
      modules: registry.modules.map((m) => ({
        id: m.id,
        displayName: m.displayName,
        description: m.description,
        groupOrder: m.groupOrder,
        enabled: enabled(m.id),
        access: states?.find((state) => state.id === m.id)?.access,
        nav: nav.filter((r) => r.moduleId === m.id),
        settingsSection: moduleSettingsSection(m.id, m.settings ?? [], {
          moduleRole: states?.find((state) => state.id === m.id)?.access,
          projectRole: memberRole,
        }),
      })),
      homeSections: homeSections(registry.modules, enabled),
      dashboardRenderer: (id) => dashboardRenderers.get(id),
      partnerOverview: active.find((module) => module.partnerOverview)?.partnerOverview,
      partnerHistories: registry.partnerHistories,
      salesOrderQuick: registry.salesOrderQuick,
      dispatchWorkspace: registry.dispatchWorkspace,
      deliveryShipmentWorkflow: registry.deliveryShipmentWorkflow,
      salesArticleCreation: registry.salesArticleCreation,
      homeWidgets:
        features.homeWidgets === true
          ? (scopedFeatures) =>
              availableHomeWidgets(registry, states ?? [], {
                ...features,
                ...scopedFeatures,
              })
          : undefined,
      hrefOf,
      ...shellLinks({
        hrefOf,
        projectId: project.id,
        map: centerMap,
      }),
      // Contributions of enabled modules only (WP2.4).
      chat: active.flatMap((m) =>
        m.chat
          ? [
              {
                ...m.chat,
                access: states?.find((state) => state.id === m.id)?.access,
              },
            ]
          : [],
      ),
      actionRequests: Object.assign(
        {},
        ...active.map((m) => m.actionRequests ?? {}),
      ),
      attentionRenderers: renderers,
      // Each module's sections join its group of the settings list (§5.4).
      settings: moduleSettings(registry.modules, enabled),
      integrations: moduleIntegrations(registry.modules, enabled, features),
      aiCeilings: moduleAiCeilings(registry.modules, enabled),
      setupLinks: active.flatMap((m) => m.setupLinks ?? []),
      connectors: {
        providers: active.flatMap((m) => m.connectors?.providers ?? []),
        extras: active.flatMap((m) => m.connectors?.extras ?? []),
      },
      drive: {
        fileActions: active.flatMap((m) => m.drive?.fileActions ?? []),
        toolbar: active.flatMap((m) => m.drive?.toolbar ?? []),
      },
      agentSetups: Object.assign({}, ...active.map((m) => m.agentSetups ?? {})),
    };
  }, [
    project,
    currentModuleError,
    knownStates,
    registry,
    table,
    renderers,
    agentPlatform,
    googleDrive,
    memberRole,
    centerMap,
  ]);
  const countRoutes = useMemo(
    () =>
      base
        ? [
            ...base.platformNav,
            ...base.modules
              .filter((module) => module.enabled)
              .flatMap((module) => module.nav),
          ].filter((route) => route.nav?.count)
        : [],
    [base],
  );
  const { navCounts, refreshNavCounts } = useNavigationCounts(
    identity.data?.user.id,
    project?.id,
    countRoutes,
  );
  const shell = useMemo(
    (): ShellContextValue | null =>
      base && { ...base, attention, navCounts, refreshNavCounts },
    [base, attention, navCounts, refreshNavCounts],
  );
  const navigation = useMemo(() => {
    if (!base || !project) return null;
    return projectErpNavigation(
      businessNavigation(
        withCenterEntry(
          withSettingsLinks(
            buildNavGroups(base.table.routes, base.modules),
            base.modules,
            moduleSettingsHref({
              projectId: project.id,
              platformKeys: PLATFORM_TAB_KEYS,
            }),
          ),
        ),
      ),
    );
  }, [base, project]);
  const activeRoute =
    place.kind === "view"
      ? (base?.table.routes.find((r) => r.key === place.route.key) ??
        place.route)
      : null;
  const trail =
    activeRoute && navigation
      ? businessBreadcrumbs(
          navigation,
          activeRoute,
          base?.table ?? table,
          locale,
        )
      : [];
  const pageTrail = trail.join(" / ");
  const manageTitle = manageTitleKey(center?.kind ?? null);
  useEffect(() => {
    if (project && isErpRoute(activeRoute)) return;
    const page = manageTitle
      ? t(manageTitle)
      : place.kind === "organizations"
        ? t("chooseOrganization")
        : place.kind === "organizationAgents"
          ? locale === "de"
            ? "Agenten"
            : "Agents"
          : place.kind === "organization"
            ? t("chooseProject")
            : projectId && !project
              ? t("projectNotFound")
              : place.kind === "view"
                ? pageTrail
                : place.kind === "standalone"
                  ? place.view.title[locale]
                  : place.kind === "notFound"
                    ? t("notFound")
                    : null;
    document.title = [page, project?.name, "EDS Orbit"]
      .filter(Boolean)
      .join(" · ");
    // `manageTitle` too: a directly loaded /manage page learns its scope when
    // the capabilities arrive (loading → scope or not found); it is null on
    // every other place, so it never changes there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, project?.name, locale, pageTrail, manageTitle]);
  async function createProject(v: FormValues, workspaceId?: string) {
    const result = await mutation.run(() =>
      post<Project>("/projects", {
        name: str(v, "name"),
        timezone: str(v, "timezone"),
        language: str(v, "language"),
        ...(workspaceId ? { workspaceId } : {}),
      }),
    );
    if (result) {
      setCreatedProject(result.id);
      router.push(result.setupPath ?? `/p/${encodeURIComponent(result.id)}`);
    }
  }
  const languageControl = (
    <div className="language-control" aria-label="Interface language">
      <button
        lang="en"
        aria-pressed={locale === "en"}
        onClick={() => setLocale("en")}
      >
        EN
      </button>
      <button
        lang="de"
        aria-pressed={locale === "de"}
        onClick={() => setLocale("de")}
      >
        DE
      </button>
    </div>
  );
  const standalone = place.kind === "standalone" ? place.view : null;
  // Pages that must work whatever the state of the session, such as the error
  // page an OAuth client's refused request ends at.
  if (standalone?.session === "none")
    return (
      <StandaloneContext.Provider
        value={{ locale, t, identity: null, setLocale }}
      >
        <div className="standalone-page">
          <header>
            <Brand />
            <div className="topbar-actions">{languageControl}</div>
          </header>
          <main id="main" className="standalone-main">
            {standalone.component && <standalone.component />}
          </main>
        </div>
      </StandaloneContext.Provider>
    );
  if (setup.loading || (setup.data?.configured && identity.loading))
    return (
      <div className="boot">
        <Brand />
        <Loading label={t("loading")} />
      </div>
    );
  if (setup.error)
    return (
      <div className="boot">
        <Brand />
        <Alert kind="error">{setup.error.message}</Alert>
        <Button onClick={setup.refresh}>{t("retry")}</Button>
      </div>
    );
  if (
    !setup.data?.configured ||
    identity.error?.status === 401 ||
    (!identity.data && !identity.error)
  )
    return (
      <Authentication
        setup={!setup.data?.configured}
        passwordReset={Boolean(setup.data?.passwordReset)}
        oauthLogin={Boolean(standalone?.oauthLogin)}
        locale={locale}
        setLocale={setLocale}
        onDone={() => {
          setup.refresh();
          identity.refresh();
        }}
      />
    );
  if (identity.error || !identity.data)
    return (
      <div className="boot">
        <Alert kind="error">
          {identity.error?.message || "Unable to load your identity."}
        </Alert>
        <Button onClick={identity.refresh}>{t("retry")}</Button>
      </div>
    );
  const me = identity.data;
  const signOut = () =>
    requestRecordNavigation(() => {
      void signout.run(async () => {
        await post("/auth/sign-out", {});
        clearAttentionCache();
        clearSessionCache();
      });
    }, "workspace-exit");
  const signoutButton = (
    <button
      className="signout"
      type="button"
      aria-label={t("signOut")}
      title={t("signOut")}
      disabled={signout.pending}
      onClick={signOut}
    >
      <LogOut aria-hidden="true" />
      <span>{t("signOut")}</span>
    </button>
  );
  const userMenu = (role?: string) => (
    <UserMenu
      identity={me}
      role={role}
      t={t}
      signingOut={signout.pending}
      onSignOut={signOut}
    />
  );
  // The personal assistant (ADR 0022, WP3.8) around every authenticated page:
  // the same element at the root of the project shell and of `frame`, so its
  // state and a running reply survive navigation between them, and outside
  // the keyed workspace <div>, so they survive project switches. Its
  // organization: the open project's or organization's, else the last
  // project's, else the server's default.
  const assistantWorkspace =
    project?.workspaceId ??
    ("organizationId" in place ? place.organizationId : undefined) ??
    me.projects.find((p) => p.id === lastProject())?.workspaceId;
  const withAssistant = (tree: ReactNode, aboveNav = false) => (
    <AssistantProvider
      identity={me}
      locale={locale}
      pathname={pathname}
      routeProjectId={project?.id}
      workspaceId={assistantWorkspace}
      links={assistantLinks}
      aboveNav={aboveNav}
    >
      {tree}
    </AssistantProvider>
  );
  // Pages outside a project: pickers, the settings center and unknown
  // addresses. `framed` is the page without the assistant around it.
  const framed = (children: ReactNode) => (
    <div className="standalone-page">
      <header>
        <Brand />
        <div className="topbar-actions">
          {languageControl}
          <AssistantLauncher />
          {userMenu()}
        </div>
      </header>
      <main id="main" className="standalone-main">
        {signout.error && <Alert kind="error">{signout.error}</Alert>}
        {children}
      </main>
    </div>
  );
  const frame = (children: ReactNode) => withAssistant(framed(children));
  // The workspace of a project page, shared with the project scope of the
  // settings center so both give module code the same context.
  const workspaceValue = (
    open: Project,
    canEdit: boolean,
    isOwner: boolean,
  ): WorkspaceContextValue => ({
    project: open,
    identity: me,
    locale,
    t,
    canEdit: canEdit && !open.archivedAt,
    isOwner,
    revision,
    refresh: () => setRevision((n) => n + 1),
    href: (path) => centerMap(rewriteLegacyHref(table, open.id, path)),
  });
  // An old settings address never renders its old page (P54-D3): it waits,
  // goes to the settings center, or says why not. These screens sit inside
  // withAssistant, the root of every page, so the assistant keeps its state
  // across them.
  const redirecting = redirectScreen(
    redirect.kind,
    withAssistant,
    <div className="boot">
      <Brand />
      <Loading label={t("loading")} />
    </div>,
    (kind) =>
      framed(
        <OldAddressScreen
          kind={kind}
          locale={locale}
          onRetry={retryCapabilities}
        />,
      ),
  );
  if (redirecting) return redirecting;
  // The old settings places are decided by the redirect alone (above); they
  // reach this point only if it had nothing to decide, and then show no page.
  if (
    place.kind === "admin" ||
    place.kind === "organizationSettings" ||
    (standalone && !standalone.component)
  )
    return frame(<NotFound t={t} project={false} />);
  if (standalone)
    return frame(
      <StandaloneContext.Provider
        value={{
          locale,
          t,
          identity: me,
          setLocale,
          refreshIdentity: identity.refresh,
        }}
      >
        {standalone.component && <standalone.component />}
      </StandaloneContext.Provider>,
    );
  // The agents of all projects (ADR 0021); the summary API lists only
  // projects the member may read agents in.
  if (place.kind === "organizationAgents")
    return me.workspaces.some((w) => w.id === place.organizationId)
      ? frame(
          <>
            <Link
              className="back-link"
              href={`/o/${encodeURIComponent(place.organizationId)}`}
            >
              ← {t("chooseProject")}
            </Link>
            <OrganizationAgents
              organizationId={place.organizationId}
              locale={locale}
            />
          </>,
        )
      : frame(<NotFound t={t} project={false} />);
  if (
    place.kind === "start" ||
    place.kind === "legacy" ||
    place.kind === "redirect" ||
    (projectId && !project && projectId === createdProject) ||
    unlisted
  )
    return withAssistant(
      <div className="boot">
        <Brand />
        <Loading label={t("loading")} />
      </div>,
    );
  // The settings center.
  if (place.kind === "manage" && center) {
    if (center.kind === "notFound")
      return frame(<NotFound t={t} project={false} />);
    if (center.kind === "loading" || center.kind === "redirect")
      return withAssistant(
        <div className="boot">
          <Brand />
          <Loading label={t("loading")} />
        </div>,
      );
    if (center.kind === "error")
      return frame(
        <>
          <Alert kind="error">{center.message}</Alert>
          <Button onClick={retryCapabilities}>{t("retry")}</Button>
        </>,
      );
    if (!caps.data) return frame(<NotFound t={t} project={false} />);
    const view = (
      <ScopeView
        scope={center.scope}
        capabilities={center.capabilities}
        name={center.name}
        target={place.target}
        caps={caps.data}
        identity={me}
        locale={locale}
        navigate={(href) => router.push(href)}
      />
    );
    const standaloneValue = {
      locale,
      t,
      identity: me,
      setLocale,
      refreshIdentity: identity.refresh,
    };
    if (center.scope.kind !== "project")
      return frame(
        <StandaloneContext.Provider value={standaloneValue}>
          {view}
        </StandaloneContext.Provider>,
      );
    // The project scope gives module sections the context of a project page:
    // the role is the project role, as no module page is open.
    if (!project || !shell) return frame(<NotFound t={t} project={false} />);
    const scopeRole =
      project.role ||
      me.workspaces.find((w) => w.id === project.workspaceId)?.role ||
      "viewer";
    return frame(
      <StandaloneContext.Provider value={standaloneValue}>
        <ShellContext.Provider value={shell}>
          <WorkspaceContext.Provider
            value={workspaceValue(
              project,
              scopeRole === "editor" || scopeRole === "owner",
              scopeRole === "owner",
            )}
          >
            {/* Remounts when modules switch: module sections bring hooks. */}
            <div
              key={`${project.id}:manage:${shell.modules
                .filter((m) => m.enabled)
                .map((m) => m.id)
                .join(",")}`}
            >
              {waitsForModuleStates(
                currentModuleStates,
                currentModuleError,
                lastStates,
                project.id,
              ) ? (
                <Loading label={t("loading")} />
              ) : (
                view
              )}
            </div>
          </WorkspaceContext.Provider>
        </ShellContext.Provider>
      </StandaloneContext.Provider>,
    );
  }
  if (place.kind === "organizations")
    return frame(<OrganizationPicker identity={me} t={t} />);
  if (place.kind === "organization")
    return frame(
      <ProjectPicker
        identity={me}
        organizationId={place.organizationId}
        t={t}
        locale={locale}
        create={{
          onSubmit: createProject,
          pending: mutation.pending,
          error: mutation.error,
        }}
      />,
    );
  if (!project || !shell || !navigation)
    return frame(<NotFound t={t} project={Boolean(projectId)} />);
  const route: Route | null =
    place.kind === "view"
      ? (shell.table.routes.find((r) => r.key === place.route.key) ??
        place.route)
      : null;
  const projectRole =
    project.role ||
    me.workspaces.find((w) => w.id === project.workspaceId)?.role ||
    "viewer";
  const moduleRole = shell.modules.find(
    (module) => module.id === (route?.moduleId ?? route?.requiresModule),
  )?.access;
  const role = moduleRole ?? projectRole;
  const isOwner = role === "owner",
    canEdit = role === "editor" || role === "owner";
  const organization = me.workspaces.find((w) => w.id === project.workspaceId);
  // A page of a module, or a platform page that needs one (WP2.4).
  const isOn = (id: string) =>
    Boolean(shell.modules.find((m) => m.id === id)?.enabled);
  const moduleOff = Boolean(route && !routeEnabled(route, isOn));
  // An enabled module the member cannot use shows the access notice.
  const noAccess = (() => {
    const id = route?.moduleId ?? route?.requiresModule;
    const states = knownStates?.modules;
    const state = states?.find((entry) => entry.id === id);
    if (state?.enabled && state.access === "none") return true;
    const module = registry.modules.find((m) => m.id === id);
    if (!id || !module?.minAccess) return false;
    return (
      moduleShown(states, id, module.optIn === true) &&
      !moduleShown(states, id, module.optIn === true, module.minAccess)
    );
  })();
  const navGroups = navigation.groups;
  const erpPage = isErpRoute(route);
  const orbitMenu = menu === "orbit";
  const erpMenu = menu === "erp";
  const activeEntry = erpPage ? erpDashboard.routeKey : businessActiveKey(navigation, route);
  const orbitSwitchLabel = locale === "de" ? "Orbit-Bereich wechseln" : "Switch Orbit area";
  const erpMenuLabel = locale === "de" ? "ERP-Menü" : "ERP menu";
  const mobileBar = businessMobileEntries(navigation);
  const mobileCurrent = mobileCurrentKey(mobileBar, route);
  const badges = navBadges(attention);
  const localGroup = localModuleNavigation(navigation.localModules, route);
  const localActive = localActiveKey(localGroup, route);
  const compactLabel = compact
    ? locale === "de"
      ? "Seitenleiste erweitern"
      : "Expand sidebar"
    : locale === "de"
      ? "Seitenleiste verkleinern"
      : "Compact sidebar";
  const accountLabel =
    locale === "de"
      ? "Konto & persönliche Einstellungen"
      : "Account & personal settings";
  const homeHref = shell.hrefOf("home");
  function changeProject(id: string) {
    requestRecordNavigation(() => {
      router.push(
        projectHref(id, route ?? table.routes.find((r) => !r.segments.length)!),
      );
    }, "workspace-exit");
  }
  const multipleOrganizations = me.workspaces.length > 1;
  const organizationLinkLabel = multipleOrganizations
    ? `${organization?.name ?? t("organization")} · ${t("switchOrganization")}`
    : t("projects");
  const activeProjects = me.projects.filter((p) => !p.archivedAt);
  const projectOption = (p: Project) => (
    <option key={p.id} value={p.id}>
      {p.name}
    </option>
  );
  const projectOptions = multipleOrganizations
    ? me.workspaces.map((w) => {
        const projects = activeProjects.filter((p) => p.workspaceId === w.id);
        return projects.length ? (
          <optgroup key={w.id} label={w.name}>
            {projects.map(projectOption)}
          </optgroup>
        ) : null;
      })
    : activeProjects.map(projectOption);
  const switcherValue = project.archivedAt ? "" : project.id;
  const switcherPlaceholder = project.archivedAt ? (
    <option value="" disabled>
      {t("chooseProject")}
    </option>
  ) : null;
  const label = (r: Route) => r.nav?.label[locale] ?? r.key;
  const content = route?.component ? <>
    {!erpPage && route.moduleId && route.path === "" && <DashboardLinks source={route.moduleId} />}
    <route.component />
  </> : null;
  const availabilityRevision = JSON.stringify([
    revision,
    shell.modules.map(({ id, enabled, access }) => [id, enabled, access]),
  ]);
  const ProjectContext = registry.projectContext;
  const projectShell = (children: ReactNode) => (
    <ShellContext.Provider value={shell}>
      <WorkspaceContext.Provider
        value={workspaceValue(project, canEdit, isOwner)}
      >
        <ErpSection
          route={route}
          enabled={Boolean(knownStates) && !currentModuleError}
          availabilityRevision={availabilityRevision}
          openNavigation={openErpNavigation}
        >
          {ProjectContext ? (
            <ProjectContext key={`${me.user.id}:${project.workspaceId}:${project.id}`}>
              {children}
            </ProjectContext>
          ) : children}
        </ErpSection>
      </WorkspaceContext.Provider>
    </ShellContext.Provider>
  );
  return withAssistant(
    projectShell(
      <div
        className={cn("orbit", erpPage ? "erp-shell" : compact && "sidebar-layout-compact")}
        style={
          erpPage
            ? ({ "--erp-sidebar-width": `${erpSidebarWidth}px` } as CSSProperties)
            : undefined
        }
      >
        <a href="#main" className="skip-link" inert={Boolean(menu) || undefined}>
          Skip to content
        </a>
        {menu && (
          <button
            className={cn("nav-scrim", erpMenu && "erp-nav-scrim")}
            aria-label={t("close")}
            tabIndex={-1}
            onClick={() => setMenu(null)}
          />
        )}
        <aside
          id="workspace-navigation"
          className={cn(
            "sidebar",
            !erpPage && compact && "sidebar-compact",
            orbitMenu && "sidebar-open",
          )}
          role={orbitMenu ? "dialog" : undefined}
          aria-modal={orbitMenu || undefined}
          aria-label={
            orbitMenu ? (erpPage ? orbitSwitchLabel : "Workspace navigation") : undefined
          }
          // A link to a section of the page that is already open changes only
          // the search, which the pathname effect does not see: close the
          // drawer on any link click inside it.
          onClick={(event) => {
            if ((event.target as Element).closest("a[href]")) setMenu(null);
          }}
        >
          <div className="brand-row">
            <Brand />
            <Button
              className="sidebar-size-toggle"
              size="icon"
              variant="ghost"
              aria-label={compactLabel}
              title={compactLabel}
              aria-pressed={compact}
              onClick={() => {
                setCompact(!compact);
                try {
                  localStorage.setItem(
                    "orbit.nav.compact.v2",
                    String(!compact),
                  );
                } catch {
                  /* Optional. */
                }
              }}
            >
              {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
            </Button>
            <Button
              className={erpPage ? "erp-close-orbit" : "mobile-only"}
              size="icon"
              variant="ghost"
              aria-label={t("close")}
              onClick={() => setMenu(null)}
            >
              <X />
            </Button>
          </div>
          <div className="project-control">
            <FolderOpen className="project-switch-icon" aria-hidden="true" />
            <label className="sr-only" htmlFor="project">
              {t("project")}
            </label>
            <select
              id="project"
              title={`${t("project")}: ${project.name}`}
              value={switcherValue}
              disabled={activeProjects.length === 0}
              onChange={(e) => changeProject(e.target.value)}
            >
              {switcherPlaceholder}
              {projectOptions}
            </select>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("newProject")}
              title={t("newProject")}
              disabled={!me.workspaces.some((w) => w.role === "owner")}
              onClick={() => setNewProject(true)}
            >
              <Plus />
            </Button>
          </div>
          <Link
            className="organization-link"
            aria-label={organizationLinkLabel}
            title={organizationLinkLabel}
            href={
              multipleOrganizations
                ? "/o"
                : `/o/${encodeURIComponent(project.workspaceId)}`
            }
          >
            <Building2 size={16} aria-hidden="true" />
            <span>{organizationLinkLabel}</span>
          </Link>
          <ErpSidebarNav
            groups={navGroups}
            activeKey={activeEntry}
            activeGroupId={erpPage ? erpAreaId : activeEntry ? businessAreaOf(route) : undefined}
            navigationKey={pathname}
            scope={{
              userId: me.user.id,
              workspaceId: project.workspaceId,
              projectId: project.id,
            }}
            compact={compact && !erpPage}
            hrefOf={(r) => navEntryHref(r, project.id)}
            badges={badges.counts}
            navCounts={navCounts}
            urgent={badges.urgent}
            locale={locale}
          />
          <div className="sidebar-footer">
            {(me.account || (!caps.failed && Boolean(caps.data?.account.length))) && <Link
              href="/manage/me"
              className="sidebar-personal"
              aria-label={accountLabel}
              title={accountLabel}
            >
              <UserRound size={17} aria-hidden="true" />
              <span>{accountLabel}</span>
            </Link>}
            {signoutButton}
          </div>
        </aside>
        {erpPage && (
          <ErpNavigation
            open={erpMenu}
            obscured={orbitMenu}
            onClose={() => setMenu(null)}
          />
        )}
        {erpPage && !menu && (
          <ErpSidebarResizeHandle
            locale={locale}
            width={erpSidebarWidth}
            onChange={setErpSidebarWidth}
            onCommit={(width) => saveErpSidebarWidth(me.user.id, width)}
          />
        )}
        <div className="workspace" inert={Boolean(menu) || undefined}>
          <header className="topbar">
            {erpPage ? (
              <div className="erp-topbar-start">
                <Button
                  className="erp-orbit-switch"
                  variant="outline"
                  size="sm"
                  aria-label={orbitSwitchLabel}
                  aria-haspopup="dialog"
                  aria-expanded={orbitMenu}
                  aria-controls="workspace-navigation"
                  onClick={(event) => openMenu(event.currentTarget)}
                >
                  <Image
                    src="/brand/logo-layer-stack-mark.svg"
                    alt=""
                    width={24}
                    height={24}
                  />
                  <span>Orbit</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </Button>
                <Button
                  id="erp-menu-toggle"
                  className="erp-menu-toggle"
                  variant="outline"
                  size="sm"
                  aria-label={erpMenuLabel}
                  aria-haspopup="dialog"
                  aria-expanded={erpMenu}
                  aria-controls={erpNavigationId}
                  onClick={(event) => openMenu(event.currentTarget, "erp")}
                >
                  <Menu size={16} aria-hidden="true" />
                  <span>{erpMenuLabel}</span>
                </Button>
              </div>
            ) : (
              <>
                <div className="mobile-brand">
                  <Brand />
                </div>
                <Button
                  className="mobile-only"
                  variant="ghost"
                  size="icon"
                  aria-label={t("menu")}
                  aria-expanded={orbitMenu}
                  aria-controls="workspace-navigation"
                  onClick={(event) => openMenu(event.currentTarget)}
                >
                  <Menu />
                </Button>
              </>
            )}
            <nav className="breadcrumb" aria-label={locale === "de" ? "Brotkrumennavigation" : "Breadcrumb"}>
              {multipleOrganizations && organization && (
                <>
                  <span>{organization.name}</span>
                  <span aria-hidden="true">/</span>
                </>
              )}
              <span>{project.name}</span>
              <span aria-hidden="true">/</span>
              {route && erpPage ? (
                <ErpBreadcrumbs route={route} />
              ) : route ? (
                trail.map((part, i, all) =>
                  i < all.length - 1 ? (
                    <span key={i}>
                      {part}
                      <span aria-hidden="true"> / </span>
                    </span>
                  ) : (
                    <strong key={i} aria-current="page">{part}</strong>
                  ),
                )
              ) : (
                <strong>{t("notFound")}</strong>
              )}
            </nav>
            <div className="topbar-actions">
              <NotificationBell project={project} locale={locale} />
              {languageControl}
              <AssistantLauncher />
              {userMenu(role)}
            </div>
          </header>
          <div className="mobile-project">
            <label htmlFor="mobile-project-select">{t("project")}</label>
            <select
              id="mobile-project-select"
              value={switcherValue}
              disabled={activeProjects.length === 0}
              onChange={(event) => changeProject(event.target.value)}
            >
              {switcherPlaceholder}
              {projectOptions}
            </select>
          </div>
          <main id="main" className="main">
            {signout.error && <Alert kind="error">{signout.error}</Alert>}
            {!erpPage && <ErpFavoritesMutationError />}
            {/* Remounts when modules switch: module sections bring hooks. */}
            <div
              key={`${project.id}:${route?.key ?? "not-found"}:${shell.modules
                .filter((m) => m.enabled)
                .map((m) => m.id)
                .join(",")}`}
            >
              {currentModuleError && (
                <div role="alert">
                  <p>
                    {locale === "de"
                      ? "Modulverfügbarkeit konnte nicht geladen werden."
                      : "Module availability could not be loaded."}
                  </p>
                  <Button onClick={moduleStates.refresh}>
                    {locale === "de" ? "Erneut versuchen" : "Try again"}
                  </Button>
                </div>
              )}
              {project.archivedAt ? (
                <Alert>{locale === "de" ? "Dieses Projekt ist archiviert." : "This project is archived."}</Alert>
              ) : !canEdit && route ? <Alert>{t("viewer")}</Alert> : null}
              {!route?.component ? (
                // An old settings address has no page: the redirect decides it.
                <NotFound t={t} homeHref={homeHref} />
              ) : waitsForModuleStates(
                  currentModuleStates,
                  currentModuleError,
                  lastStates,
                  project.id,
                ) ? (
                // Wait for the current project before mounting its module view.
                <Loading label={t("loading")} />
              ) : moduleOff && currentModuleError ? null : moduleOff ? (
                <ModuleOff t={t} homeHref={homeHref} noAccess={noAccess} />
              ) : (
                <>
                  {!erpPage && localGroup && (
                    <ModuleNavigation
                      group={localGroup}
                      activeKey={localActive}
                      locale={locale}
                      hrefOf={(entry) => navEntryHref(entry, project.id)}
                      counts={badges.counts}
                      urgent={badges.urgent}
                    />
                  )}
                  {erpPage ? (
                    <ErpRouteWorkspace route={route}>{content}</ErpRouteWorkspace>
                  ) : content}
                </>
              )}
            </div>
            <footer className="page-footer">
              <span>{t("protected")}</span>
              <span>EDS Orbit · RC</span>
            </footer>
          </main>
        </div>
        {!erpPage && (
          <nav
            className="mobile-nav"
            aria-label={
              locale === "de" ? "Mobiler Arbeitsbereich" : "Mobile workspace"
            }
            inert={orbitMenu || undefined}
          >
            {mobileBar.map((n) => {
              const Icon = n.nav!.icon;
              const mobile = n.nav!.mobile!;
              return (
                <Link
                  key={n.key}
                  href={projectHref(project.id, n)}
                  aria-current={n.key === mobileCurrent ? "page" : undefined}
                >
                  <Icon aria-hidden="true" />
                  <span>{mobile === true ? label(n) : mobile[locale]}</span>
                  <NavBadge
                    count={badges.counts[n.key] ?? 0}
                    urgent={badges.urgent.has(n.key)}
                    locale={locale}
                  />
                </Link>
              );
            })}
            <button
              type="button"
              aria-expanded={orbitMenu}
              aria-controls="workspace-navigation"
              onClick={(event) => openMenu(event.currentTarget)}
            >
              <MoreHorizontal aria-hidden="true" />
              <span>{t("more")}</span>
            </button>
          </nav>
        )}
        {newProject && (
          <Modal title={t("newProject")} onClose={() => setNewProject(false)}>
            <DataForm
              fields={projectFields(t, locale)}
              onSubmit={(v) => createProject(v)}
              pending={mutation.pending}
              error={mutation.error}
              submitLabel={t("create")}
              onCancel={() => setNewProject(false)}
              t={t}
            />
          </Modal>
        )}
      </div>,
    ),
    !erpPage,
  );
}
export function ModuleOff({
  t,
  homeHref,
  noAccess = false,
}: {
  t: Text;
  homeHref: string;
  noAccess?: boolean;
}) {
  return (
    <Alert kind="warning">
      <strong>{t(noAccess ? "moduleNoAccess" : "moduleOff")}</strong>
      <p>{t(noAccess ? "moduleNoAccessHint" : "moduleOffHint")}</p>
      <Link className="text-link" href={homeHref}>
        {t("backHome")}
      </Link>
    </Alert>
  );
}
export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="EDS Orbit home">
      <Image
        src="/brand/logo-layer-stack-mark.svg"
        alt=""
        width={36}
        height={36}
        priority
      />
      <span>EDS Orbit</span>
    </Link>
  );
}
function Authentication({
  setup,
  passwordReset,
  oauthLogin,
  locale,
  setLocale,
  onDone,
}: {
  setup: boolean;
  /** Whether "forgot password" is offered (system mail, ADR 0013). */
  passwordReset: boolean;
  /** Signing in continues the OAuth authorization in the page URL. */
  oauthLogin: boolean;
  locale: Locale;
  setLocale: (l: Locale) => void;
  onDone: () => void;
}) {
  const t: Text = (k) => translate(locale, k);
  const mutation = useMutation();
  const [factorRequired, setFactorRequired] = useState(false);
  const [useRecovery, setUseRecovery] = useState(false);
  const de = locale === "de";
  const fields: FormField[] = [
    ...(setup
      ? [
          {
            name: "name",
            label: de ? "Dein Name" : "Your name",
            required: true,
          },
          {
            name: "workspaceName",
            label: de ? "Workspace-Name" : "Workspace name",
            required: true,
          },
        ]
      : []),
    { name: "email", label: "Email", type: "email", required: true },
    {
      name: "password",
      label: de ? "Passwort" : "Password",
      type: "password",
      required: true,
      hint: setup
        ? de
          ? "Mindestens 12 Zeichen."
          : "At least 12 characters."
        : undefined,
    },
    ...(setup
      ? [
          {
            name: "setupToken",
            label: de ? "Installationstoken" : "Installation token",
            type: "password" as const,
            required: true,
            hint: de
              ? "Aus der lokalen Orbit-Installation. Wird nicht gespeichert."
              : "From your local Orbit installation. Never stored in your browser.",
          },
        ]
      : []),
  ];
  return (
    <div className="auth-page">
      <header>
        <Brand />
        <button
          className="text-button"
          onClick={() => setLocale(de ? "en" : "de")}
        >
          {de ? "English" : "Deutsch"}
        </button>
      </header>
      <div className="auth-layout">
        <section className="auth-intro">
          <h1>
            {de
              ? "Gute Arbeit beginnt mit gutem Wissen."
              : "Good work starts with good knowledge."}
          </h1>
          <p>
            {de
              ? "Deine modulare Arbeitsplattform. Eigene Infrastruktur. Nachvollziehbare Entscheidungen."
              : "Your modular work platform. Your infrastructure. Decisions you can trace."}
          </p>
          <div className="auth-principles">
            <span>
              <BookOpen />{" "}
              {de ? "Belege vor Behauptungen" : "Evidence before claims"}
            </span>
            <span>
              <CircleCheck />{" "}
              {de ? "Du definierst die Grenzen" : "You define the boundaries"}
            </span>
            <span>
              <ArrowUpRight />{" "}
              {de ? "Vom Ziel zum Ergebnis" : "From objective to outcome"}
            </span>
          </div>
        </section>
        <section className="auth-card">
          <Badge tone="blue">
            {setup
              ? de
                ? "Neue Installation"
                : "New installation"
              : "EDS Orbit"}
          </Badge>
          <h2>
            {setup
              ? de
                ? "Richte deinen Workspace ein"
                : "Set up your workspace"
              : de
                ? "Willkommen zurück"
                : "Welcome back"}
          </h2>
          <p>
            {setup
              ? de
                ? "Du wirst Owner. Externe Aktionen bleiben im Beobachtungsmodus gesperrt."
                : "You will be the owner. External actions remain off in Observe mode."
              : de
                ? "Melde dich an, um dein Projekt fortzusetzen."
                : "Sign in to continue your work."}
          </p>
          <DataForm
            fields={factorRequired ? [{
              name: "code", required: true,
              label: useRecovery
                ? de ? "Wiederherstellungscode" : "Recovery code"
                : de ? "Code aus der Authenticator-App" : "Authenticator code",
            }] : fields}
            pending={mutation.pending}
            error={mutation.error}
            submitLabel={
              setup
                ? de
                  ? "Workspace erstellen"
                  : "Create workspace"
                : de
                  ? "Anmelden"
                  : "Sign in"
            }
            t={t}
            onSubmit={(v) =>
              mutation
                .run(async () => {
                  if (factorRequired) {
                    await post(useRecovery
                      ? "/auth/two-factor/verify-backup-code" : "/auth/two-factor/verify-totp",
                      { code: str(v, "code") });
                    const oauthQuery = oauthLogin ? signedQuery(window.location.search) : null;
                    if (oauthQuery) {
                      const original = new URLSearchParams(oauthQuery);
                      for (const key of ["sig", "ba_iat", "ba_param", "ba_pl", "exp"])
                        original.delete(key);
                      window.location.assign(`/api/auth/oauth2/authorize?${original}`);
                    } else onDone();
                    return;
                  }
                  if (setup)
                    await post("/setup", {
                      name: str(v, "name"),
                      workspaceName: str(v, "workspaceName"),
                      email: str(v, "email"),
                      password: String(v.password),
                      setupToken: String(v.setupToken),
                    });
                  const needsFactor = await signIn({
                    post,
                    navigate: (url) => window.location.assign(url),
                    email: str(v, "email"),
                    password: String(v.password),
                    oauthQuery: oauthLogin
                      ? signedQuery(window.location.search)
                      : null,
                  });
                  if (needsFactor) setFactorRequired(true);
                  else onDone();
                })
                .then(() => {})
            }
          />
          {factorRequired && <Button variant="ghost" onClick={() => setUseRecovery(!useRecovery)}>
            {useRecovery
              ? de ? "Authenticator-Code verwenden" : "Use an authenticator code"
              : de ? "Wiederherstellungscode verwenden" : "Use a recovery code"}
          </Button>}
          {!factorRequired && !setup && passwordReset && (
            <Link className="auth-forgot" href="/reset-password">
              {t("forgotPassword")}
            </Link>
          )}
        </section>
      </div>
      <footer>
        {de
          ? "Selbst gehostet. Daten bleiben in deinem Workspace."
          : "Self-hosted. Your workspace, under your control."}
      </footer>
    </div>
  );
}
