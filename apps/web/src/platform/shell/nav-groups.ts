import {
  BUSINESS_AREAS,
  BUSINESS_WORKSPACES,
  MODULE_GROUPS,
  PLATFORM_NAVIGATION,
  moduleDefinition,
  type BusinessWorkspaceId,
} from "../../../../../packages/module-contracts/src/catalog";
import { labels } from "@/lib/i18n";
import { moduleSectionId } from "@/platform/settings-center/registry";
import { manageHref } from "@/platform/settings-center/routes";
import {
  activeNavKey,
  navGroupOf,
  navOrder,
  projectHref,
  routeEnabled,
  type Route,
  type RouteTable,
} from "./routes";
import type { Label } from "./types";
import { businessWorkspaceIcons } from "./navigation-icons";

// The grouped navigation model of the sidebar and the mobile bar (UI
// restructure): pure, so the shell only renders what it returns.

export type NavGroup = {
  /** Owner groups: top/module/project; projected groups: top or a business area. */
  id: string;
  /** Localized group heading; null for the ungrouped top entries. */
  label: Label | null;
  /** Entries sorted by nav.order. */
  entries: Route[];
  /** Filled by the shell from the module's settings section. */
  settingsHref?: string;
};

type GroupModule = {
  id: string;
  displayName: Label;
  enabled: boolean;
  groupOrder?: number;
};

const PROJECT_LABEL: Label = {
  en: labels.en.navProject,
  de: labels.de.navProject,
};
// The settings center's name, as the account menu shows it.
const CENTER_LABEL: Label = {
  en: labels.en.manageTitle,
  de: labels.de.manageTitle,
};
const MOBILE_LIMIT = 4;

/** The enabled modules by groupOrder, ties in registry order. */
export function groupedModules<
  M extends { enabled: boolean; groupOrder?: number },
>(modules: readonly M[]): M[] {
  return modules
    .map((m, index) => ({ m, index }))
    .filter(({ m }) => m.enabled)
    .sort(
      (a, b) =>
        (a.m.groupOrder ?? Number.MAX_SAFE_INTEGER) -
          (b.m.groupOrder ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
    )
    .map(({ m }) => m);
}

/**
 * Sidebar groups: "top", then the enabled modules by groupOrder (ties in
 * registry order), then "project". A group without entries is left out, and
 * so is a route its module does not allow (routeEnabled), such as approvals
 * while marketing is off. Modules missing from `modules` count as disabled.
 */
export function buildNavGroups(
  routes: readonly Route[],
  modules: readonly GroupModule[],
): NavGroup[] {
  const enabled = (id: string) => modules.some((m) => m.id === id && m.enabled);
  const visible = navOrder(
    routes.filter((r) => r.nav && !r.nav.planned && routeEnabled(r, enabled)),
  );
  const categories = Object.keys(MODULE_GROUPS);
  const ordered = groupedModules(modules).sort((a, b) => {
    const rank = (id: string) => { const group = moduleDefinition(id)?.group; return group ? categories.indexOf(group) : categories.length; };
    return rank(a.id) - rank(b.id);
  });
  const candidates: Array<{ id: string; label: Label | null }> = [
    { id: "top", label: null },
    ...ordered.map((m) => ({ id: m.id, label: m.displayName })),
    { id: "project", label: PROJECT_LABEL },
  ];
  return candidates
    .map(({ id, label }) => ({
      id,
      label,
      entries: visible.filter((r) => navGroupOf(r) === id),
    }))
    .filter((g) => g.entries.length > 0);
}

/**
 * Gives each module group with a settings section its settings link (spec
 * §3.4), shown after the group's entries; `sectionHref` is the URL of a
 * module's settings section (settingsSectionHref, or moduleSettingsHref).
 */
export function withSettingsLinks(
  groups: readonly NavGroup[],
  modules: ReadonlyArray<{ id: string; settingsSection?: string }>,
  sectionHref: (key: string, moduleId: string) => string,
): NavGroup[] {
  return groups.map((group) => {
    const key = modules.find((m) => m.id === group.id)?.settingsSection;
    return key ? { ...group, settingsHref: sectionHref(key, group.id) } : group;
  });
}

/**
 * A module group's settings link (P5-R6). It opens the module's own section
 * of the center (moduleSectionId), not the mapping of the old tab: a module
 * on a platform tab key (Webmail on "integrations") would land on the
 * platform's section, which does not hold its panel.
 */
export function moduleSettingsHref({
  projectId,
  platformKeys,
}: {
  projectId: string;
  platformKeys: readonly string[];
}): (key: string, moduleId: string) => string {
  return (key, moduleId) =>
    manageHref(
      { kind: "project", projectId },
      "modules",
      ...moduleSectionId(moduleId, key, platformKeys).split("/"),
    );
}

/**
 * Settings center phase 5 (P5-D1): the project's settings entry opens the
 * center under its name, and the connectors entry goes, as the center holds
 * the connections.
 */
export function withCenterEntry(
  groups: readonly NavGroup[],
): readonly NavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      entries: group.entries
        .filter((r) => r.key !== "connectors")
        .map((r) =>
          r.key === "settings" && r.nav
            ? { ...r, nav: { ...r.nav, label: CENTER_LABEL } }
            : r,
        ),
    }))
    .filter((g) => g.entries.length > 0);
}

