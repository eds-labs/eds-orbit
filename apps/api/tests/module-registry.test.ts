import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { moduleRegistry, modules } from "../src/modules/registry.ts";
import { SALES_DOCUMENT_DISPATCH_KIND } from "../src/modules/sales/manifest.ts";

/** Repository-relative TypeScript sources below `dir`, tests excluded. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

/** Kinds from same-file filter builders passed as a raw entity query's where. */
function entityFilterKinds(text: string, constants: ReadonlyMap<string, string>) {
  const filters = new Map<string, string>();
  // A filter can spread its tenant scope before declaring the kind.
  for (const match of text.matchAll(
    /\bconst\s+(\w+)\s*=\s*\([^)]*\)\s*=>\s*\(\{\s*(?:\.\.\.\w+\([^)]*\)\s*,\s*)*kind:\s*(?:"([a-z_]+)"|([A-Z_]+))(?=\s*[,}])/g,
  )) {
    const [, filter, literal, name] = match;
    filters.set(filter!, literal ?? constants.get(name!) ?? `<unknown constant ${name}>`);
  }

  const kinds = [];
  for (const match of text.matchAll(
    /\.entity\.(?:findFirst|findFirstOrThrow|findMany|count|updateMany|deleteMany)\(\s*\{\s*where:\s*(\w+)\s*\(/g,
  )) {
    const kind = filters.get(match[1]!);
    if (kind) kinds.push(kind);
  }
  return kinds;
}

/**
 * Entity kinds the code reads or writes: literal kind arguments of the entity
 * helpers, string constants passed to them, and kind filters of raw
 * tx.entity queries.
 */
function usedKinds() {
  const kinds = new Set<string>();
  const files = [
    ...sources("apps/api/src"),
    ...sources("apps/worker/src"),
    ...sources("packages/knowledge/src"),
  ];
  // Exported kind constants, such as CONNECTION_KIND, are used elsewhere.
  const exported = new Map(
    files.flatMap((file) =>
      [
        ...readFileSync(file, "utf8").matchAll(
          /\bexport const ([A-Z_]+)\s*=\s*"([a-z_]+)";/g,
        ),
      ].map((m) => [m[1]!, m[2]!] as const),
    ),
  );
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const constants = new Map([
      ...exported,
      ...[...text.matchAll(/\bconst ([A-Z_]+) = "([a-z_]+)";/g)].map(
        (m) => [m[1]!, m[2]!] as const,
      ),
    ]);
    for (const m of text.matchAll(
      /\b(?:create|list|entity)\(\s*\w+\s*,\s*[^,()]+,\s*("([a-z_]+)"|([A-Z_]+))\s*[,)]/g,
    ))
      kinds.add(m[2] ?? constants.get(m[3]!) ?? `<unknown constant ${m[3]}>`);
    for (const kind of entityFilterKinds(text, constants)) kinds.add(kind);
    for (const query of text.matchAll(
      /\.entity\.(?:create|findFirst|findFirstOrThrow|findMany|count|updateMany|deleteMany)\(\s*\{[\s\S]{0,400}?\bkind:\s*(?:"([a-z_]+)"|\{\s*in:\s*\[([^\]]+)\])/g,
    )) {
      if (query[1]) kinds.add(query[1]);
      for (const k of (query[2] ?? "").matchAll(/"([a-z_]+)"/g))
        kinds.add(k[1]!);
    }
  }
  return kinds;
}

/** Table names of the Prisma schema (the @@map name where set). */
function schemaTables() {
  const schema = readFileSync("packages/db/prisma/schema.prisma", "utf8");
  return [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(
    (m) => /@@map\("([^"]+)"\)/.exec(m[2]!)?.[1] ?? m[1]!,
  );
}

describe("static module registry", () => {
  const registry = moduleRegistry();

  it("validates and orders marketing after knowledge", () => {
    expect(new Set(modules.map((m) => m.id))).toEqual(new Set([
      "knowledge", "marketing", "support", "finance", "work", "issues", "social", "webmail", "ads", "cms", "seo", "analytics",
      "crm", "sales", "inventory", "purchasing", "logistics", "contracts", "customer-portal", "hr", "assets", "quality", "collaboration", "representatives",
    ]));
    expect(registry.order.indexOf("marketing")).toBeGreaterThan(registry.order.indexOf("knowledge"));
    expect(registry.kindOwner.get("analytics_sites")).toBe("analytics");
    expect(registry.collectionKinds).not.toContain("analytics_sites");
    expect(registry.unexportedKinds).toContain("analytics_sites");
    expect(registry.tableOwner.get("CrmCompany")).toBe("crm");
    expect(registry.tableOwner.get("FinanceSaleOrder")).toBe("sales");
    expect(registry.tableOwner.get("SalesPickConfirmation")).toBe("sales");
    expect(registry.tableOwner.get("FinanceStockItem")).toBe("inventory");
    expect(registry.tableOwner.get("InventoryStockTransfer")).toBe("inventory");
    expect(registry.tableOwner.get("InventoryStockTransferEvent")).toBe("inventory");
    expect(registry.tableOwner.get("InventoryCountSession")).toBe("inventory");
    expect(registry.tableOwner.get("InventoryCountLine")).toBe("inventory");
    expect(registry.tableOwner.get("InventoryCountEvent")).toBe("inventory");
    expect(registry.tableOwner.get("PurchasingSupplier")).toBe("purchasing");
    expect(registry.tableOwner.get("FinanceShipment")).toBe("logistics");
    expect(registry.tableOwner.get("WorkAttendance")).toBe("hr");
    expect(registry.tableOwner.get("WorkEquipment")).toBe("assets");
    expect(registry.tableOwner.get("WorkQualityMeasure")).toBe("quality");
    expect(registry.tableOwner.get("WorkMeetingSession")).toBe("collaboration");
    expect(registry.tableOwner.get("WorkTimeEntry")).toBe("work");
  });

  it("keeps support off unless a project enables it (WP5.1)", () => {
    const support = modules.find((m) => m.id === "support")!;
    expect(support.defaultEnabled).toBe(false);
    expect(support.permissions.map((p) => p.key).sort()).toEqual([
      "support.contacts.manage",
      "support.customer_context.read",
      "support.notes.read",
      "support.notes.write",
      "support.settings.manage",
      "support.stats.read",
      "support.tickets.assign",
      "support.tickets.import",
      "support.tickets.read",
      "support.tickets.reply",
    ]);
    expect(
      support.permissions.find((p) => p.key === "support.notes.read"),
    ).toMatchObject({ defaultRoles: ["owner", "editor"] });
    expect(
      support.permissions.find((p) => p.key === "support.settings.manage"),
    ).toMatchObject({ defaultRoles: ["owner"], sensitive: true });
  });

  it("owns scoped Representatives revisions and receipts with sensitive permissions", () => {
    const module = modules.find((candidate) => candidate.id === "representatives")!;
    expect(module.defaultEnabled).toBe(false);
    expect(module.permissions.every((permission) => permission.sensitive)).toBe(true);
    expect(registry.tableOwner.get("RepresentativeAssignmentRevision")).toBe("representatives");
    expect(registry.tableOwner.get("RepresentativeEventReceipt")).toBe("representatives");
  });

  it("assigns dispatch intents and Sales workflow tables to Sales", () => {
    expect(registry.kindOwner.get(SALES_DOCUMENT_DISPATCH_KIND)).toBe("sales");
    expect(registry.unexportedKinds).toContain(SALES_DOCUMENT_DISPATCH_KIND);
    expect(registry.collectionKinds).not.toContain(SALES_DOCUMENT_DISPATCH_KIND);

    for (const table of [
      "FinanceDeliveryBatch",
      "SalesImmediateSale",
      "SalesInvoiceCorrection",
      "SalesServiceProof",
    ]) {
      expect(registry.tableOwner.get(table)).toBe("sales");
    }
  });

  it("keeps finance off unless a project enables it", () => {
    const finance = modules.find((m) => m.id === "finance")!;
    expect(finance.defaultEnabled).toBe(false);
    expect(finance.permissions.every((p) => p.sensitive === true)).toBe(true);
    expect(
      finance.permissions.find((p) => p.key === "finance.settings"),
    ).toMatchObject({ defaultRoles: ["owner"] });
  });

  it("counts a named filter only when used by an entity query", () => {
    const text = `
      const used = (scope: Scope) => ({
        ...tenant(scope),
        kind: TEMPLATE_KIND,
      });
      const unrelated = (scope: Scope) => ({
        ...tenant(scope),
        kind: "unrelated",
      });
      const unused = (scope: Scope) => ({ kind: "unused" });
      tx.entity.findMany({
        where: used(scope),
        take: 20,
      });
      tx.workMilestone.findMany({ where: unrelated(scope) });
    `;
    const constants = new Map([["TEMPLATE_KIND", "sales_recurring_template"]]);
    expect(entityFilterKinds(text, constants)).toEqual(["sales_recurring_template"]);
  });

  it("gives every entity kind the code uses an owner", () => {
    const unowned = [...usedKinds()]
      .filter((kind) => !registry.kindOwner.has(kind))
      .sort();
    expect(unowned).toEqual([]);
  });

  it("declares no kind the code never uses", () => {
    const used = usedKinds();
    expect(
      [...registry.kindOwner.keys()].filter((kind) => !used.has(kind)).sort(),
    ).toEqual([]);
  });

  it("gives every table of the schema an owner, Prisma's journal included", () => {
    const tables = [...schemaTables(), "_prisma_migrations"].sort();
    expect([...registry.tableOwner.keys()].sort()).toEqual(tables);
  });
});
