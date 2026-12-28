import { z } from "zod";
import {
  erpAreas,
  erpDashboard,
  erpGroups,
  erpTargets,
  isStockOperation,
  stockOperationTargets,
  type ErpTarget,
} from "../../../../../packages/module-contracts/src/erp-navigation";
import { moduleDefinition } from "../../../../../packages/module-contracts/src/catalog";
import type { Locale } from "@/lib/i18n";
import type { BusinessNavigation } from "../shell/nav-groups";
import type { Route, RouteTable } from "../shell/routes";

export const erpAreaId = "erp-inventory";

export const erpDataTransfer = {
  routeKey: "erp-data-transfer",
  path: "erp-data-transfer",
  label: { en: "CSV import and export", de: "CSV-Import und -Export" },
  menuLabel: { en: "Import / Export", de: "Import / Export" },
} as const;

export type ErpTransferField = {
  key: string;
  label: string | Record<Locale, string>;
  required?: boolean;
};

export type ErpTransferDataset = {
  key: string;
  label: ErpTransferField["label"];
  fields: ErpTransferField[];
  canImport: boolean;
  canExport: boolean;
};

export type ErpTransferCatalog = {
  datasets: ErpTransferDataset[];
  mappingAi?: boolean;
};

export const erpDataTransferPath = (projectId: string) =>
  `/projects/${projectId}/erp/data-transfer`;

export function isErpRoute(route: Route | null): boolean {
  return (
    !!route &&
    (route.key === erpDashboard.routeKey ||
      route.key === erpDataTransfer.routeKey ||
      erpTargets.some(
        (target) => !target.settingsPath && target.routeKey === route.key,
      ) ||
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

export function salesOperationsRequested(params: Pick<URLSearchParams, "get">) {
  return (
    params.get("erpView") === "sales-operations" ||
    ["offerDraft", "offerRevision", "customer"].some(
      (key) => z.uuid().safeParse(params.get(key)).success,
    )
  );
}

export function isSalesWorkspace(target: ErpTarget) {
  return (
    target.area === "sales" &&
    target.requirements.some(({ moduleId }) => moduleId === "sales")
  );
}

export function customerGroupsRequested(params: Pick<URLSearchParams, "get">) {
  return (
    params.get("view") === "groups" &&
    ["customer", "quickCustomer", "addCustomer"].every(
      (key) => !params.get(key),
    )
  );
}

const pricingId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function salesPricingId(value: string | null) {
  return value && pricingId.test(value) ? value : undefined;
}

export function salesPricingSection(
  params: Pick<URLSearchParams, "get">,
  canReadConditions: boolean,
) {
  const view = params.get("pricingView");
  if (view === "drafts" || view === "article") return view;
  if (
    canReadConditions &&
    (view === "conditions" ||
      salesPricingId(params.get("customerId")) ||
      salesPricingId(params.get("groupId")))
  )
    return "conditions";
  return salesPricingId(params.get("articleId")) ? "article" : "lists";
}

/** Ordinary URLs remain valid. Specific supported query values take precedence. */
export function activeErpTarget(
  route: Route | null,
  params: Pick<URLSearchParams, "get">,
  canReadConditions = true,
) {
  if (!route) return undefined;
  if (route.key === "sales") {
    const id = salesOperationsRequested(params)
      ? "sales-operations"
      : "sales-cockpit";
    return erpTargets.find((target) => target.id === id);
  }
  if (route.key === "sales-record") {
    if (params.get("kind") === "order" && params.get("view") === "pick-lists") {
      return erpTargets.find(({ id }) => id === "pick-lists");
    }
    const list = new Map([
      ["offer", "sales-offers"],
      ["order", "sales-orders"],
      ["confirmation", "sales-orders"],
      ["delivery", "sales-deliveries"],
      ["invoice", "sales-invoices"],
    ]).get(params.get("kind") ?? "");
    return erpTargets.find((target) => target.id === list);
  }
  if (route.key === "inventory-article") {
    const operation = params.get("stockOperation");
    const targetId = isStockOperation(operation) ? stockOperationTargets[operation].id : "articles";
    return erpTargets.find(({ id }) => id === targetId);
  }
  if (route.key === "logistics-record") {
    const id =
      params.get("kind") === "return" ? "customer-returns" : "shipments";
    return erpTargets.find((target) => target.id === id);
  }
  if (route.key === "sales-customers") {
    const id = customerGroupsRequested(params)
      ? "customer-groups"
      : "customers";
    return erpTargets.find((target) => target.id === id);
  }
  if (route.key === "sales-pricing") {
    const id = {
      article: "article-prices",
      lists: "article-prices",
      conditions: "customer-conditions",
      drafts: "discount-groups",
    }[salesPricingSection(params, canReadConditions)];
    return erpTargets.find((target) => target.id === id);
  }
  const direct = erpTargets.filter(
    ({ routeKey, settingsPath }) => !settingsPath && routeKey === route.key,
  );
  const candidates = direct.length
    ? direct
    : erpTargets.filter(
        ({ routeKey, settingsPath }) =>
          !settingsPath && routeKey === route.navKey,
      );
  const exact = candidates
    .flatMap((target) => {
      const query = Object.entries(target.query ?? {});
      return query.length &&
        query.every(([key, value]) => params.get(key) === value)
        ? [{ target, specificity: query.length }]
        : [];
    })
    .sort((a, b) => b.specificity - a.specificity)[0]?.target;
  if (route.key === "logistics")
    return exact ?? candidates.find(({ id }) => id === "shipments");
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

export function erpNavigationTargets({
  table,
  hrefOf,
  projectCenterHref,
  locale,
  moduleShown,
  features,
}: {
  table: RouteTable;
  hrefOf: (key: string) => string;
  projectCenterHref: (area: string, ...segments: string[]) => string;
  locale: Locale;
  moduleShown: (moduleId: string) => boolean;
  features?: Record<string, boolean>;
}) {
  return erpTargets.flatMap((target) => {
    const route = table.routes.find(({ key }) => key === target.routeKey);
    if (
      (!target.settingsPath && !route?.component) ||
      (target.feature && features?.[target.feature] !== true) ||
      !target.requirements.every(({ moduleId }) => moduleShown(moduleId))
    )
      return [];
    return [
      {
        id: target.id,
        label: target.label[locale],
        origin: erpOrigin(target, locale),
        href: target.settingsPath
          ? projectCenterHref(...target.settingsPath)
          : erpTargetHref(target, hrefOf),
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
