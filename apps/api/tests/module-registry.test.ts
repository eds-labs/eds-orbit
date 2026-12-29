import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { moduleRegistry, modules } from "../src/modules/registry.ts";
import { SALES_DOCUMENT_DISPATCH_KIND } from "../src/modules/sales/manifest.ts";
import {
  registeredApiScopes,
  registeredCommerceSalesChannels,
  registeredCommerceSalesOrderImport,
  registeredCommerceSalesOrderReviewSource,
  registeredModuleManifests,
} from "../src/platform/modules/contributions.ts";

/** Repository-relative TypeScript sources below `dir`, tests excluded. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

const entityHelpers = new Set(["create", "list", "entity"]);
const entityMethods = new Set([
  "create",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "updateMany",
  "deleteMany",
]);
const entityHelperFile = "apps/api/src/platform/shared.ts";

function unwrap(expression: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)
  )
    expression = expression.expression;
  return expression;
}

function property(object: ts.ObjectLiteralExpression, name: string) {
  const match = object.properties.find(
    (candidate) =>
      candidate.name &&
      (ts.isIdentifier(candidate.name) || ts.isStringLiteral(candidate.name)) &&
      candidate.name.text === name,
  );
  if (match && ts.isPropertyAssignment(match)) return match.initializer;
  if (match && ts.isShorthandPropertyAssignment(match)) return match.name;
}

/**
 * Scan repository source with syntax and binding information only. Loading
 * dependencies or computing application types is unnecessary for literal kinds.
 */
