import { describe, expect, it } from "vitest";
import {
  erpAreas,
  erpTargets,
} from "../../../../../packages/module-contracts/src/erp-navigation";
import { webRegistry } from "@/modules/registry";
import { buildNavGroups, businessNavigation } from "../shell/nav-groups";
import { projectHref, routeTable } from "../shell/routes";
import {
  activeErpTarget,
  erpNavigationTargets,
  erpOrigin,
  erpTargetHref,
  isErpRoute,
  isSalesWorkspace,
  projectErpNavigation,
} from "./navigation";

const table = routeTable(webRegistry);

const projectCenterHref = (area: string, ...segments: string[]) =>
  ["/manage/p/p-1", area, ...segments].join("/");
const routeFor = (key: string) =>
  table.routes.find((route) => route.key === key)!;
const active = (key: string, search = "", canReadConditions = true) =>
  activeErpTarget(
    routeFor(key),
    new URLSearchParams(search),
    canReadConditions,
  );

describe("ERP targets on the project route table", () => {
  it("links enabled pack stations to their project settings", () => {
    const targets = erpNavigationTargets({
      table, hrefOf: (key) => key, projectCenterHref, locale: "de",
      moduleShown: (id) => id === "packtisch",
    });
    expect(targets).toContainEqual(expect.objectContaining({
      id: "packtisch-settings",
      href: "/manage/p/p-1/modules/packtisch/settings",
    }));
  });
  it("resolves the narrowest supported filter and keeps the invoice bookmark", () => {
    const route = table.routes.find(({ key }) => key === "finance.invoices")!;
    expect(projectHref("p-1", route)).toBe("/p/p-1/finance/invoices");
    const params = new URLSearchParams(
      "direction=receivable&status=overdue&invoice=existing",
    );
    expect(activeErpTarget(route, params)?.id).toBe(
      "outgoing-invoices-overdue",
    );
    params.set("direction", "payable");
    expect(activeErpTarget(route, params)?.id).toBe("incoming-invoices");
  });

  it("opens authorized registered presets without carrying a prior record or filter", () => {
    const targets = erpNavigationTargets({
      table,
      projectCenterHref,
      hrefOf: (key) =>
        projectHref(
          "p-1",
          table.routes.find((route) => route.key === key)!,
        ),
      locale: "en",
      moduleShown: (id) => id === "purchasing",
    });
    const target = targets.find(({ id }) => id === "purchase-orders-partial")!;
    expect(target.href).toBe(
      "/p/p-1/purchasing/orders?status=partial&erpView=purchase-orders-partial",
    );
    expect(target.origin).toBe(
      "Procurement & suppliers · Purchase orders · Partially received",
    );
    expect(targets.some(({ id }) => id === "articles")).toBe(false);
  });

  it("opens Orders through the ERP Sales rail without a global navigation entry", () => {
    const route = table.routes.find(({ key }) => key === "sales-orders")!;
    expect(route.nav).toBeUndefined();
    expect(route.navKey).toBe("sales");
    expect(activeErpTarget(route, new URLSearchParams())?.id).toBe(
      "sales-orders",
    );
    const targetsFor = (moduleId: string) =>
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf: (key) =>
          projectHref(
            "p-1",
            table.routes.find((item) => item.key === key)!,
          ),
        locale: "en",
        moduleShown: (id) => id === moduleId,
      });
    expect(targetsFor("sales")).toContainEqual({
      id: "sales-orders",
      label: "Orders",
      origin: "Sales · Orders",
      href: "/p/p-1/sales/orders?erpView=sales-orders",
    });
    expect(targetsFor("finance").some(({ id }) => id === "sales-orders")).toBe(
      false,
    );
  });

  it("keeps the cockpit, native operations and all document contexts distinct", () => {
    expect(active("sales")?.id).toBe("sales-cockpit");
    expect(active("sales", "customer=invalid")?.id).toBe("sales-cockpit");
    expect(active("sales", "erpView=sales-operations")?.id).toBe(
      "sales-operations",
    );
    for (const key of ["customer", "offerDraft", "offerRevision"]) {
      expect(
        active("sales", key + "=ec401ecd-8373-49bc-b4f3-a51032ce4d12")?.id,
      ).toBe("sales-operations");
    }
    for (const [kind, list] of Object.entries({
      offer: "sales-offers",
      order: "sales-orders",
      confirmation: "sales-orders",
      delivery: "sales-deliveries",
      invoice: "sales-invoices",
    })) {
      expect(active("sales-record", "kind=" + kind)?.id).toBe(list);
      expect(active(list, "erpView=sales-cockpit")?.id).toBe(list);
    }
    expect(isSalesWorkspace(active("sales-customers")!)).toBe(false);
    expect(
      isSalesWorkspace(active("finance.invoices", "direction=receivable")!),
    ).toBe(false);
    expect(
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf: (key) =>
          projectHref(
            "p-1",
            table.routes.find((route) => route.key === key)!,
          ),
        locale: "de",
        moduleShown: (id) => id === "sales",
      })
        .filter(({ origin }) => origin.startsWith("Verkauf · "))
        .map(({ href }) => href),
    ).toEqual([
      "/p/p-1/sales?erpView=sales-cockpit",
      "/p/p-1/sales/offers?erpView=sales-offers",
      "/p/p-1/sales/orders?erpView=sales-orders",
      "/p/p-1/sales/deliveries?erpView=sales-deliveries",
      "/p/p-1/sales/invoices?erpView=sales-invoices",
      "/p/p-1/sales/backlog?erpView=sales-backlog",
      "/p/p-1/sales?erpView=sales-operations",
    ]);
  });

  it("opens project tax rates through ERP administration only with Inventory access", () => {
    const route = routeFor("inventory-tax-rates");
    const targetsFor = (moduleId: string) =>
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf: (key) => projectHref("p-1", routeFor(key)),
        locale: "de",
        moduleShown: (id) => id === moduleId,
      });
    expect(route.nav).toBeUndefined();
    expect(activeErpTarget(route, new URLSearchParams())?.id).toBe("tax-rates");
    expect(targetsFor("inventory")).toContainEqual({
      id: "tax-rates",
      label: "Steuersätze",
      origin: "Verwaltung · Steuersätze",
      href: "/p/p-1/inventory/tax-rates?erpView=tax-rates",
    });
    expect(targetsFor("finance").some(({ id }) => id === "tax-rates")).toBe(false);
  });

  it("groups Commerce views in the ERP rail and gates them with Commerce access", () => {
    const targetsFor = (...modules: string[]) =>
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf: (key) => projectHref("p-1", routeFor(key)),
        locale: "de",
        moduleShown: (id) => modules.includes(id),
        features: {
          commerceChannelContent: true,
          commerceChannelPricing: true,
          commerceChannelStock: true,
          commerceOrderImport: true,
          commerceOrderLifecycle: true,
        },
      }).filter(({ id }) => id.startsWith("commerce-"));
    const targets = targetsFor("commerce", "inventory", "sales");
    expect(targets.map(({ label }) => label)).toEqual([
      "E-Commerce-Übersicht",
      "Verkaufskanäle",
      "Plattformkonten",
      "Connector-Installationen",
      "Artikelzuordnungen",
      "Listings",
      "Kategoriezuordnungen",
      "Attributzuordnungen",
      "Kanalpreise",
      "Kanalregeln",
      "Bestandszuteilungen",
      "Reservierungen und Konflikte",
      "Bestellimporte",
      "Klärfälle",
      "Bestellabwicklung",
      "Synchronisation und Fehler",
      "Einstellungen",
    ]);
    expect(targets).toContainEqual({
      id: "commerce-clarifications",
      label: "Klärfälle",
      origin: "E-Commerce · Bestellungen · Klärfälle",
      href: "/p/p-1/commerce/clarifications?erpView=commerce-clarifications",
    });
    expect(targetsFor("inventory", "sales")).toEqual([]);
    expect(targetsFor("commerce").some(({ id }) => id === "commerce-listings")).toBe(false);
    expect(targetsFor("commerce", "inventory").some(({ id }) => id === "commerce-order-imports")).toBe(false);
    expect(active("commerce-channels")?.id).toBe("commerce-channels");
  });

  it("groups shipping configuration in Shipping and keeps manufacturers in administration", () => {
    const ids = [
      "shipping-methods", "shipping-prices", "shipping-rules", "shipping-classes",
      "shipping-carriers", "shipping-accounts", "shipping-senders", "shipping-packaging",
    ];
    expect(erpTargets.filter(({ group }) => group === "shippingSettings").map(({ id }) => id))
      .toEqual(ids);
    expect(erpTargets.filter(({ group }) => group === "shippingSettings").every(({ area }) => area === "shipping"))
      .toBe(true);
    expect(erpTargets.filter(({ area }) => area === "administration").map(({ id }) => id))
      .toEqual(expect.arrayContaining(["manufacturers", "brands"]));
    expect(erpTargets.filter(({ area, group }) => area === "shipping" && !group).map(({ id }) => id))
      .toEqual(["shipping-dashboard", "dispatch-workspace", "shipments", "supplier-dispatch"]);
  });

  it("exposes dispatch only with the pilot flag and both owning modules", () => {
    const targetsFor = (moduleIds: string[], enabled: boolean) =>
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf: (key) => projectHref("p-1", routeFor(key)),
        locale: "de",
        moduleShown: (id) => moduleIds.includes(id),
        features: { dispatchWorkspace: enabled },
      }).map(({ id }) => id);
    expect(targetsFor(["sales", "logistics"], true)).toContain("dispatch-workspace");
    expect(targetsFor(["sales", "logistics"], false)).not.toContain("dispatch-workspace");
    expect(targetsFor(["logistics"], true)).not.toContain("dispatch-workspace");
    expect(targetsFor(["logistics"], true)).toContain("shipments");
  });

  it("keeps stock and shipping workspaces favoritable and resolves bookmarks to the same target", () => {
    const ids = [
      "warehouse-overview", "stock-movements", "replenishment",
      "goods-receipts", "pick-lists", "stock-transfers", "stock-counts",
      "shipping-dashboard", "shipping-methods", "shipping-prices", "shipping-rules", "shipping-classes",
      "shipping-carriers", "shipping-accounts", "shipping-senders", "shipping-packaging",
    ];
    for (const id of ids) {
      const target = erpTargets.find((entry) => entry.id === id);
      expect(target?.pinnable, id).toBe(true);
      if (!target) throw new Error(`Missing ERP target ${id}`);
      const href = erpTargetHref(target, (key) => projectHref("p-1", routeFor(key)));
      expect(active(target.routeKey, href.split("?")[1])?.id).toBe(id);
    }

    expect(active("inventory", "view=stock&stockOperation=movements&erpView=stock-counts")?.id).toBe("stock-movements");
    expect(active("inventory", "view=stock&warehouseId=legacy")?.id).toBe("stock-overview");
    expect(active("inventory-article", "stockOperation=transfers")?.id).toBe("stock-transfers");
    expect(active("inventory-article", "stockOperation=invalid")?.id).toBe("articles");
    expect(active("inventory-warehouses")?.id).toBe("warehouses");
    expect(active("purchasing-orders", "order=legacy")?.id).toBe("purchase-orders");
    expect(active("sales-record", "kind=order&view=pick-lists")?.id).toBe("pick-lists");
    expect(active("sales-record", "kind=order")?.id).toBe("sales-orders");
    expect(active("logistics", "shipment=legacy")?.id).toBe("shipments");
    expect(active("logistics", "view=dispatch")?.id).toBe("dispatch-workspace");
    expect(active("logistics", "view=returns")?.id).toBe("customer-returns");
  });

  it("uses the ordered domain tree and preserves real targets and destinations", () => {
    expect(erpAreas.map(({ id }) => id)).toEqual([
      "dashboard",
      "article-catalog",
      "purchasing",
      "inventory",
      "customer-directory",
      "crm",
      "sales",
      "payments",
      "shipping",
      "returns",
      "commerce",
      "administration",
    ]);
    const ids = erpTargets.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const target of erpTargets) {
      expect(Boolean(routeFor(target.routeKey)?.component)).toBe(
        !target.settingsPath,
      );
    }
    const targets = erpNavigationTargets({
      table,
      projectCenterHref,
      hrefOf: (key) => projectHref("p-1", routeFor(key)),
      locale: "de",
      moduleShown: () => true,
    });
    expect(targets).toEqual(
      expect.arrayContaining([
        {
          id: "articles",
          label: "Artikelverwaltung",
          origin: "Artikel & Kategorien · Artikelverwaltung",
          href: "/p/p-1/inventory?erpView=articles",
        },
        {
          id: "suppliers",
          label: "Lieferanten",
          origin: "Beschaffung & Lieferanten · Lieferanten",
          href: "/p/p-1/purchasing?erpView=suppliers",
        },
        {
          id: "customers",
          label: "Kundenverwaltung",
          origin: "Kunden · Kundenverwaltung",
          href: "/p/p-1/sales/customers?erpView=customers",
        },
        {
          id: "payment-terms",
          label: "Zahlungsbedingungen",
          origin: "Verwaltung · Zahlungsbedingungen",
          href: "/manage/p/p-1/modules/finance/payment-conditions",
        },
      ]),
    );
    expect(isErpRoute(routeFor("settings"))).toBe(false);
    expect(isErpRoute(routeFor("sales-pricing"))).toBe(true);
    expect(isErpRoute(routeFor("inventory-units"))).toBe(true);
  });

  it("keeps the business partner favorite in CRM with its existing destination", () => {
    const hrefOf = (key: string) => projectHref("p-1", routeFor(key));
    const targetsFor = (moduleId: string) =>
      erpNavigationTargets({
        table,
        projectCenterHref,
        hrefOf,
        locale: "en",
        moduleShown: (id) => id === moduleId,
      });
    const target = active("crm-partners", "erpView=business-partners");
    expect(target).toMatchObject({
      id: "business-partners",
      area: "crm",
      pinnable: true,
    });
    expect(targetsFor("crm")).toContainEqual({
      id: "business-partners",
      label: "All business partners",
      origin: "CRM · All business partners",
      href: "/p/p-1/crm/partners?erpView=business-partners",
    });
    expect(
      targetsFor("sales").some(({ id }) => id === "business-partners"),
    ).toBe(false);
    expect(
      targetsFor("purchasing").some(({ id }) => id === "business-partners"),
    ).toBe(false);
  });

  it("derives the active context from the actual record and pricing view", () => {
    const id = "ec401ecd-8373-49bc-b4f3-a51032ce4d12";
    expect(active("inventory-article", "view=stock")?.id).toBe("articles");
    expect(active("sales-customers", "view=groups")?.id).toBe(
      "customer-groups",
    );
    expect(active("sales-customers", `view=groups&customer=${id}`)?.id).toBe(
      "customers",
    );
    expect(active("logistics-record", `kind=shipment&id=${id}`)?.id).toBe(
      "shipments",
    );
    expect(
      erpOrigin(active("logistics-record", `kind=return&id=${id}`)!, "de"),
    ).toBe("Retouren · Kundenretouren");
    expect(active("sales-pricing")?.id).toBe("article-prices");
    expect(active("sales-pricing", "pricingView=article")?.id).toBe(
      "article-prices",
    );
    expect(active("sales-pricing", `articleId=${id}`)?.id).toBe(
      "article-prices",
    );
    expect(active("sales-pricing", "pricingView=drafts")?.id).toBe(
      "discount-groups",
    );
    expect(active("sales-pricing", `customerId=${id}`)?.id).toBe(
      "customer-conditions",
    );
    expect(active("sales-pricing", "pricingView=conditions")?.id).toBe(
      "customer-conditions",
    );
    expect(active("sales-pricing", "pricingView=conditions", false)?.id).toBe(
      "article-prices",
    );
  });

  it("projects one ERP entry and retains the other business areas", () => {
    const modules = webRegistry.modules.map((module) => ({
      ...module,
      enabled: true,
    }));
    const groups = buildNavGroups(table.routes, modules);
    expect(
      groups.find(({ id }) => id === "project")?.entries.map(({ key }) => key),
    ).toContain("erp-dashboard");
    const navigation = projectErpNavigation(businessNavigation(groups));
    expect(
      navigation.groups
        .find(({ id }) => id === "erp-inventory")
        ?.entries.map(({ key }) => key),
    ).toEqual(["erp-dashboard"]);
    expect(
      navigation.groups
        .find(({ id }) => id === "finance-contracts")
        ?.entries.map(({ key }) => key),
    ).toEqual(expect.arrayContaining(["finance.bookings", "finance.review"]));
  });
});
