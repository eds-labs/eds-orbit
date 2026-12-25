import type { ComponentType } from "react";
import { parseManagePath } from "../settings-center/routes";
import type { ManageTarget } from "../settings-center/types";
import type {
  AiCeiling,
  HomeWidget,
  IntegrationContribution,
  Label,
  SettingsSection,
  StandaloneView,
  ViewDef,
  WebModule,
  WebRegistry,
} from "./types";

// URL scheme of the web shell (ADR 0009 AD-12, plans/orbit-modularization/02):
//   /                                  start: last project, else the pickers
//   /o                                 organization picker
//   /o/:orgId                          project picker of one organization
//   /o/:orgId/settings                 organization settings (ADR 0013)
//   /o/:orgId/agents                   agents of every project (ADR 0021)
//   /admin[/<section>[/<id>]]          system administration (ADR 0013)
//   /manage[/…]                        settings center
//   /p/:projectId                      project home
//   /p/:projectId/<view>               platform page
//   /p/:projectId/<view>/<rest…>       platform page that owns subpaths
//   /p/:projectId/<moduleId>[/<view>]  module page
// The paths from before WP1.7 ("/missions", "/settings", …) redirect into the
// last used project, so bookmarks and Telegram or Slack links keep working.

export type Route = ViewDef & {
  /** The owning module, or null for a platform page. */
  moduleId: string | null;
  /** Path segments below /p/:projectId. */
  segments: readonly string[];
};

export type RouteTable = {
  routes: readonly Route[];
  /** Pages outside any project. */
  standalone: readonly StandaloneView[];
  /** Legacy path -> route. */
  legacy: ReadonlyMap<string, Route>;
  moduleIds: readonly string[];
};

const SEGMENT = /^[a-z][a-z0-9-]*$/;
// First segments the shell itself uses; no page may claim them.
const RESERVED = new Set(["o", "p", "api", "admin", "manage"]);
// Sidebar groups that no module owns (UI restructure).
const PLATFORM_GROUPS = ["top", "project"];
/** The pages of the system administration (/admin/<section>). */
export const ADMIN_SECTIONS = new Set([
  "integrations",
  "ai",
  "mcp",
  "users",
  "invitations",
  "organizations",
  "projects",
  "audit",
]);
const STANDALONE_PATH = /^[a-z][a-z0-9-]*(\/[a-z][a-z0-9-]*)*$/;

