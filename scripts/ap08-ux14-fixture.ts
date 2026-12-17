/** Local-only masters for the AP08 telephone order browser acceptance. */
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
  editor: { id: string };
};
const tenant = {
  workspaceId: seed.workspaceId,
  projectId: seed.positionProjectId,
};
const { scoped, closeDatabase } = await import("../packages/db/src/index.ts");
const billing = {
  street: "Workshop Lane",
  houseNumber: "14",
  postalCode: "10115",
  city: "Berlin",
  countryCode: "DE",
};
const suffix = randomUUID().slice(0, 7).toUpperCase();
const name = `Telephone order workshop ${suffix}`;
const labels = [
  "Mounting bracket",
  "Coupling sleeve",
  "Workshop plate",
  "Threaded stud",
  "Cable gland",
  "Case assembly",
  "Lead clamp",
  "Spacer bush",
  "Spacer ring",
  "Spring washer",
  "Installation service",
  "Workshop kit",
];

try {
  const data = await scoped(
    tenant.workspaceId,
    tenant.projectId,
    async (tx) => {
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
          defaultCurrency: "EUR",
          defaultBusinessType: "B2B",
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
      await tx.inventoryUnit.createMany({
        data: [
          {
            ...tenant,
            code: "piece",
            label: "Piece",
            dimension: "count",
            factorNumerator: "1",
            factorDenominator: "1",
          },
          {
            ...tenant,
            code: "h",
            label: "Hour",
            dimension: "time",
            factorNumerator: "1",
            factorDenominator: "1",
          },
          { ...tenant, code: "carton", label: "Carton", dimension: "package" },
        ],
        skipDuplicates: true,
      });
      const releasedAt = new Date();
      const articles = labels.map((label, index) => {
        const service = label === "Installation service";
        const bundle = label === "Workshop kit";
        const unit = service ? "h" : "piece";
        return {
          ...tenant,
          id: randomUUID(),
          sku: `UX14-${suffix}-${String(index + 1).padStart(2, "0")}`,
          name: label,
          unit,
          baseUnitCode: unit,
          releasedAt,
          ...(service && { articleType: "service", stockMode: "none" }),
          ...(bundle && {
            articleType: "bundle",
            stockMode: "none",
            purchasingEnabled: false,
          }),
        };
      });
      await tx.inventoryArticle.createMany({ data: articles });
      const stocked = articles[1]!;
      await tx.financeStockItem.create({
        data: {
          ...tenant,
          id: randomUUID(),
          articleId: stocked.id,
          sku: stocked.sku,
          variant: stocked.name,
          unit: stocked.unit,
          location: "AP08 Telephone Stock",
          onHand: 35,
          reserved: 3,
        },
      });
      await tx.inventoryArticleUnit.create({
        data: {
          ...tenant,
          articleId: articles[0]!.id,
          unitCode: "carton",
          roles: ["sale"],
          numerator: "10",
          denominator: "1",
        },
      });
      const kit = articles.at(-1)!;
      const author = seed.editor.id;
      const definition = await tx.inventorySetDefinition.create({
        data: {
          ...tenant,
          id: randomUUID(),
          articleId: kit.id,
          createdBy: author,
        },
      });
      const version = await tx.inventorySetVersion.create({
        data: {
          ...tenant,
          id: randomUUID(),
          articleId: kit.id,
          definitionId: definition.id,
          version: 1,
          createdBy: author,
          updatedBy: author,
        },
      });
      await tx.inventorySetComponent.create({
        data: {
          ...tenant,
          id: randomUUID(),
          setArticleId: kit.id,
          versionId: version.id,
          articleId: articles[0]!.id,
          quantity: "2",
          unitCode: "piece",
          baseUnitCode: "piece",
          quantityPerSet: 2,
          sortOrder: 0,
        },
      });
      await tx.inventorySetVersion.update({
        where: { id: version.id },
        data: {
          validFrom: releasedAt,
          activatedAt: releasedAt,
          activatedBy: author,
        },
      });
      return {
        projectId: tenant.projectId,
        customer: { id: customer.id, name },
        articles: articles.map(({ id, sku, name, unit }) => ({
          id,
          sku,
          name,
          unit,
        })),
        billing,
      };
    },
  );
  const directory = ".runtime/ap08-ux14";
  mkdirSync(directory, { recursive: true });
  writeFileSync(`${directory}/fixture.json`, JSON.stringify(data), {
    mode: 0o600,
  });
  console.log(
    "Prepared one synthetic customer and twelve articles for AP08-UX.14 browser acceptance",
  );
} finally {
  await closeDatabase();
}
