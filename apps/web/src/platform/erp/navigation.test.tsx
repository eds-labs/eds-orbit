import { describe, expect, it } from "vitest";
import { webRegistry } from "@/modules/registry";
import { buildNavGroups, businessNavigation } from "../shell/nav-groups";
import { projectHref, routeTable } from "../shell/routes";
import {
  activeErpTarget,
  erpFavoriteTargets,
  isSalesWorkspace,
  projectErpNavigation,
} from "./navigation";

const table = routeTable(webRegistry);

describe("ERP targets on the project route table", () => {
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
    const targets = erpFavoriteTargets({
      table,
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
      "Purchasing · Purchase orders · Partially received",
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
      erpFavoriteTargets({
        table,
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
    const active = (key: string, search = "") =>
      activeErpTarget(
        table.routes.find((route) => route.key === key)!,
        new URLSearchParams(search),
      );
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
      erpFavoriteTargets({
        table,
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
