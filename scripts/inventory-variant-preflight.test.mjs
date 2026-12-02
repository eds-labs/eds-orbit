import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("selects migration names 001 through 014 in the variant preflight", () => {
  const sql = readFileSync(
    new URL("./inventory-variant-preflight.sql", import.meta.url),
    "utf8",
  );
  const pattern = sql.match(/migration_name\s*~\s*'([^']+)'/);
  expect(pattern).not.toBeNull();
  const filter = new RegExp(pattern[1]);

  const names = readdirSync(
    new URL("../packages/db/prisma/migrations/", import.meta.url),
  );
  const selected = names.filter((name) => filter.test(name));
  for (let sequence = 1; sequence <= 14; sequence++) {
    const prefix = "20261202" + String(sequence).padStart(4, "0") + "_";
    expect(
      selected.some((name) => name.startsWith(prefix)),
      prefix,
    ).toBe(true);
  }
  expect(filter.test("20261202011_inventory_variant_attributes")).toBe(false);
  expect(filter.test("202612010006_inventory_article_workspace")).toBe(false);
});
