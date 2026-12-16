import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { Client } from "pg";

/** Dedicated analytics bootstrap/maintenance credentials only. Never a Core DB URL. */
export async function migrateAnalyticsStore(connectionString: string) {
  const c = new Client({ connectionString });
  await c.connect();
  try {
    if (
      (
        await c.query(
          "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS core",
        )
      ).rows[0].core
    )
      throw new Error("ANALYTICS_DEDICATED_DATABASE_REQUIRED");
    await c.query(
      "SELECT pg_advisory_lock(hashtextextended('orbit-analytics-migrations',0))",
    );
    await c.query(
      "CREATE TABLE IF NOT EXISTS public.orbit_analytics_migrations(version text PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const dir = new URL("../migrations/", import.meta.url);
    const names = (await readdir(dir))
      .filter((n) => /^\d+_[a-z_]+\.sql$/.test(n))
      .sort();
    const known = new Set(names);
    if (
      (
        await c.query("SELECT version FROM public.orbit_analytics_migrations")
      ).rows.some((row) => !known.has(row.version))
    )
      throw new Error("ANALYTICS_SCHEMA_NEWER_THAN_CODE");
    for (const name of names) {
      const sql = await readFile(new URL(name, dir), "utf8");
      const hash = createHash("sha256").update(sql).digest("hex");
      const applied = (
        await c.query(
          "SELECT checksum FROM public.orbit_analytics_migrations WHERE version=$1",
          [name],
        )
      ).rows[0];
      if (applied) {
        if (applied.checksum !== hash)
          throw new Error("ANALYTICS_MIGRATION_CHECKSUM_MISMATCH");
        continue;
      }
      await c.query("BEGIN");
      try {
        await c.query(
          sql.replace(/^BEGIN;\s*$/m, "").replace(/^COMMIT;\s*$/m, ""),
        );
        await c.query(
          "INSERT INTO public.orbit_analytics_migrations(version,checksum) VALUES($1,$2)",
          [name, hash],
        );
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
    }
  } finally {
    await c.end();
  }
}

/** One UTC month per call; moves only a bounded range atomically, otherwise reports a maintenance-window requirement. */
export async function maintainAnalyticsPartitions(
  connectionString: string,
  options: { month?: string; batchSize?: number } = {},
) {
  const month =
    options.month ??
    new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 2, 1),
    )
      .toISOString()
      .slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error("ANALYTICS_PARTITION_MONTH_INVALID");
  const size = Math.max(
    1,
    Math.min(10000, Math.floor(options.batchSize ?? 1000)),
  );
  const start = month + "-01T00:00:00Z";
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const end = next.toISOString();
  const name = "events_" + month.replace("-", "");
  const c = new Client({ connectionString });
  await c.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout='2s'");
    await c.query("SET LOCAL statement_timeout='10s'");
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('orbit-analytics-partitions',0))",
    );
    const attached = await c.query(
      "SELECT 1 FROM pg_inherits WHERE inhparent='analytics.events'::regclass AND inhrelid=to_regclass($1)",
      ["analytics." + name],
    );
    if (attached.rowCount) {
      await c.query("COMMIT");
      return { moved: 0, attached: true };
    }
    // Keep the entire month visible in the parent until one bounded atomic move can attach it.
    await c.query("LOCK TABLE analytics.events IN SHARE ROW EXCLUSIVE MODE");
    const count = await c.query(
      "SELECT count(*)::integer AS n FROM (SELECT 1 FROM analytics.events_default WHERE occurred_at>=$1 AND occurred_at<$2 LIMIT $3) q",
      [start, end, size + 1],
    );
    if (count.rows[0].n > size) {
      await c.query("COMMIT");
      return { moved: 0, attached: false, requiresMaintenanceWindow: true };
    }
    await c.query(
      `CREATE TABLE analytics.${name} (LIKE analytics.events INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
    );
    await c.query(`ALTER TABLE analytics.${name} ENABLE ROW LEVEL SECURITY`);
    await c.query(`ALTER TABLE analytics.${name} FORCE ROW LEVEL SECURITY`);
    const moved = await c.query(
      `WITH removed AS (DELETE FROM analytics.events_default WHERE occurred_at>=$1 AND occurred_at<$2 RETURNING *) INSERT INTO analytics.${name} SELECT * FROM removed`,
      [start, end],
    );
    await c.query(
      `ALTER TABLE analytics.events ATTACH PARTITION analytics.${name} FOR VALUES FROM ('${start}') TO ('${end}')`,
    );
    await c.query("COMMIT");
    return { moved: moved.rowCount ?? 0, attached: true };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}
