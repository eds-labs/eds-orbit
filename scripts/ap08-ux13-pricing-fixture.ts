/** Local-only Sales master fixture shared by both browser comparison builds. */
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  loadWorktreeTestEnv,
  testUrlKeys,
  worktreeTestDatabase,
} from "./test-database.ts";

if (loadWorktreeTestEnv() !== worktreeTestDatabase(process.cwd()))
  throw new Error("Prepare this worktree's isolated test database first");
for (const key of testUrlKeys) process.env[key.slice(5)] = process.env[key];

const seedFile = process.env.E2E_SEED ?? ".runtime/ap08/browser-user.json";
const seed = JSON.parse(readFileSync(seedFile, "utf8")) as {
  workspaceId: string;
  positionProjectId: string;
};
const tenant = {
  workspaceId: seed.workspaceId,
  projectId: seed.positionProjectId,
};
const { scoped, closeDatabase } = await import("../packages/db/src/index.ts");
const suffix = randomUUID().slice(0, 7).toUpperCase();
const billing = {
  street: "Pricing Fixture Avenue",
  houseNumber: "11",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};

try {
  const data = await scoped(
    tenant.workspaceId,
    tenant.projectId,
    async (tx) => {
      const group = await tx.salesCustomerGroup.create({
        data: {
          ...tenant,
          id: randomUUID(),
          code: `PRC-${suffix}`,
          name: `Workshop pricing group ${suffix}`,
        },
      });
      const customers: Array<{
        id: string;
        name: string;
        kind: "customer" | "group" | "standard";
      }> = [];
      for (const kind of ["customer", "group", "standard"] as const) {
        const name = `Pricing ${kind} buyer ${suffix}`;
        const partner = await tx.financeCounterparty.create({
          data: {
            ...tenant,
            id: randomUUID(),
            name,
            normalizedName: name.toLowerCase(),
            roles: ["customer"],
          },
        });
        const counter = await tx.salesCustomerNumber.update({
          where: { projectId: tenant.projectId },
          data: { lastNumber: { increment: 1 } },
        });
        const customer = await tx.salesCustomerProfile.create({
          data: {
            ...tenant,
            id: randomUUID(),
            partnerId: partner.id,
            number: counter.lastNumber,
            defaultCurrency: "USD",
            defaultBusinessType: "B2B",
            ...(kind !== "standard" && { groupId: group.id }),
          },
        });
        await tx.businessPartnerAddress.create({
          data: {
            ...tenant,
            id: randomUUID(),
            partnerId: partner.id,
            ...billing,
            audience: "crm",
            kind: "billing",
            isDefault: true,
          },
        });
        customers.push({ kind, id: customer.id, name });
      }
      const articles: Array<{ id: string; sku: string; name: string }> = [];
      for (const label of [
        "Visual workshop assembly",
        "Workshop functional assembly",
        "Workshop spare without price",
      ]) {
        const article = await tx.inventoryArticle.create({
          data: {
            ...tenant,
            id: randomUUID(),
            sku: `UX13-PRC-${suffix}-${articles.length + 1}`,
            name: label,
            unit: "piece",
            releasedAt: new Date(),
          },
        });
        await tx.inventoryArticleUnit.create({
          data: {
            ...tenant,
            articleId: article.id,
            unitCode: "carton",
            roles: ["sale"],
            numerator: "10",
            denominator: "1",
          },
        });
        articles.push({ id: article.id, sku: article.sku, name: article.name });
      }
      return {
        projectId: tenant.projectId,
        groupId: group.id,
        customers,
        articles,
        billing,
      };
    },
  );
  mkdirSync(".runtime/ap08-ux13-pricing", { recursive: true });
  writeFileSync(
    ".runtime/ap08-ux13-pricing/fixture.json",
    JSON.stringify(data),
    { mode: 0o600 },
  );
  console.log(
    "Prepared three isolated buyers and articles for AP08 Sales pricing browser acceptance",
  );
} finally {
  await closeDatabase();
}
