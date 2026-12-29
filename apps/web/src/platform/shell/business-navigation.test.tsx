import { describe, expect, it } from "vitest";
import {
  BUSINESS_AREAS,
  BUSINESS_WORKSPACES,
  PLATFORM_NAVIGATION,
  installedModuleDefinitions,
} from "../../../../../packages/module-contracts/src/catalog";
import { webRegistry } from "@/modules/registry";
import {
  buildNavGroups,
  businessNavigation,
  businessActiveKey,
  businessAreaOf,
  businessBreadcrumbs,
  businessMobileEntries,
  localModuleNavigation,
  localActiveKey,
  moduleSettingsHref,
  withSettingsLinks,
  withCenterEntry,
} from "./nav-groups";
import {
  moduleShown,
  projectHref,
  routeTable,
  routesForFeatures,
} from "./routes";

const table = routeTable(webRegistry);
const features = {
  agents: true,
  agentPlatform: true,
  googleDrive: true,
  workOrders: true,
  appDecisions: true,
};
const modules = (off: string[] = []) =>
  webRegistry.modules.map((module) => ({
    ...module,
    enabled: !off.includes(module.id),
  }));
function fixture(off: string[] = [], extra: Record<string, boolean> = {}) {
  const effective = {
    ...table,
    routes: routesForFeatures(table.routes, { ...features, ...extra }),
  };
  const owners = withCenterEntry(
    withSettingsLinks(
      buildNavGroups(effective.routes, modules(off)),
      webRegistry.modules.map((module) => ({
        id: module.id,
        settingsSection: module.settings?.[0]?.tab.key,
      })),
      moduleSettingsHref({
        projectId: "project-id",
        platformKeys: ["integrations"],
      }),
    ),
  );
  return { effective, owners, nav: businessNavigation(owners) };
}
const route = (key: string) => table.routes.find((entry) => entry.key === key)!;