/** Builds and checks the route table once; throws on any conflict. */
export function routeTable(registry: WebRegistry): RouteTable {
  const problems: string[] = [];
  const routes: Route[] = [];
  const moduleIds = registry.modules.map((m) => m.id);
  const add = (view: ViewDef, moduleId: string | null) => {
    if (view.path && !SEGMENT.test(view.path))
      problems.push(`${view.key}: invalid path "${view.path}"`);
    if (view.requiresModule && !moduleIds.includes(view.requiresModule))
      problems.push(`${view.key}: unknown module "${view.requiresModule}"`);
    if (view.navGroup !== undefined) {
      if (moduleId && view.navGroup !== moduleId)
        problems.push(
          `${view.key}: navGroup "${view.navGroup}" differs from module "${moduleId}"`,
        );
      else if (
        !PLATFORM_GROUPS.includes(view.navGroup) &&
        !moduleIds.includes(view.navGroup)
      )
        problems.push(`${view.key}: unknown navGroup "${view.navGroup}"`);
      else if (
        !moduleId &&
        moduleIds.includes(view.navGroup) &&
        view.requiresModule !== view.navGroup
      )
        problems.push(
          `${view.key}: navGroup "${view.navGroup}" needs requiresModule "${view.navGroup}"`,
        );
    }
    if (view.subpaths && !view.path)
      problems.push(`${view.key}: subpaths on a root view`);
    if (view.nav?.mobileRank !== undefined && !view.nav.mobile)
      problems.push(`${view.key}: nav.mobileRank without nav.mobile`);
    routes.push({
      ...view,
      moduleId,
      segments: [moduleId, view.path].filter((s): s is string => Boolean(s)),
    });
  };
  for (const view of registry.platform) {
    if (moduleIds.includes(view.path) || RESERVED.has(view.path))
      problems.push(`platform view ${view.key} claims "/${view.path}"`);
    add(view, null);
  }
  for (const m of registry.modules) {
    if (!SEGMENT.test(m.id) || RESERVED.has(m.id))
      problems.push(`invalid module id ${m.id}`);
    for (const view of m.views) add(view, m.id);
    // Each becomes the settings center section "<module id>/<id>".
    const integrationIds = new Set<string>();
    for (const c of m.integrations ?? []) {
      if (!SEGMENT.test(c.id))
        problems.push(`${m.id}: invalid integration section id "${c.id}"`);
      else if (integrationIds.has(c.id))
        problems.push(`integration section ${m.id}/${c.id} used twice`);
      integrationIds.add(c.id);
    }
  }
  const seen = new Map<string, string>();
  const legacy = new Map<string, Route>();
  for (const route of routes) {
    const path = route.segments.join("/");
    for (const [what, name] of [
      ["key", route.key],
      ["path", `/${path}`],
    ] as const) {
      const prior = seen.get(`${what}:${name}`);
      if (prior)
        problems.push(`${what} ${name} used by ${prior} and ${route.key}`);
      seen.set(`${what}:${name}`, route.key);
    }
    for (const old of route.legacyPaths ?? []) {
      if (legacy.has(old))
        problems.push(
          `legacy path ${old} used by ${legacy.get(old)!.key} and ${route.key}`,
        );
      legacy.set(old, route);
    }
  }
  for (const route of routes) {
    if (!route.navKey) continue;
    const entry = routes.find((r) => r.key === route.navKey && r.nav);
    if (!entry)
      problems.push(
        `${route.key}: navKey "${route.navKey}" names no navigation entry`,
      );
    else if (entry.moduleId !== route.moduleId)
      problems.push(
        `${route.key}: navKey "${route.navKey}" belongs to another owner`,
      );
  }
  const standalone = registry.standalone ?? [];
  const standaloneKeys = new Set<string>();
  const standalonePaths = new Map<string, string>();
  for (const view of standalone) {
    const first = view.path.split("/")[0]!;
    if (!STANDALONE_PATH.test(view.path))
      problems.push(`${view.key}: invalid standalone path "${view.path}"`);
    else if (RESERVED.has(first) || moduleIds.includes(first))
      problems.push(`standalone page ${view.key} claims "/${first}"`);
    else if (legacy.has(`/${view.path}`))
      problems.push(
        `legacy path /${view.path} used by ${legacy.get(`/${view.path}`)!.key} and ${view.key}`,
      );
    if (standaloneKeys.has(view.key) || seen.has(`key:${view.key}`))
      problems.push(`key ${view.key} used twice`);
    standaloneKeys.add(view.key);
    const prior = standalonePaths.get(view.path);
    if (prior)
      problems.push(`path /${view.path} used by ${prior} and ${view.key}`);
    standalonePaths.set(view.path, view.key);
  }
  if (!routes.some((r) => r.segments.length === 0))
    problems.push('no project home (a platform view with path "")');
  if (problems.length)
    throw new Error(`WEB_ROUTES_INVALID: ${problems.join("; ")}`);
  return { routes, standalone, legacy, moduleIds };
}

/**
 * Whether a route is shown (WP2.4): a module page needs its module, a
 * platform page its requiresModule, if any.
 */
export function routeEnabled(
  route: Route,
  enabled: (moduleId: string) => boolean,
): boolean {
  const gate = route.moduleId ?? route.requiresModule;
  return !gate || enabled(gate);
}

/** Where a route lives in a project. */
export function projectHref(projectId: string, route: Route): string {
  return ["", "p", encodeURIComponent(projectId), ...route.segments].join("/");
}

