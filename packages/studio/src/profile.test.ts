import { describe, expect, it } from "vitest";
import {
  studioProfileDocumentSchema,
  studioProfilePolicy,
  studioProfileTiers,
  type StudioProfileCandidate,
} from "./profile.ts";
import {
  salesOrderReferenceKeys,
  salesOrderReferenceProfile,
  studioReferenceProfile,
} from "./profile-references.ts";
import { salesBacklogTable } from "./sales-backlog.ts";
import { salesCockpitTable } from "./sales-cockpit.ts";
import { salesDeliveryListTable } from "./sales-deliveries.ts";
import { salesInvoiceListTable } from "./sales-invoices.ts";
import { salesOfferListTable } from "./sales-offer-list.ts";
import { salesOrderListTable } from "./sales-order-list.ts";
import {
  salesOrderDetailStudioView,
  salesOrderQuickStudioView,
  salesOrderStudioComponentIds,
} from "./sales-order-record.ts";
import {
  profileTablePreferences,
  storeProfileTablePreferences,
} from "./profile-table.ts";
import {
  articleListTable,
  studioTableDefinitions,
} from "./table-references.ts";
import {
  partnerDetailStudioView,
  partnerQuickEditStudioView,
} from "./crm-partner.ts";
import {
  customerDetailStudioView,
  customerQuickStudioView,
} from "./sales-customer.ts";
import {
  supplierDetailStudioView,
  supplierQuickStudioView,
} from "./purchasing-supplier.ts";
import { quickArticleStudioView } from "./inventory-quick.ts";
import { fullArticleStudioView } from "./inventory-full.ts";
import { validateStudioLayout, walkStudioNodes } from "./layout.ts";
import {
  emptyStudioTablePreferences,
  projectStudioTableDefinition,
  validateStudioTableLayout,
} from "./table.ts";

const viewKey = articleListTable.viewKey;
const subject = {
  role: "editor" as const,
  userId: "member",
  moduleRoles: { purchasing: "viewer" as const },
};

function profile(
  id: string,
  config: Partial<StudioProfileCandidate["document"]> = {},
): StudioProfileCandidate {
  return {
    id,
    revision: 1,
    origin: "project",
    document: studioProfileDocumentSchema.parse({
      schemaVersion: 1,
      name: id,
      views: [{ kind: "table", viewKey, source: "standard" }],
      ...config,
    }),
  };
}

