import { Client } from "pg";
import { migrateAnalyticsStore } from "../../../packages/analytics-store/src/maintenance.ts";

// Explicit operator command. Passwords never appear in output or error diagnostics.
const url = process.env.ANALYTICS_ADMIN_DATABASE_URL;
if (!url) throw new Error("ANALYTICS_ADMIN_CONFIG_REQUIRED");
const roles = ["ingest", "worker", "report", "provision", "import"] as const;
const passwords = roles.map(
  (role) => process.env[`ANALYTICS_${role.toUpperCase()}_PASSWORD`],
);
if (passwords.some((value) => !value || !/^[A-Za-z0-9_-]{32,128}$/.test(value)))
  throw new Error("ANALYTICS_RUNTIME_CREDENTIALS_REQUIRED");
const client = new Client({ connectionString: url });
try {
  await migrateAnalyticsStore(url);
  await client.connect();
  await client.query("BEGIN");
  for (const [index, role] of roles.entries()) {
    const name = `orbit_analytics_${role}_login`;
    const found = await client.query(
      "SELECT 1 FROM pg_roles WHERE rolname=$1",
      [name],
    );
    if (!found.rowCount)
      await client.query(
        `CREATE ROLE "${name}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
      );
    await client.query(`ALTER ROLE "${name}" PASSWORD '${passwords[index]}'`);
    await client.query(`GRANT orbit_analytics_${role} TO "${name}"`);
  }
  await client.query("COMMIT");
  process.stdout.write("Analytics schema and runtime roles ready.\n");
} catch {
  await client.query("ROLLBACK").catch(() => undefined);
  process.stderr.write(
    "Analytics migration failed; inspect configuration and migration status.\n",
  );
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