function findUsedKinds(files: string[], helperFile: string) {
  const program = ts.createProgram(files, {
    noLib: true,
    noResolve: true,
    module: ts.ModuleKind.NodeNext,
  });
  const checker = program.getTypeChecker();
  const helperPath = resolve(helperFile);
  const kinds = new Set<string>();

  function binding(expression: ts.Expression) {
    const parent = expression.parent;
    let symbol =
      ts.isShorthandPropertyAssignment(parent) && parent.name === expression
        ? checker.getShorthandAssignmentValueSymbol(parent)
        : checker.getSymbolAtLocation(expression);
    if (symbol && (symbol.flags & ts.SymbolFlags.Alias))
      symbol = checker.getAliasedSymbol(symbol);
    return symbol?.valueDeclaration;
  }

  function addLiteral(expression: ts.Expression) {
    const visited = new Set<ts.Node>();
    while (!visited.has(expression)) {
      visited.add(expression);
      expression = unwrap(expression);
      if (ts.isStringLiteralLike(expression)) {
        kinds.add(expression.text);
        return;
      }
      const declaration = binding(expression);
      if (
        !declaration ||
        !ts.isVariableDeclaration(declaration) ||
        !ts.isVariableDeclarationList(declaration.parent) ||
        !(declaration.parent.flags & ts.NodeFlags.Const) ||
        !declaration.initializer
      )
        return;
      expression = declaration.initializer;
    }
  }

  function filterResult(expression: ts.Expression): ts.Expression {
    expression = unwrap(expression);
    if (!ts.isCallExpression(expression)) return expression;
    const declaration = binding(expression.expression);
    if (!declaration) return expression;
    const fn = ts.isVariableDeclaration(declaration)
      ? declaration.initializer
      : declaration;
    if (
      fn &&
      (ts.isArrowFunction(fn) ||
        ts.isFunctionExpression(fn) ||
        ts.isFunctionDeclaration(fn)) &&
      fn.body
    ) {
      if (!ts.isBlock(fn.body)) return unwrap(fn.body);
      const returned = fn.body.statements.find(ts.isReturnStatement);
      if (returned?.expression) return unwrap(returned.expression);
    }
    return expression;
  }

  function readEntityFilter(expression: ts.Expression) {
    const object = filterResult(expression);
    if (!ts.isObjectLiteralExpression(object)) return;
    const kind = property(object, "kind");
    if (kind) {
      const value = unwrap(kind);
      if (ts.isObjectLiteralExpression(value)) {
        const choices = property(value, "in");
        if (choices && ts.isArrayLiteralExpression(choices)) {
          for (const choice of choices.elements) addLiteral(choice);
        }
      } else {
        addLiteral(value);
      }
    }
  }

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const target = node.expression;
      const [input, , kind] = node.arguments;
      if (kind) {
        const declaration = binding(target);
        if (
          declaration &&
          ts.isFunctionDeclaration(declaration) &&
          declaration.name &&
          entityHelpers.has(declaration.name.text) &&
          resolve(declaration.getSourceFile().fileName) === helperPath
        )
          addLiteral(kind);
      }
      if (
        input &&
        ts.isPropertyAccessExpression(target) &&
        ts.isPropertyAccessExpression(target.expression) &&
        target.expression.name.text === "entity" &&
        entityMethods.has(target.name.text) &&
        ts.isObjectLiteralExpression(input)
      ) {
        const filter = property(
          input,
          target.name.text === "create" ? "data" : "where",
        );
        if (filter && ts.isCallExpression(unwrap(filter)))
          readEntityFilter(filter);
      }
    }
    ts.forEachChild(node, visit);
  }

  for (const file of program.getSourceFiles()) {
    visit(file);
    // Keep literal Prisma query coverage alongside binding-aware helper and
    // named filter coverage.
    for (const query of file.text.matchAll(
      /\.entity\.(?:create|findFirst|findFirstOrThrow|findMany|count|updateMany|deleteMany)\(\s*\{[\s\S]{0,400}?\bkind:\s*(?:"([a-z_]+)"|\{\s*in:\s*\[([^\]]+)\])/g,
    )) {
      if (query[1]) kinds.add(query[1]);
      for (const kind of (query[2] ?? "").matchAll(/"([a-z_]+)"/g))
        kinds.add(kind[1]!);
    }
  }
  return kinds;
}

/** Kinds used by the shared entity helpers and Prisma entity queries. */
function usedKinds() {
  return findUsedKinds(
    [
      ...sources("apps/api/src"),
      ...sources("apps/worker/src"),
      ...sources("packages/knowledge/src"),
    ],
    entityHelperFile,
  );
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
  let used: Set<string>;

  it("validates and orders marketing after knowledge", () => {
    expect(new Set(modules.map((m) => m.id))).toEqual(new Set([
      "knowledge", "marketing", "support", "finance", "work", "issues", "social", "webmail", "ads", "cms", "seo", "analytics",
      "crm", "sales", "inventory", "purchasing", "logistics", "contracts", "customer-portal", "hr", "assets", "quality", "collaboration", "representatives", "commerce", "packtisch",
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

  it("registers Commerce channel authority without exposing private state or future operations", () => {
    expect(registeredModuleManifests().find(({ id }) => id === "commerce")).toMatchObject({
      defaultEnabled: false,
      dataOwnership: { entityKinds: [] },
    });
    for (const table of [
      "CommerceInstallation", "CommerceChannel", "CommerceKeyChannelGrant", "CommerceInboxReceipt",
      "CommerceContentApproval", "CommerceTaxonomyReport", "CommercePriceProfile",
      "CommercePriceRelease", "CommercePriceTarget", "CommerceStockRule",
      "CommerceOrderPolicy", "CommerceOrderMapping", "CommerceCustomerIdentity", "CommerceOrderImport",
      "CommerceOrderImportRevision", "CommerceOrderLineLink",
    ]) {
      expect(registry.tableOwner.get(table)).toBe("commerce");
    }
    for (const table of [
      "InventoryChannelAllocation", "InventoryChannelAllocationLine", "InventoryChannelStockReceipt", "InventoryCountConflict",
      "InventoryChannelHandoff",
    ]) {
      expect(registry.tableOwner.get(table)).toBe("inventory");
    }
    const scopes = registeredApiScopes();
    expect([...scopes.values()].filter(({ owner }) => owner === "commerce")).toHaveLength(35);
    expect(scopes.get("commerce:stock.read")).toMatchObject({ owner: "commerce", access: "read" });
    for (const key of ["commerce:stock.consume", "commerce:stock.publication.report", "commerce:stock.reconcile"]) {
      expect(scopes.get(key)).toMatchObject({ owner: "commerce", access: "write" });
    }
    expect(registeredCommerceSalesChannels()).toBeTypeOf("function");
    expect(registeredCommerceSalesOrderImport()).toBeUndefined();
    vi.stubEnv("ORBIT_COMMERCE", "false");
    try {
      expect(registeredCommerceSalesOrderReviewSource()).toBeUndefined();
      vi.stubEnv("ORBIT_COMMERCE", "true");
      expect(registeredCommerceSalesOrderReviewSource()).toBeTypeOf("function");
    } finally { vi.unstubAllEnvs(); }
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

  it("resolves entity kinds at their use sites and ignores unused or dynamic bindings", () => {
    const fixture = mkdtempSync(join(tmpdir(), "orbit-module-kinds-"));
    const helper = join(fixture, "shared.ts");
    const constants = join(fixture, "constants.ts");
    const source = join(fixture, "consumer.ts");
    try {
      writeFileSync(helper, "export function create(tx, scope, kind, value) {}");
      writeFileSync(
        constants,
        `
          export const lowerCamel = "imported_kind";
          export const unused = "unused_export";
          export const shadowed = "unused_shadowed_export";
        `,
      );
      writeFileSync(
        source,
        `
          import { lowerCamel as imported, shadowed } from "./constants.ts";
          import { create as persist } from "./shared.ts";
          const lowerCamel = "local_kind";
          const UPPER_KIND = "filter_kind";
          const unused = "unused_local";
          const used = (scope: Scope) => ({ ...tenant(scope), kind: UPPER_KIND });
          function byKind() {
            return { kind: { in: [lowerCamel, imported, "literal_kind"] } };
          }
          function shadow(shadowed: string) {
            persist(tx, scope, shadowed, {});
          }
          function localBinding() {
            const lowerCamel = "shadowed_kind";
            persist(tx, scope, lowerCamel, {});
          }
          persist(tx, scope, imported, {});
          persist(tx, scope, "unregistered_kind", {});
          tx.entity.findMany({ where: used(scope) });
          tx.entity.findFirst({ where: byKind() });
          tx.entity.findFirst({ where: { kind: "raw_kind" } });
          tx.workMilestone.findMany({ where: { kind: unused } });
          other.create(tx, scope, "unrelated_call", {});
        `,
      );
      expect(findUsedKinds([helper, constants, source], helper)).toEqual(
        new Set([
          "filter_kind",
          "imported_kind",
          "literal_kind",
          "local_kind",
          "raw_kind",
          "shadowed_kind",
          "unregistered_kind",
        ]),
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("gives every entity kind the code uses an owner", () => {
    const unowned = [...(used ??= usedKinds())]
      .filter((kind) => !registry.kindOwner.has(kind))
      .sort();
    expect(unowned).toEqual([]);
  });

  it("declares no kind the code never uses", () => {
    used ??= usedKinds();
    expect(
      [...registry.kindOwner.keys()].filter((kind) => !used.has(kind)).sort(),
    ).toEqual([]);
  });

  it("gives every table of the schema an owner, Prisma's journal included", () => {
    const tables = [...schemaTables(), "_prisma_migrations"].sort();
    expect([...registry.tableOwner.keys()].sort()).toEqual(tables);
  });
});