/** The address of a sidebar entry; settings opens the center. */
export function navEntryHref(route: Route, projectId: string): string {
  return route.key === "settings"
    ? manageHref({ kind: "project", projectId })
    : projectHref(projectId, route);
}

/**
 * The mobile bottom bar: the first four enabled entries marked `mobile`, by
 * nav.mobileRank; an entry without a rank comes last.
 */
export function mobileEntries(
  routes: readonly Route[],
  enabled: (moduleId: string) => boolean,
): Route[] {
  return routes
    .map((route, index) => ({ route, index }))
    .filter(({ route }) => route.nav?.mobile && routeEnabled(route, enabled))
    .sort(
      (a, b) =>
        (a.route.nav!.mobileRank ?? Number.MAX_SAFE_INTEGER) -
          (b.route.nav!.mobileRank ?? Number.MAX_SAFE_INTEGER) ||
        a.index - b.index,
    )
    .slice(0, MOBILE_LIMIT)
    .map(({ route }) => route);
}

/**
 * The bottom-bar entry that is current for the open page: the entry of the
 * page itself, else the bar entry that stands for the page's group (ruling
 * R12, R12b): the module's root (Knowledge on its Sources page), else the
 * module's only bar entry in the group (Tickets on the support overview,
 * contacts and statistics), never a platform page placed in the group.
 */
export function mobileCurrentKey(
  bar: readonly Route[],
  active: Route | null | undefined,
): string | undefined {
  if (!active) return undefined;
  const key = activeNavKey(active);
  if (bar.some((n) => n.key === key)) return key;
  const group = bar.filter((n) => navGroupOf(n) === navGroupOf(active));
  const root = group.find((n) => n.moduleId && n.path === "");
  // A platform page in the group (Approvals in Marketing) stands for nothing.
  const own = group.filter((n) => n.moduleId && n.moduleId === active.moduleId);
  return (root ?? (own.length === 1 ? own[0] : undefined))?.key;
}

/** A presentation projection of already authorized, feature-filtered owner groups. */
export type BusinessNavigation = {
  groups: NavGroup[];
  localModules: NavGroup[];
  workspaces: ReadonlyMap<BusinessWorkspaceId, Route[]>;
};

/** Entries have already passed the shell's feature and module gates. */
export function businessWorkspaceEntries(
  routes: readonly Route[],
  workspace: BusinessWorkspaceId,
): Route[] {
  return routes
    .flatMap((route) => {
      const contribution = route.nav?.workspace;
      return contribution?.id === workspace && !route.nav?.planned
        ? [{ route, order: contribution.order }]
        : [];
    })
    .sort((a, b) => a.order - b.order)
    .map(({ route }) => route);
}

/** One authoritative module assignment, independent of route ownership and licensing. */
export function businessNavigation(
  groups: readonly NavGroup[],
): BusinessNavigation {
  const chunks = new Map<string, Array<{ order: number; entries: Route[] }>>();
  const localModules: NavGroup[] = [];
  const workspaces = new Map<BusinessWorkspaceId, Route[]>();
  const add = (area: string, order: number, entries: Route[]) => {
    if (entries.length)
      chunks.set(area, [...(chunks.get(area) ?? []), { order, entries }]);
  };
  const relabel = (route: Route, label?: Label): Route =>
    label && route.nav ? { ...route, nav: { ...route.nav, label } } : route;
  const views = groups.flatMap((group) => group.entries);
  for (const id of Object.keys(BUSINESS_WORKSPACES) as BusinessWorkspaceId[]) {
    const definition = BUSINESS_WORKSPACES[id];
    const entries = businessWorkspaceEntries(views, id);
    const first = entries[0];
    if (!first?.nav) continue;
    workspaces.set(id, entries);
    add(definition.area, definition.order, [
      {
        ...first,
        nav: {
          ...first.nav,
          label: definition.label,
          icon: businessWorkspaceIcons[id],
        },
      },
    ]);
  }
  for (const group of groups) {
    const entries = group.entries.filter(
      (route) => route.nav && !route.nav.planned && !route.nav.workspace,
    );
    const definition = moduleDefinition(group.id);
    if (definition?.status === "implemented") {
      const nav = definition.navigation;
      if (nav.mode === "landing") {
        const root = entries.find(
          (route) => route.moduleId === group.id && route.path === "",
        );
        if (root) add(nav.area, nav.order, [relabel(root, nav.label)]);
        if (entries.length || group.settingsHref)
          localModules.push({ ...group, entries });
      } else {
        add(
          nav.area,
          nav.order,
          entries.map((route) =>
            relabel(
              route,
              nav.viewLabels?.[route.key] ??
                (route.moduleId === group.id && route.path === ""
                  ? nav.label
                  : undefined),
            ),
          ),
        );
        if (group.settingsHref) localModules.push({ ...group, entries: [] });
      }
    } else if (!definition) {
      for (const route of entries) {
        const nav = PLATFORM_NAVIGATION[route.key];
        if (nav) add(nav.area, nav.order, [relabel(route, nav.label)]);
      }
    }
  }
  return {
    groups: ["top", ...Object.keys(BUSINESS_AREAS)].flatMap((id) => {
      const entries = (chunks.get(id) ?? [])
        .sort((a, b) => a.order - b.order)
        .flatMap((chunk) => chunk.entries);
      return entries.length
        ? [
            {
              id,
              label:
                id === "top"
                  ? null
                  : BUSINESS_AREAS[id as keyof typeof BUSINESS_AREAS],
              entries,
            },
          ]
        : [];
    }),
    localModules,
    workspaces,
  };
}