export type Place =
  | { kind: "start" }
  | { kind: "organizations" }
  | { kind: "organization"; organizationId: string }
  | { kind: "organizationSettings"; organizationId: string }
  /** The agents of every project of an organization (ADR 0021, WP1.8). */
  | { kind: "organizationAgents"; organizationId: string }
  /** The system administration; `section` "" is its overview. */
  | { kind: "admin"; section: string; id?: string }
  /** The settings center; the target is parsed by settings-center/routes. */
  | { kind: "manage"; target: ManageTarget }
  | { kind: "view"; projectId: string; route: Route }
  /** A page outside any project, such as /connect. */
  | { kind: "standalone"; view: StandaloneView }
  /** A module root without a root view: go to its first page. */
  | { kind: "redirect"; projectId: string; route: Route }
  | { kind: "legacy"; route: Route }
  | { kind: "notFound"; projectId?: string };

/** Resolves a pathname to a place in the shell; never throws. */
export const MODULE_ROUTE_ALIASES: Readonly<Record<string, string>> = {
  "finance/clients": "crm", "finance/sales": "sales", "finance/contracts": "contracts",
  "finance/shipping": "logistics", "finance/customer-access": "customer-portal",
  "work/personnel": "hr", "work/equipment": "assets", "work/quality": "quality",
  "work/collaboration": "collaboration",
};

export function locate(pathname: string, table: RouteTable): Place {
  const parts = pathname
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  if (!parts.length) return { kind: "start" };
  const [first, second, ...rest] = parts;
  if (first === "o") {
    if (!second) return { kind: "organizations" };
    if (rest.length === 1 && rest[0] === "settings")
      return { kind: "organizationSettings", organizationId: second };
    if (rest.length === 1 && rest[0] === "agents")
      return { kind: "organizationAgents", organizationId: second };
    return rest.length
      ? { kind: "notFound" }
      : { kind: "organization", organizationId: second };
  }
  if (first === "admin") {
    if (rest.length > 1 || (second && !ADMIN_SECTIONS.has(second)))
      return { kind: "notFound" };
    return {
      kind: "admin",
      section: second ?? "",
      ...(rest[0] ? { id: rest[0] } : {}),
    };
  }
  if (first === "manage") {
    const target = parseManagePath(parts.slice(1));
    return target ? { kind: "manage", target } : { kind: "notFound" };
  }
  if (first === "p" && second) {
    const path = rest.join("/");
    const alias = MODULE_ROUTE_ALIASES[path];
    if (alias) {
      const target = table.routes.find((route) => route.segments.join("/") === alias);
      if (target) return { kind: "redirect", projectId: second, route: target };
    }
    const route = table.routes.find((r) => r.segments.join("/") === path);
    if (route) return { kind: "view", projectId: second, route };
    // A page that owns its subpaths reads the rest of the path itself.
    const owner = table.routes.find(
      (r) => r.subpaths && path.startsWith(`${r.segments.join("/")}/`),
    );
    if (owner) return { kind: "view", projectId: second, route: owner };
    if (rest.length === 1 && table.moduleIds.includes(rest[0]!)) {
      const entry = navOrder(
        table.routes.filter((r) => r.moduleId === rest[0]),
      )[0];
      if (entry) return { kind: "redirect", projectId: second, route: entry };
    }
    return { kind: "notFound", projectId: second };
  }
  const page = table.standalone.find((v) => v.path === parts.join("/"));
  if (page) return { kind: "standalone", view: page };
  const legacy = table.legacy.get(`/${parts.join("/")}`);
  return legacy ? { kind: "legacy", route: legacy } : { kind: "notFound" };
}

/**
 * Whether the shell shows a module (WP2.4, WP4.5): enabled for the project
 * and the member's access is not "none". Unknown states count as usable, so
 * a failed load never hides a module.
 */
export function moduleUsable(state?: { enabled: boolean; effectiveEnabled?: boolean; access?: string }) {
  return state ? (state.effectiveEnabled ?? state.enabled) && state.access !== "none" : true;
}