describe("business navigation projection", () => {
  it("maps metadata only to registered views and keeps every implemented product assigned", () => {
    for (const definition of installedModuleDefinitions) {
      const owned = table.routes.filter(
        (entry) => entry.moduleId === definition.id,
      );
      expect(BUSINESS_AREAS[definition.navigation.area]).toBeDefined();
      if (definition.id === "representatives") {
        expect(owned).toEqual([]);
        continue;
      }
      expect(owned.length).toBeGreaterThan(0);
      if (definition.navigation.mode === "landing")
        expect(owned.some((entry) => entry.path === "" && entry.nav)).toBe(
          true,
        );
      for (const key of Object.keys(definition.navigation.viewLabels ?? {})) {
        expect(
          owned.some((entry) => entry.key === key && entry.nav),
          `${definition.id}: ${key}`,
        ).toBe(true);
      }
    }
    for (const key of Object.keys(PLATFORM_NAVIGATION)) {
      expect(
        table.routes.some(
          (entry) => entry.key === key && entry.moduleId === null,
        ),
      ).toBe(true);
    }
  });

  it("renders only overview and chat above the exact eleven ordered areas", () => {
    const { nav } = fixture();
    expect(nav.groups.map((group) => group.id)).toEqual([
      "top",
      ...Object.keys(BUSINESS_AREAS),
    ]);
    expect(nav.groups[0].entries.map((entry) => entry.key)).toEqual([
      "home",
      "chat",
    ]);
    expect(
      nav.groups
        .flatMap((group) => group.entries)
        .some((entry) => entry.nav?.planned),
    ).toBe(false);
    expect(nav.groups.some((group) => group.settingsHref)).toBe(false);
    const labels = (id: string, locale: "en" | "de") =>
      nav.groups
        .find((group) => group.id === id)!
        .entries.map((entry) => entry.nav!.label[locale]);
    expect(labels("marketing", "de")).toEqual([
      "Marketingsteuerung",
      "Social Media",
      "Werbung",
      "Analytics",
      "Website-Inhalte",
      "SEO",
    ]);
    expect(labels("communication", "de")).toEqual([
      "Postfächer",
      "Zusammenarbeit",
    ]);
    expect(labels("erp-inventory", "de")).toEqual([
      "ERP-Dashboard",
      "Kunden & Lieferanten",
      "Vertrieb",
      "Preise",
      "Artikel & Lager",
      "Hersteller",
      "Marken",
      "Warengruppen",
      "Artikel-Tags",
      "Artikelmerkmale",
      "Variantengruppen",
      "Lager und Lagerplätze",
      "Versand & Retouren",
      "E-Commerce",
      "Packtische",
    ]);
    expect(labels("finance-contracts", "de")).toEqual([
      "Übersicht",
      "Belegprüfung",
      "Buchungen",
      "Rechnungen",
      "Wiederkehrende Kosten",
      "Berichte",
      "Verträge & Lizenzen",
    ]);
    expect(labels("project-management", "de")).toEqual([
      "Übersicht",
      "Vorhaben",
      "Board",
      "Aufgaben",
      "Meilensteine",
      "Meine Aufgaben",
      "Berichte und Eingang",
      "Issues & Releases",
    ]);
    expect(labels("support-service", "de")).toEqual([
      "Übersicht",
      "Tickets",
      "Supportkontakte",
      "Statistiken",
      "Kundenportal",
    ]);
    expect(labels("people", "de")).toEqual(["Mitarbeiter & Zeiterfassung"]);
    expect(labels("operations-quality", "de")).toEqual([
      "Betriebsmittel",
      "Qualitätsmanagement",
    ]);
    expect(labels("knowledge-documents", "de")).toEqual([
      "Projektwissen",
      "Google Drive",
    ]);
    expect(labels("system", "de")).toEqual([
      "Verwaltung",
      "Betrieb & Diagnose",
    ]);
    expect(labels("ai-automation", "en")).toEqual([
      "Agents",
      "App approvals",
      "Activity log",
    ]);
  });

  it("projects actual local views and preserves module ownership, routes and count semantics", () => {
    const { nav, owners } = fixture();
    expect(
      nav.localModules
        .filter((group) => group.entries.length)
        .map((group) => group.id)
        .sort(),
    ).toEqual([
      "ads",
      "analytics",
      "cms",
      "commerce",
      "issues",
      "knowledge",
      "marketing",
      "seo",
      "social",
    ]);
    for (const local of nav.localModules.filter(
      (group) => group.entries.length,
    )) {
      expect(local.entries).toEqual(
        owners.find((group) => group.id === local.id)!.entries,
      );
    }
    for (const projected of nav.groups.flatMap((group) => group.entries)) {
      const original = table.routes.find(
        (entry) => entry.key === projected.key,
      )!;
      expect(projected.moduleId).toBe(original.moduleId);
      expect(projected.navGroup).toBe(original.navGroup);
      expect(projected.segments).toEqual(original.segments);
      expect(projected.nav?.count).toEqual(original.nav?.count);
    }
    const marketing = nav.localModules.find(
      (group) => group.id === "marketing",
    )!;
    expect(marketing.entries.some((entry) => entry.key === "approvals")).toBe(
      true,
    );
    expect(
      nav.groups
        .find((group) => group.id === "ai-automation")!
        .entries.some((entry) => entry.key === "decisions"),
    ).toBe(true);
    expect(
      nav.groups
        .find((group) => group.id === "marketing")!
        .entries.some((entry) => entry.key === "approvals"),
    ).toBe(false);
  });

  it("shows Packtisch only for an effectively enabled owner", () => {
    expect(moduleShown(undefined, "packtisch", true, "owner")).toBe(false);
    expect(moduleShown([{ id: "packtisch", enabled: true, effectiveEnabled: false, access: "owner" }], "packtisch", true, "owner")).toBe(false);
    expect(moduleShown([{ id: "packtisch", enabled: true, effectiveEnabled: true, access: "editor" }], "packtisch", true, "owner")).toBe(false);
    expect(moduleShown([{ id: "packtisch", enabled: true, effectiveEnabled: true, access: "owner" }], "packtisch", true, "owner")).toBe(true);
    expect(fixture(["packtisch"]).nav.groups.flatMap((group) => group.entries.map(({ key }) => key))).not.toContain("packtisch");
  });

  it("independently gates every area entry, omits empty areas and does not restore feature-hidden routes", () => {
    const { nav } = fixture([
      "marketing",
      "social",
      "ads",
      "analytics",
      "cms",
      "seo",
      "finance",
      "hr",
      "sales",
    ]);
    expect(nav.groups.map((group) => group.id)).not.toContain("marketing");
    expect(nav.groups.map((group) => group.id)).not.toContain("people");
    expect(
      nav.groups
        .find((group) => group.id === "finance-contracts")!
        .entries.map((entry) => entry.key),
    ).toEqual(["contracts"]);
    expect(
      nav.groups
        .find((group) => group.id === "erp-inventory")!
        .entries.map((entry) => entry.key),
    ).toEqual([
      "erp-dashboard",
      "purchasing-suppliers",
      "inventory",
      "inventory-manufacturers",
      "inventory-brands",
      "inventory-item-groups",
      "inventory-article-tags",
      "inventory-attributes",
      "inventory-variant-groups",
      "inventory-warehouses",
      "logistics",
      "commerce-overview",
      "packtisch",
    ]);
    expect(businessActiveKey(nav, route("content"))).toBeUndefined();
    expect(
      localModuleNavigation(nav.localModules, route("content")),
    ).toBeUndefined();
    const hidden = fixture([], {
      agents: false,
      agentPlatform: false,
      googleDrive: false,
      workOrders: false,
    }).nav;
    expect(
      hidden.localModules
        .flatMap((group) => group.entries)
        .map((entry) => entry.key),
    ).not.toContain("marketing-plans");
    const keys = hidden.groups.flatMap((group) =>
      group.entries.map((entry) => entry.key),
    );
    for (const key of ["agents", "drive", "activity"])
      expect(keys).not.toContain(key);
  });

  it.each(webRegistry.modules.map((module) => module.id))(
    "uses only the permitted navigation for independently enabled %s",
    (id) => {
      const { nav } = fixture(
        webRegistry.modules
          .filter((module) => module.id !== id)
          .map((module) => module.id),
      );
      const businessEntries = nav.groups
        .flatMap((group) => group.entries)
        .filter((entry) => entry.moduleId);
      if (id === "representatives") {
        expect(businessEntries).toEqual([]);
        expect(nav.localModules).toEqual([]);
        return;
      }
      expect(businessEntries.length).toBeGreaterThan(0);
      expect(new Set(businessEntries.map((entry) => entry.moduleId))).toEqual(
        new Set([id]),
      );
      expect(nav.localModules.every((group) => group.id === id)).toBe(true);
    },
  );

  it("uses the highest-priority authorized view and preserves every contributed URL", () => {
    const { nav, effective } = fixture();
    const workspace = BUSINESS_WORKSPACES["customers-suppliers"];
    const choices = nav.workspaces.get("customers-suppliers")!;
    expect(choices.map((view) => projectHref("project-id", view))).toEqual([
      "/p/project-id/sales/customers",
      "/p/project-id/purchasing",
      "/p/project-id/crm/partners",
      "/p/project-id/crm",
    ]);
    const visible = nav.groups
      .find((group) => group.id === workspace.area)!
      .entries.filter((entry) => entry.nav?.workspace);
    expect(visible.map((entry) => entry.key)).toEqual(["sales-customers"]);
    for (const view of choices) {
      expect(businessActiveKey(nav, view)).toBe("sales-customers");
      expect(businessBreadcrumbs(nav, view, effective, "de")).toEqual([
        "ERP & Warenwirtschaft",
        workspace.label.de,
        view.nav!.label.de,
      ]);
    }
    const orders = route("purchasing-orders");
    expect(businessActiveKey(nav, orders)).toBe("sales-customers");
    expect(businessBreadcrumbs(nav, orders, effective, "en")).toEqual([
      "ERP & inventory",
      workspace.label.en,
      "Suppliers",
      "Purchase orders",
    ]);
    expect(businessActiveKey(nav, route("sales-record"))).toBe("sales");
  });

  it("filters workspace links by effective activation and the member's module access", () => {
    const states = [
      { id: "crm", enabled: true, effectiveEnabled: true, access: "viewer" },
      { id: "sales", enabled: true, effectiveEnabled: true, access: "editor" },
      {
        id: "purchasing",
        enabled: true,
        effectiveEnabled: false,
        access: "owner",
      },
    ];
    const projectModules = webRegistry.modules.map((module) => ({
      ...module,
      enabled: moduleShown(states, module.id, module.optIn, module.minAccess),
    }));
    const nav = businessNavigation(
      buildNavGroups(table.routes, projectModules),
    );
    expect(
      nav.workspaces.get("customers-suppliers")?.map((entry) => entry.key),
    ).toEqual(["sales-customers"]);
    expect(businessActiveKey(nav, route("crm"))).toBeUndefined();
    expect(businessActiveKey(nav, route("purchasing-orders"))).toBeUndefined();

    const off = fixture(["sales", "purchasing", "crm"]).nav;
    expect(off.workspaces.has("customers-suppliers")).toBe(false);
    expect(
      off.groups
        .flatMap((group) => group.entries)
        .some((entry) => entry.nav?.workspace),
    ).toBe(false);
  });

  it("keeps qualified settings links local, including settings-only direct modules", () => {
    const { nav, owners } = fixture();
    for (const owner of owners.filter((group) => group.settingsHref)) {
      expect(
        nav.localModules.find((group) => group.id === owner.id)?.settingsHref,
      ).toBe(owner.settingsHref);
    }
    const mail = nav.localModules.find((group) => group.id === "webmail")!;
    expect(mail.entries).toEqual([]);
    expect(mail.settingsHref).toBe(
      "/manage/p/project-id/modules/webmail/settings",
    );
    expect(localModuleNavigation(nav.localModules, route("webmail"))).toBe(
      mail,
    );
  });

  it("uses effective local variants, expert titles and direct area labels in breadcrumbs", () => {
    const { nav, effective } = fixture([], { knowledgeWorkspace: true });
    const knowledge = nav.localModules.find(
      (group) => group.id === "knowledge",
    )!;
    expect(knowledge.entries.map((entry) => entry.key)).toEqual([
      "knowledge",
      "knowledge-sources",
      "knowledge-review",
    ]);
    expect(localActiveKey(knowledge, route("knowledge-review"))).toBe(
      "knowledge-review",
    );
    expect(businessActiveKey(nav, route("knowledge-review"))).toBe("knowledge");
    expect(
      businessBreadcrumbs(nav, route("knowledge-review"), effective, "de"),
    ).toEqual(["Wissen & Dokumente", "Projektwissen", "Zu prüfen"]);
    expect(
      businessBreadcrumbs(nav, route("knowledge-health"), effective, "en"),
    ).toEqual([
      "Knowledge & documents",
      "Project knowledge",
      route("knowledge-health").title!.en,
    ]);
    expect(
      businessBreadcrumbs(nav, route("finance.recurring"), effective, "de"),
    ).toEqual(["Finanzen & Verträge", "Wiederkehrende Kosten"]);
    expect(businessActiveKey(nav, route("approvals"))).toBe(
      "marketing-overview",
    );
    expect(businessAreaOf(route("approvals"))).toBe("marketing");
    expect(businessAreaOf(route("decisions"))).toBe("ai-automation");
  });

  it("retains a localized breadcrumb for an expert URL hidden by a feature flag", () => {
    const { nav, effective } = fixture([], { agents: false });
    expect(
      businessBreadcrumbs(nav, route("marketing-plans"), effective, "de").at(
        -1,
      ),
    ).toBe("Pläne");
  });

  it("does not highlight Overview for an unavailable platform destination", () => {
    const { nav, effective } = fixture([], { appDecisions: false });
    const decisions = effective.routes.find(
      (entry) => entry.key === "decisions",
    )!;
    expect(businessActiveKey(nav, decisions)).toBeUndefined();
  });

  it("preserves ranked mobile shortcuts and Knowledge's effective mobile variant", () => {
    expect(
      businessMobileEntries(fixture().nav).map((entry) => entry.key),
    ).toEqual(["home", "chat", "support-tickets", "approvals"]);
    expect(
      businessMobileEntries(fixture(["support"]).nav).map((entry) => entry.key),
    ).toEqual(["home", "chat", "approvals", "marketing-plans"]);
    const mobile = businessMobileEntries(
      fixture(["support", "marketing", "work"], { knowledgeWorkspace: true })
        .nav,
    );
    const knowledge = mobile.find((entry) => entry.key === "knowledge")!;
    expect(knowledge.nav?.mobile).toEqual({ en: "Knowledge", de: "Wissen" });
    expect(knowledge.nav?.label).toEqual({
      en: "Project knowledge",
      de: "Projektwissen",
    });
  });
});
