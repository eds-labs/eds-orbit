import { describe, expect, it } from "vitest";
import {
  studioProfileDocumentSchema,
  studioProfilePolicy,
  studioProfileTiers,
  type StudioProfileCandidate,
} from "./profile.ts";
import { studioReferenceProfile } from "./profile-references.ts";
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
import { validateStudioLayout } from "./layout.ts";
import {
  emptyStudioTablePreferences,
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