describe("Studio profile contracts", () => {
  it("uses user assignments, authorized choice, current module roles and per-view fallthrough", () => {
    const direct = profile("direct", {
      assignments: { userIds: [subject.userId], roles: [] },
      views: [],
    });
    const sales = profile("sales", { selectable: true });
    const purchase = profile("purchase", {
      assignments: {
        userIds: [],
        roles: [{ module: "purchasing", role: "viewer" }],
      },
    });
    const notEligible = profile("not-eligible", {
      assignments: {
        userIds: [],
        roles: [{ module: "purchasing", role: "editor" }],
      },
    });
    const { tiers } = studioProfileTiers(
      [purchase, direct, notEligible, sales],
      subject,
      sales.id,
      viewKey,
      "table",
    );
    expect(
      tiers.map(({ level, candidates }) => [
        level,
        candidates.map(({ id }) => id),
      ]),
    ).toEqual([
      ["user", []],
      ["choice", ["sales"]],
      ["role", ["purchase"]],
      ["project-profile", []],
      ["project", []],
      ["organization", []],
    ]);
    const revised = studioProfileTiers(
      [sales, purchase],
      { ...subject, moduleRoles: { purchasing: "none" } },
      purchase.id,
      viewKey,
      "table",
    );
    expect(revised.tiers.flatMap(({ candidates }) => candidates)).toEqual([]);
  });

  it("intersects policies without loosening locks or implicitly enabling personal forms", () => {
    expect(studioProfilePolicy().personalForm).toBe(false);
    expect(studioProfilePolicy({ personalForm: true }).personalForm).toBe(true);
    expect(
      studioProfilePolicy(
        { tableWidths: false, lockedNodeIds: ["b"] },
        { tableWidths: true, personalForm: true, lockedNodeIds: ["a", "b"] },
        { personalForm: false },
      ),
    ).toMatchObject({
      tableWidths: false,
      personalForm: false,
      lockedNodeIds: ["a", "b"],
    });
  });

  it("rejects duplicate views and prohibits assignments on the project default", () => {
    const entry = { viewKey, kind: "table", source: "standard" };
    expect(
      studioProfileDocumentSchema.safeParse({
        schemaVersion: 1,
        name: "test",
        views: [entry, entry],
      }).success,
    ).toBe(false);
    expect(
      studioProfileDocumentSchema.safeParse({
        schemaVersion: 1,
        name: "test",
        defaultForProject: true,
        assignments: { userIds: ["member"], roles: [] },
      }).success,
    ).toBe(false);
  });

  it("uses authorized Inventory and partner master registry keys in all three synthetic profiles", () => {
    for (const key of ["sales", "purchasing", "warehouse"] as const) {
      for (const locale of ["de", "en"] as const) {
        const document = studioReferenceProfile(key, locale);
        expect(document.selectable).toBe(false);
        expect(document.assignments).toEqual({ userIds: [], roles: [] });
        expect(
          document.views.some(({ viewKey }) =>
            viewKey.startsWith("sales.order."),
          ),
        ).toBe(false);
        expect(
          document.views.filter((view) =>
            view.viewKey.startsWith("inventory."),
          ),
        ).toHaveLength(3);
        for (const view of document.views) {
          expect(view.source).toBe("configuration");
          if (view.source !== "configuration") continue;
          const registration = [
            quickArticleStudioView,
            fullArticleStudioView,
            partnerDetailStudioView,
            partnerQuickEditStudioView,
            customerDetailStudioView,
            customerQuickStudioView,
            supplierDetailStudioView,
            supplierQuickStudioView,
          ].find(({ key }) => key === view.viewKey);
          if (registration)
            expect(
              validateStudioLayout(registration, view.configuration, "publish"),
            ).toMatchObject({ ok: true });
          else {
            const table = studioTableDefinitions.find(
              ({ viewKey }) => viewKey === view.viewKey,
            );
            expect(table).toBeDefined();
            if (!table) throw new Error("Missing registered profile table");
            expect(
              validateStudioTableLayout(table, view.configuration, "publish"),
            ).toMatchObject({ ok: true });
          }
        }
      }
    }
  });

  it("keeps the portable Inventory profiles publishable without pricing modules", () => {
    const inventoryOnly = projectStudioTableDefinition(
      articleListTable,
      ({ permission, requiresPermissions }) =>
        (!permission || permission.startsWith("inventory.")) &&
        (requiresPermissions ?? []).every((key) => key.startsWith("inventory.")),
    );
    expect(inventoryOnly).not.toBeNull();
    for (const role of ["sales", "purchasing", "warehouse"] as const) {
      const view = studioReferenceProfile(role, "en").views.find(({ viewKey }) => viewKey === articleListTable.viewKey);
      expect(view).toMatchObject({ kind: "table", source: "configuration" });
      if (view?.source !== "configuration" || !inventoryOnly)
        throw new Error("Missing Inventory table reference profile");
      expect(validateStudioTableLayout(inventoryOnly, view.configuration, "publish"))
        .toMatchObject({ ok: true });
    }
  });

  it("sets role-specific Orders priorities without changing project assignments or filtering out records", () => {
    const priorities = {
      sales: { section: "overview", column: "customerName" },
      warehouse: { section: "positions", column: "deliveryStatus" },
      accounting: { section: "documents", column: "invoiceStatus" },
    } as const;
    const keys = [
      salesOrderListTable.viewKey,
      salesOrderQuickStudioView.key,
      salesOrderDetailStudioView.key,
    ];
    for (const role of salesOrderReferenceKeys) {
      const { section, column } = priorities[role];
      for (const locale of ["de", "en"] as const) {
        const document = salesOrderReferenceProfile(
          role,
          locale,
          salesOrderListTable,
        );
        expect(document).toMatchObject({
          assignments: { roles: [], userIds: [] },
          selectable: false,
          defaultForProject: false,
        });
        expect(document.views.map(({ viewKey }) => viewKey)).toEqual(keys);
        expect(
          studioReferenceProfile(role, locale, new Set(keys)).views,
        ).toEqual(document.views);
        expect(studioReferenceProfile(role, locale, new Set()).views).toEqual(
          [],
        );
        for (const entry of document.views) {
          if (entry.source !== "configuration")
            throw new Error("Missing starter layout");
          if (entry.kind === "table") {
            const result = validateStudioTableLayout(
              salesOrderListTable,
              entry.configuration,
              "publish",
            );
            if (!result.ok) throw new Error(JSON.stringify(result.issues));
            expect(
              result.layout.columns
                .slice(0, 2)
                .map(({ id, visible }) => ({ id, visible })),
            ).toEqual([
              { id: "orderNumber", visible: true },
              { id: column, visible: true },
            ]);
            expect(result.layout.filters).toEqual(
              salesOrderListTable.standardLayout.filters,
            );
            expect(
              result.layout.columns.find(({ id }) => id === "paymentStatus")
                ?.visible,
            ).toBe(role === "accounting");
            continue;
          }
          const registration =
            entry.viewKey === salesOrderQuickStudioView.key
              ? salesOrderQuickStudioView
              : salesOrderDetailStudioView;
          const result = validateStudioLayout(
            registration,
            entry.configuration,
            "publish",
          );
          if (!result.ok) throw new Error(JSON.stringify(result.issues));
          const nodes = [...walkStudioNodes(result.layout.nodes)].map(
            ({ node }) => node,
          );
          expect(
            nodes.filter(
              (node) =>
                (node.kind === "tab" || node.kind === "navItem") &&
                node.isDefault,
            ),
          ).toMatchObject([{ id: section }]);
          expect(
            nodes.some(
              (node) =>
                node.kind === "registered" &&
                node.componentId === salesOrderStudioComponentIds.payments,
            ),
          ).toBe(role === "accounting");
        }
      }
    }
  });

  it("adds only the authorized role-related Sales tables in reference priority", () => {
    const related = [
      salesOfferListTable,
      salesCockpitTable,
      salesBacklogTable,
      salesDeliveryListTable,
      salesInvoiceListTable,
    ];
    const expected = {
      sales: [
        [
          salesOfferListTable,
          ["reference", "customerName", "status", "validThrough"],
        ],
        [salesCockpitTable, ["priority", "reference", "cause", "due"]],
      ],
      warehouse: [
        [salesBacklogTable, ["order", "article", "need", "available"]],
        [
          salesDeliveryListTable,
          ["reference", "orderReference", "deliveredOn", "kind"],
        ],
      ],
      accounting: [
        [
          salesInvoiceListTable,
          ["reference", "customerName", "documentStatus", "issuedOn"],
        ],
        [
          salesDeliveryListTable,
          ["reference", "orderReference", "deliveredOn", "kind"],
        ],
      ],
    } as const;

    for (const role of salesOrderReferenceKeys) {
      const legacy = salesOrderReferenceProfile(
        role,
        "en",
        salesOrderListTable,
      );
      const expanded = salesOrderReferenceProfile(
        role,
        "en",
        salesOrderListTable,
        undefined,
        related,
      );
      expect(expanded.views.slice(0, 3)).toEqual(legacy.views);
      expect(expanded.views.slice(3).map(({ viewKey }) => viewKey)).toEqual(
        expected[role].map(([table]) => table.viewKey),
      );
      expect(expanded).toMatchObject({
        defaultForProject: false,
        selectable: false,
        assignments: { userIds: [], roles: [] },
      });
      for (const [table, columns] of expected[role]) {
        const view = expanded.views.find(
          ({ viewKey }) => viewKey === table.viewKey,
        );
        if (view?.kind !== "table" || view.source !== "configuration")
          throw new Error("Missing role-related table");
        const result = validateStudioTableLayout(
          table,
          view.configuration,
          "publish",
        );
        if (!result.ok) throw new Error(JSON.stringify(result.issues));
        expect(
          result.layout.columns
            .filter(({ visible }) => visible)
            .slice(0, 4)
            .map(({ id }) => id),
        ).toEqual(columns);
        expect(result.layout.filters).toEqual(table.standardLayout.filters);
        expect(result.layout.sorting).toEqual(table.standardLayout.sorting);
      }
    }

    const limited = salesOrderReferenceProfile(
      "accounting",
      "en",
      salesOrderListTable,
      undefined,
      [salesDeliveryListTable],
    );
    expect(limited.views.slice(3).map(({ viewKey }) => viewKey)).toEqual([
      salesDeliveryListTable.viewKey,
    ]);
  });

  it("omits Finance from the Accounting starter when unavailable to its author", () => {
    const projected = projectStudioTableDefinition(
      salesOrderListTable,
      ({ permission }) => permission !== "finance.read",
    );
    if (!projected)
      throw new Error("Orders must remain available without Finance");
    const document = salesOrderReferenceProfile("accounting", "de", projected);
    expect(document.name).toBe("Aufträge · Buchhaltung");
    expect(document.views).toHaveLength(3);
    expect(JSON.stringify(document)).not.toContain("paymentStatus");
    expect(JSON.stringify(document)).not.toContain(
      salesOrderStudioComponentIds.payments,
    );
    const entry = document.views.find(({ kind }) => kind === "table");
    if (entry?.source !== "configuration")
      throw new Error("Missing projected Orders layout");
    expect(
      validateStudioTableLayout(projected, entry.configuration, "publish").ok,
    ).toBe(true);
  });

  it("uses the current base for locked preference dimensions and keeps saved views for later", () => {
    const base = articleListTable.standardLayout;
    const existing = {
      ...base,
      columns: base.columns.map((column, index) =>
        index === 0 ? { ...column, width: 389 } : column,
      ),
    };
    const previous = {
      ...emptyStudioTablePreferences,
      quick: existing,
      activeId: "named",
      defaultId: "named",
      views: [{ id: "named", name: "Existing saved view", layout: existing }],
    };
    const policy = studioProfilePolicy({
      tableWidths: false,
      tableViews: false,
      tableOrder: false,
    });
    const effective = profileTablePreferences(base, previous, policy);
    expect(effective.quick?.columns[0].width).toBe(base.columns[0].width);
    expect(effective.views).toEqual([]);
    const stored = storeProfileTablePreferences(
      base,
      effective,
      previous,
      policy,
    );
    expect(stored.quick?.columns[0].width).toBe(389);
    expect(stored.views).toEqual(previous.views);
    expect(stored.defaultId).toBe("named");
  });
});
