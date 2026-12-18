/**
 * Local integration test databases. Every worktree may own a database
 * `orbit_test_<slug>` (scripts/test-db-for-worktree.ts) next to the shared
 * `orbit_test`, so parallel branches with different migrations never reissue
 * each other's grants. Its Redis keys (`orbit:<name>:<PUBLISHER_INSTANCE_ID>`)
 * and queues (`<QUEUE_NAMESPACE>-<class>`) get a matching name, so parallel
 * runs on the shared local Redis do not see each other's state either.
 * Shared by the test setup and the local test scripts.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseEnv } from "node:util";

/** Worktree-local file with the three TEST_* URLs; under the ignored `.runtime/`. */
export const worktreeTestEnvFile = ".runtime/test.env";
export const testUrlKeys = [
  "TEST_DATABASE_URL",
  "TEST_AUTH_DATABASE_URL",
  "TEST_MIGRATION_DATABASE_URL",
] as const;
const testDatabaseName = /^orbit_test(?:_[a-z0-9]+(?:_[a-z0-9]+)*)?$/;

/** `orbit_test_<worktree name>_<path hash>`; the hash keeps equal names apart. */
export function worktreeTestDatabase(worktreePath: string) {
  const slug =
    basename(worktreePath)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32)
      .replace(/_+$/, "") || "worktree";
  const hash = createHash("sha256")
    .update(worktreePath)
    .digest("hex")
    .slice(0, 6);
  return `orbit_test_${slug}_${hash}`;
}

/** PUBLISHER_INSTANCE_ID and QUEUE_NAMESPACE of a worktree database's runs. */
export function worktreeRedisNamespace(database: string) {
  return database.replaceAll("_", "-");
}

/**
 * The isolated local Postgres (127.0.0.1:55432) and a test database name:
 * the shared `orbit_test` or a per-worktree `orbit_test_<slug>`. The dedicated
 * AP02 container is accepted only at its fixed loopback port and database name.
 */
export function isLocalTestDatabase(url: URL) {
  return (
    url.hostname === "127.0.0.1" &&
    ((url.port === "55432" && testDatabaseName.test(url.pathname.slice(1))) ||
      (url.port === "55442" && url.pathname === "/orbit_ap02"))
  );
}

/**
 * Loads `.runtime/test.env` over the TEST_* URLs, PUBLISHER_INSTANCE_ID and
 * QUEUE_NAMESPACE already in the environment (usually the shared ones from the
 * main checkout's `.runtime/local.env`). Returns the database name, or
 * undefined when the file does not exist.
 */
export function loadWorktreeTestEnv(file = worktreeTestEnvFile) {
  if (!existsSync(file)) return undefined;
  const entries = parseEnv(readFileSync(file, "utf8"));
  const databases = new Set<string>();
  for (const key of testUrlKeys) {
    const value = entries[key];
    if (!value || !isLocalTestDatabase(new URL(value)))
      throw new Error(
        `${file}: ${key} must name a local Orbit test database; rerun scripts/test-db-for-worktree.ts`,
      );
    databases.add(new URL(value).pathname.slice(1));
  }
  if (databases.size !== 1)
    throw new Error(`${file}: all TEST_* URLs must name the same database`);
  const database = [...databases][0]!;
  const namespace = worktreeRedisNamespace(database);
  for (const key of ["PUBLISHER_INSTANCE_ID", "QUEUE_NAMESPACE"])
    if (entries[key] !== namespace)
      throw new Error(
        `${file}: ${key} must be ${namespace}; rerun scripts/test-db-for-worktree.ts`,
      );
  for (const key of testUrlKeys) process.env[key] = entries[key];
  process.env.PUBLISHER_INSTANCE_ID = namespace;
  process.env.QUEUE_NAMESPACE = namespace;
  return database;
}


export const AP01_7B_MIGRATIONS = [
  "202612030004_inventory_regulatory_data",
  "202612030005_inventory_operational_product_safety",
] as const;

/** Historical fixtures reach the current schema only after their original checks,
 * immediately before exercising the current least-privilege grants. */
export async function extendInventoryGrantProbe(query: (statement: string) => Promise<unknown>) {
  for (const migration of AP01_7B_MIGRATIONS)
    await query(readFileSync(`packages/db/prisma/migrations/${migration}/migration.sql`, "utf8"));
  await extendAp02GrantProbe(query);
}

const AP02_MIGRATIONS = [
  "202612030101_crm_partner_directory",
  "202612030102_sales_customer_profiles",
  "202612030103_purchasing_suppliers",
  "202612030104_finance_payment_conditions",
  "202612030105_purchasing_supplier_sources",
  "202612030106_purchasing_source_prices",
  "202612030107_purchasing_order_drafts",
  "202612030108_purchasing_order_draft_cascade",
  "202612030109_purchasing_order_receipts",
  "202612030110_purchasing_order_cancellation",
  "202612030111_purchasing_supplier_returns",
  "202612030112_purchasing_replacements",
  "202612030113_purchasing_import_approval",
  "202612030114_purchasing_import_application",
  "202612030115_purchasing_supplier_stock",
  "202612030116_purchasing_supplier_feed_profiles",
  "202612030117_purchasing_supplier_profile",
  "202612030118_purchasing_article_source_details",
  "202612030119_sales_customer_conditions",
  "202612030120_purchasing_supplier_lead_time",
  "202612030121_purchasing_quantity_prices",
  "202612030122_purchasing_source_packaging",
  "202612030123_purchasing_price_lists",
  "202612030124_purchasing_price_list_cascade",
  "202612030125_purchasing_dropshipping_policy",
  "202612030126_supplier_direct_fulfillment",
  "202612030127_purchasing_dropshipping_fee",
  "202612030128_purchasing_order_minimum",
  "202612030129_purchasing_supplier_freight",
  "202612030130_purchasing_supplier_delivery_days",
  "202612040131_purchasing_default_currency",
  "202612040132_purchasing_default_payment_term",
  "202612040133_purchasing_default_payment_method",
  "202612040134_sales_customer_business_type",
  "202612040135_purchasing_supplier_agreement",
  "202612040136_crm_partner_notes",
  "202612040137_crm_partner_note_retention",
  "202612040138_sales_customer_assignee",
  "202612040139_sales_customer_registry",
  "202612040140_purchasing_supplier_document_context",
  "202612040141_partner_numbering",
  "202612040142_sales_territory",
  "202612040143_purchasing_supplier_return_address",
  "202612040144_supplier_agreement_validity",
  "202612040145_finance_party_number",
  "202612040146_crm_partner_tax_identifiers",
  "202612040147_purchasing_delivery_terms",
  "202612040148_sales_delivery_defaults",
  "202612040149_finance_installments",
  "202612090001_orbit_studio_layouts",
  "202612170001_agent_scheduler_recovery",
] as const;

export async function extendAp02GrantProbe(query: (statement: string) => Promise<unknown>) {
  for (const migration of AP02_MIGRATIONS)
    await query(readFileSync(`packages/db/prisma/migrations/${migration}/migration.sql`, "utf8"));
}