const ACCESS_RANK: Readonly<Record<string, number>> = {
  none: 0,
  viewer: 1,
  editor: 2,
  owner: 3,
};

/**
 * Whether a member's module access reaches a module's `minAccess`. An
 * unknown access (the server sent none) is not held against the member;
 * the server checks every request anyway.
 */
export function accessReaches(
  access: string | undefined,
  minAccess?: "editor" | "owner",
) {
  if (!minAccess || access === undefined) return true;
  return (ACCESS_RANK[access] ?? 0) >= ACCESS_RANK[minAccess]!;
}

/**
 * Whether the shell shows a module given the loaded module states (WP5.1).
 * Once loaded, a module the server does not list (unavailable for the
 * installation, like support without ORBIT_SUPPORT) is hidden, and so is a
 * module whose `minAccess` the member's access does not reach. Until they
 * load, or if they fail, modules show, except opt-in modules.
 */
export function moduleShown(
  states:
    | ReadonlyArray<{ id: string; enabled: boolean; effectiveEnabled?: boolean; access?: string }>
    | undefined,
  id: string,
  optIn = false,
  minAccess?: "editor" | "owner",
) {
  if (!states) return !optIn;
  const state = states.find((m) => m.id === id);
  return state
    ? moduleUsable(state) && accessReaches(state.access, minAccess)
    : false;
}

/**
 * The original home cards, for installations using the legacy dashboard.
 * Default cards share their registration with the personalized dashboard.
 */
export function homeSections(
  modules: readonly WebModule[],
  enabled: (id: string) => boolean,
): Array<{ moduleId: string; component: ComponentType }> {
  return modules
    .filter((module) => enabled(module.id))
    .flatMap((module) =>
      (module.homeWidgets ?? []).flatMap(({ component, defaultOrder }) =>
        defaultOrder === undefined
          ? []
          : [{ moduleId: module.id, component, defaultOrder }],
      ),
    )
    .sort((a, b) => a.defaultOrder - b.defaultOrder);
}

/** New widgets require a positive access signal from the project. */
export function availableHomeWidgets(
  registry: WebRegistry,
  states: ReadonlyArray<{ id: string; enabled: boolean; effectiveEnabled?: boolean; access?: string }>,
  features: Record<string, boolean>,
): HomeWidget[] {
  const offered = (widget: HomeWidget) =>
    !widget.studioOnly && (!widget.feature || features[widget.feature] === true);
  const byModule = new Map(states.map((state) => [state.id, state]));
  return [
    ...(registry.homeWidgets ?? []).filter(offered),
    ...registry.modules.flatMap((module) => {
      const state = byModule.get(module.id);
      if (
        !state?.enabled ||
        !["owner", "editor", "viewer"].includes(state.access ?? "") ||
        !accessReaches(state.access, module.minAccess)
      )
        return [];

      return (module.homeWidgets ?? []).filter(
        (widget) =>
          offered(widget) && accessReaches(state.access, widget.minAccess),
      );
    }),
  ];
}

/**
 * The integration sections of every shown module (WebModule.integrations),
 * each with its module's id, in registry order.
 */
export function moduleIntegrations(
  modules: readonly WebModule[],
  enabled: (id: string) => boolean,
  features: Record<string, boolean> = {},
): Array<IntegrationContribution & { moduleId: string }> {
  return modules
    .filter((m) => enabled(m.id))
    .flatMap((m) =>
      (m.integrations ?? [])
        .filter((c) => !c.feature || features[c.feature] === true)
        .map((c) => ({ ...c, moduleId: m.id })),
    );
}

/**
 * The settings sections of every shown module, each with its module's id and
 * its tab in the module's group (§5.4), in registry order.
 */
export function moduleSettings(
  modules: readonly WebModule[],
  enabled: (id: string) => boolean,
): Array<SettingsSection & { moduleId: string }> {
  return modules
    .filter((m) => enabled(m.id))
    .flatMap((m) =>
      (m.settings ?? []).map((section) => ({
        ...section,
        moduleId: m.id,
        tab: { ...section.tab, group: section.tab.group ?? m.id },
      })),
    );
}

