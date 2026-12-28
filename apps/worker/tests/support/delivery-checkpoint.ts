import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";
import { isLocalTestDatabase, worktreeTestDatabase } from "../../../../scripts/test-database.ts";

/** Pause one synthetic delivery at a transaction boundary without a runtime hook. */
export async function deliveryCheckpoint(
  boundary: "before commit" | "before job acknowledgement",
  recordIds: readonly string[],
) {
  const url = new URL(process.env.TEST_MIGRATION_DATABASE_URL ?? "");
  const databases = ["/orbit_test", "/" + worktreeTestDatabase(process.cwd())];
  if (!isLocalTestDatabase(url) || !databases.includes(url.pathname))
    throw new Error("Delivery checkpoints require an isolated Orbit test database");
  if (!recordIds.length || !recordIds.every((id) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.test(id)))
    throw new Error("Invalid test record IDs");

  const client = new Client({ connectionString: url.toString() });
  const key = randomInt(1, 2 ** 31 - 1);
  const namespace = 8102;
  const name = "wf10_2_" + randomUUID().replaceAll("-", "");
  const table = boundary === "before commit" ? '"FinanceDelivery"' : '"Entity"';
  const event = boundary === "before commit" ? "INSERT" : "UPDATE";
  const ids = recordIds.map((id) => `'${id}'::uuid`).join(", ");
  const condition = boundary === "before commit"
    ? `NEW."orderId" IN (${ids})`
    : `NEW.id IN (${ids}) AND NEW.data->>'status' = 'succeeded'`;

  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1, $2)", [namespace, key]);
    await client.query(`
      CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(${namespace}, ${key});
        RETURN NEW;
      END $$;
      CREATE TRIGGER ${name} AFTER ${event} ON ${table}
        FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION ${name}();
    `);
  } catch (error) {
    await client.end();
    throw error;
  }

  return {
    async isBlocked() {
      const locks = await client.query(`
        SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objsubid = 2
          AND classid = $1 AND objid = $2 AND NOT granted
      `, [namespace, key]);
      return !!locks.rowCount;
    },
    async release() {
      try {
        await client.query("SELECT pg_advisory_unlock($1, $2)", [namespace, key]);
        await client.query(`DROP TRIGGER ${name} ON ${table}; DROP FUNCTION ${name}();`);
      } finally {
        await client.end();
      }
    },
  };
}
