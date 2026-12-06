import {
  erpAreas,
  erpDashboard,
  erpGroups,
  erpTargets,
  type ErpTarget,
} from "../../../../../packages/module-contracts/src/erp-navigation";
import { moduleDefinition } from "../../../../../packages/module-contracts/src/catalog";
import type { Locale } from "@/lib/i18n";
import type { BusinessNavigation } from "../shell/nav-groups";
import type { Route, RouteTable } from "../shell/routes";

export const erpAreaId = "erp-inventory";

export function isErpRoute(route: Route | null): boolean {
  return (
    !!route &&
    (route.key === erpDashboard.routeKey ||
      erpTargets.some((target) => target.routeKey === route.key) ||
      moduleDefinition(route.moduleId ?? "")?.navigation.area === erpAreaId)
  );
}

export function erpTargetHref(
  target: ErpTarget,
  hrefOf: (key: string) => string,
) {
  const params = new URLSearchParams(target.query);
  params.set("erpView", target.id);
  return `${hrefOf(target.routeKey)}?${params}`;
}

/** Ordinary URLs remain valid. Specific supported query values take precedence. */
export function activeErpTarget(
  route: Route | null,
  params: Pick<URLSearchParams, "get">,
) {
  if (!route) return undefined;
  const direct = erpTargets.filter(({ routeKey }) => routeKey === route.key);
  const candidates = direct.length
    ? direct
    : erpTargets.filter(({ routeKey }) => routeKey === route.navKey);
  const exact = candidates
    .flatMap((target) => {
      const query = Object.entries(target.query ?? {});
      return query.length &&
        query.every(([key, value]) => params.get(key) === value)
        ? [{ target, specificity: query.length }]
        : [];
    })
    .sort((a, b) => b.specificity - a.specificity)[0]?.target;
  return exact ?? candidates.find(({ query }) => !query) ?? candidates[0];
}

export function erpOrigin(target: ErpTarget, locale: Locale): string {
  const area = erpAreas.find(({ id }) => id === target.area)?.label[locale];
  const parent = erpTargets.find(({ id }) => id === target.parentId)?.label[
    locale
  ];
  const group = target.group && erpGroups[target.group][locale];
  return [area, parent ?? group, target.label[locale]]
    .filter(Boolean)
    .join(" · ");
}

export function erpFavoriteTargets({
  table,
  hrefOf,
  locale,
  moduleShown,
}: {
  table: RouteTable;
  hrefOf: (key: string) => string;
  locale: Locale;
  moduleShown: (moduleId: string) => boolean;
}) {
  return erpTargets.flatMap((target) => {
    const route = table.routes.find(({ key }) => key === target.routeKey);
    if (
      !route?.component ||
      !target.requirements.every(({ moduleId }) => moduleShown(moduleId))
    )
      return [];
    return [
      {
        id: target.id,
        label: target.label[locale],
        origin: erpOrigin(target, locale),
        href: erpTargetHref(target, hrefOf),
      },
    ];
  });
}

/** Leave module ownership and deep links intact while giving ERP one global entry. */
export function projectErpNavigation(
  navigation: BusinessNavigation,
): BusinessNavigation {
  return {
    ...navigation,
    groups: navigation.groups.flatMap((group) => {
      const entries = group.entries.filter(
        (route) => route.key === erpDashboard.routeKey || !isErpRoute(route),
      );
      return entries.length ? [{ ...group, entries }] : [];
    }),
  };
}