/**
 * The AI ceilings of every shown module (WebModule.aiCeilings), each with its
 * module's id, in registry order.
 */
export function moduleAiCeilings(
  modules: readonly WebModule[],
  enabled: (id: string) => boolean,
): Array<AiCeiling & { moduleId: string }> {
  return modules
    .filter((m) => enabled(m.id))
    .flatMap((m) => (m.aiCeilings ?? []).map((c) => ({ ...c, moduleId: m.id })));
}

/**
 * The last settled module-states load of a project: its states, or null when
 * that load failed.
 */
export type SettledModuleStates<T> = { projectId: string; states: T | null };

/**
 * The module states the shell goes by: the ones just loaded, else the last
 * ones loaded for the same project while they load again. A refresh refetches
 * them, and the defaults would hide an opt-in module (support) for a moment
 * and remount the open page. Undefined before the project's first successful
 * load.
 */
export function knownModuleStates<T>(
  current: T | null,
  last: SettledModuleStates<T> | null,
  projectId: string | undefined,
): T | undefined {
  if (current) return current;
  return last && last.projectId === projectId
    ? (last.states ?? undefined)
    : undefined;
}

/**
 * Whether the open page waits for the project's module states: only until its
 * first load settles. A failed load renders with the defaults, and so do the
 * refetches after it, so a refresh never unmounts the page into a loading
 * state.
 */
export function waitsForModuleStates<T>(
  current: T | null,
  error: unknown,
  last: SettledModuleStates<T> | null,
  projectId: string | undefined,
): boolean {
  return !current && !error && !(last && last.projectId === projectId);
}

/** The navigation entry a page highlights: its own, else its navKey. */
export function activeNavKey(
  route: Route | null | undefined,
): string | undefined {
  return route?.navKey ?? route?.key;
}

/** The sidebar group of a page (UI restructure). */
export function navGroupOf(route: Route): string {
  return route.navGroup ?? route.moduleId ?? "top";
}

/**
 * The breadcrumb of a page: the label of its sidebar group when the caller
 * has one (UI restructure), then its navigation label, or for a page under
 * another entry (navKey) that entry's label and the page's title.
 */
export function crumbs(
  route: Route,
  table: RouteTable,
  locale: keyof Label,
  groupLabel?: (group: string) => string | undefined,
): string[] {
  const own = route.nav?.label[locale] ?? route.title?.[locale];
  const parent = route.navKey
    ? table.routes.find((r) => r.key === route.navKey)?.nav?.label[locale]
    : undefined;
  const trail = parent ? [parent, own ?? route.key] : [own ?? route.key];
  const group = groupLabel?.(navGroupOf(route));
  return group ? [group, ...trail] : trail;
}

/** The document title's page part: the breadcrumb trail, joined with " / ". */
export function pageTitle(
  route: Route,
  table: RouteTable,
  locale: keyof Label,
  groupLabel?: (group: string) => string | undefined,
): string {
  return crumbs(route, table, locale, groupLabel).join(" / ");
}

/** Routes in sidebar order; routes without a nav entry come last. */
export function navOrder(routes: readonly Route[]): Route[] {
  return [...routes].sort(
    (a, b) =>
      (a.nav?.order ?? Number.MAX_SAFE_INTEGER) -
      (b.nav?.order ?? Number.MAX_SAFE_INTEGER),
  );
}

/**
 * Rewrites an in-app link from before WP1.7 ("/content", "/approvals", also
 * sent by the API in chat cards) to the page in the given project. Other
 * links are returned unchanged.
 */