const ownerModule = (route: Route) =>
  route.moduleId ??
  (moduleDefinition(navGroupOf(route)) ? navGroupOf(route) : undefined);

/** Presentation area only; availability comes from the projected navigation, never this lookup. */
export function businessAreaOf(
  active: Route | null | undefined,
): string | undefined {
  if (!active) return undefined;
  const owner = ownerModule(active);
  return owner
    ? moduleDefinition(owner)?.navigation.area
    : PLATFORM_NAVIGATION[active.key]?.area;
}

function businessWorkspaceView(nav: BusinessNavigation, active: Route) {
  for (const views of nav.workspaces.values()) {
    const view = views.find((route) => route.key === activeNavKey(active));
    const root = views[0];
    if (view && root) return { view, root };
  }
  return undefined;
}

export function businessActiveKey(
  nav: BusinessNavigation,
  active: Route | null | undefined,
): string | undefined {
  if (!active) return undefined;
  const entries = nav.groups.flatMap((group) => group.entries);
  const own = entries.find((entry) => entry.key === active.key);
  if (own) return own.key;
  const workspace = businessWorkspaceView(nav, active);
  if (workspace) return workspace.root.key;
  const parent = entries.find((entry) => entry.key === activeNavKey(active));
  if (parent) return parent.key;
  const owner = ownerModule(active);
  return owner && moduleDefinition(owner)?.navigation.mode === "landing"
    ? entries.find((entry) => entry.moduleId === owner && entry.path === "")
        ?.key
    : undefined;
}

export function localModuleNavigation(
  localModules: readonly NavGroup[],
  active: Route | null | undefined,
): NavGroup | undefined {
  return active
    ? localModules.find((group) => group.id === ownerModule(active))
    : undefined;
}

/** Prefer an effective visible variant's own entry over an inherited navKey. */
export function localActiveKey(
  group: NavGroup | undefined,
  active: Route | null | undefined,
): string | undefined {
  if (!group || !active) return undefined;
  return (
    group.entries.find((entry) => entry.key === active.key)?.key ??
    group.entries.find((entry) => entry.key === activeNavKey(active))?.key
  );
}

/** Same effective entries and labels as desktop, including opt-in Knowledge variants. */
export function businessMobileEntries(nav: BusinessNavigation): Route[] {
  const entries = new Map<string, Route>();
  for (const route of nav.localModules.flatMap((group) => group.entries))
    entries.set(route.key, route);
  for (const route of nav.groups.flatMap((group) => group.entries))
    if (!entries.has(route.key)) entries.set(route.key, route);
  return mobileEntries([...entries.values()], () => true);
}

/** Business area, direct/module entry, then effective local view or expert detail. */
export function businessBreadcrumbs(
  nav: BusinessNavigation,
  route: Route,
  table: RouteTable,
  locale: keyof Label,
): string[] {
  const mainKey = businessActiveKey(nav, route);
  const area = nav.groups.find((group) =>
    group.entries.some((entry) => entry.key === mainKey),
  );
  const main = area?.entries.find((entry) => entry.key === mainKey);
  const local = localModuleNavigation(nav.localModules, route);
  const visible = local?.entries.find((entry) => entry.key === route.key);
  const parent = route.navKey
    ? local?.entries.find((entry) => entry.key === route.navKey)
    : undefined;
  // The table is already feature-projected by the shell. Titles name URL-only expert views.
  const effective =
    table.routes.find((entry) => entry.key === route.key) ?? route;
  const trail = [area?.label?.[locale], main?.nav?.label[locale]];
  const workspace = businessWorkspaceView(nav, route);
  if (workspace) {
    trail.push(workspace.view.nav?.label[locale]);
    if (workspace.view.key !== route.key) trail.push(effective.title?.[locale]);
  } else if (visible && visible.key !== main?.key)
    trail.push(visible.nav?.label[locale]);
  else if (!visible && route.key !== main?.key) {
    if (parent && parent.key !== main?.key)
      trail.push(parent.nav?.label[locale]);
    trail.push(
      effective.title?.[locale] ?? effective.nav?.label[locale] ?? route.key,
    );
  }
  if (!trail.some(Boolean))
    trail.push(
      effective.title?.[locale] ?? effective.nav?.label[locale] ?? route.key,
    );
  return trail.filter(
    (part, index): part is string => Boolean(part) && part !== trail[index - 1],
  );
}
