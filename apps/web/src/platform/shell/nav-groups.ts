import { moduleDefinition, MODULE_GROUPS } from "../../../../../packages/module-contracts/src/catalog";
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
} from "./routes";
import type { Label } from "./types";

// The grouped navigation model of the sidebar and the mobile bar (UI
// restructure): pure, so the shell only renders what it returns.

export type NavGroup = {
  /** "top", a module id, or "project". */
  id: string;
  /** Null for "top"; a module's display name; "Project" for "project". */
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