export function rewriteLegacyHref(
  table: RouteTable,
  projectId: string,
  href: string,
): string {
  const match = /^(\/[^?#]*)([?#].*)?$/.exec(href);
  if (!match) return href;
  const [, path, suffix = ""] = match;
  if (path === "/") {
    const home = table.routes.find((r) => r.segments.length === 0)!;
    return projectHref(projectId, home) + suffix;
  }
  const projectPath = /^\/p\/([^/]+)\/(.+)$/.exec(path!);
  if (projectPath) {
    const canonical = MODULE_ROUTE_ALIASES[projectPath[2]!];
    if (canonical) {
      const destination = projectPath[2] === "work/collaboration" && new URLSearchParams(suffix.split("#")[0]!.replace(/^\?/, "")).has("mailbox") ? "work/integrations" : canonical;
      if (table.routes.some((route) => route.segments.join("/") === destination)) return `/p/${projectPath[1]}/${destination}${suffix}`;
    }
  }
  const route = table.legacy.get(path!);
  return route ? projectHref(projectId, route) + suffix : href;
}

/** The identity on links: the default where no mapping is supplied. */
export const sameHref = (href: string) => href;

/**
 * An in-app link of a card that names its project (WP3.8): legacy paths
 * ("/content", "/decisions") and project page paths ("/support/tickets?…")
 * open in that project; absolute links, "/p/…" and pages outside projects
 * stay as they are. `map` is the shell's mapping to the settings center
 * (ShellContextValue.centerLink), applied to the in-app result.
 */
export function projectAwareHref(
  table: RouteTable,
  projectId: string,
  href: string,
  map: (href: string) => string = sameHref,
): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const legacy = rewriteLegacyHref(table, projectId, href);
  if (legacy !== href) return map(legacy);
  const match = /^(\/[^?#]*)([?#].*)?$/.exec(href);
  if (!match) return map(href);
  const [, path, suffix = ""] = match;
  const first = path!.split("/")[1] ?? "";
  if (
    RESERVED.has(first) ||
    table.standalone.some((v) => v.path.split("/")[0] === first)
  )
    return map(href);
  const prefixed = `/p/${encodeURIComponent(projectId)}${path}`;
  return map(locate(prefixed, table).kind === "view" ? prefixed + suffix : href);
}

/** Same-origin search and hash of a legacy URL, kept across the redirect. */
export function keptSuffix(search: string, hash: string): string {
  return `${search.startsWith("?") ? search : ""}${hash.startsWith("#") ? hash : ""}`;
}

type Membership = {
  projects: ReadonlyArray<{ id: string; workspaceId: string; archivedAt?: string | null }>;
  workspaces: ReadonlyArray<{ id: string }>;
};

/** The project a start or legacy URL opens: the last used one, else the only one. */
export function defaultProject(
  identity: Membership,
  lastProjectId: string | null,
): string | null {
  const active = identity.projects.filter((project) => !project.archivedAt);
  if (lastProjectId && active.some((p) => p.id === lastProjectId))
    return lastProjectId;
  return active.length === 1 ? active[0]!.id : null;
}

/** Where the start page leads when no project can be chosen automatically. */
export function pickerHref(identity: Membership): string {
  return identity.workspaces.length === 1
    ? `/o/${encodeURIComponent(identity.workspaces[0]!.id)}`
    : "/o";
}

/** Apply server-advertised variants without losing legacy or expert routes. */
export function routesForFeatures(
  routes: readonly Route[],
  features: Record<string, boolean> = {},
) {
  return routes.map((r) => {
    const variant =
      r.alternateNav && features[r.alternateNav.feature]
        ? { ...r, nav: r.alternateNav.nav ?? undefined }
        : r;
    if (
      !variant.nav ||
      (variant.nav.feature && !features[variant.nav.feature])
    ) {
      return {
        ...variant,
        // Expert and former links keep a readable title even when their nav is hidden.
        title: variant.title ?? r.nav?.label,
        nav: undefined,
        navKey: variant.navKey ?? (variant.moduleId
          ? routes.find((parent) => parent.moduleId === variant.moduleId && parent.path === "")?.key
          : undefined),
      };
    }
    return variant;
  });
}
export function navigationForFeatures(
  routes: readonly Route[],
  features: Record<string, boolean> = {},
) {
  return navOrder(routesForFeatures(routes, features).filter((r) => r.nav));
}
