import { describe, expect, it } from "vitest";
import { webRegistry } from "@/modules/registry";
import { buildNavGroups, businessNavigation } from "../shell/nav-groups";
import { projectHref, routeTable } from "../shell/routes";
import {
  activeErpTarget,
  erpFavoriteTargets,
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
