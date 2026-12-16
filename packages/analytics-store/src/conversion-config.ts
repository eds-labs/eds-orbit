import type { PoolClient } from "pg";
import type { AnalyticsScope } from "./index.ts";
import {
  conversionConfigSchema,
  assertConversionConfigRevision,
  goalSemantics,
  funnelSemantics,
  type ConversionConfig,
} from "./conversion-contract.ts";
const ids = (s: AnalyticsScope) => [s.workspaceId, s.projectId, s.siteId];
/** Executed under the site's provisioning row lock, in the configuration/credential transaction. */
export async function provisionConversions(
  c: PoolClient,
  s: AnalyticsScope,
  previous: unknown,
  next: unknown,
) {
  const config = assertConversionConfigRevision(previous, next);
  const at = (await c.query("SELECT clock_timestamp() at")).rows[0].at;
  for (const kind of ["goal", "funnel"] as const) {
    const rows = kind === "goal" ? config.goals : config.funnels;
    const definitions = `analytics.${kind}_definitions`,
      windows = `analytics.${kind}_windows`,
      key = kind + "_id";
    const historical = (
      await c.query(
        `SELECT DISTINCT ON (${key}) ${key} id,revision,definition FROM ${definitions} ORDER BY ${key},revision DESC LIMIT 501`,
      )
    ).rows;
    if (
      new Set([...historical.map((r) => r.id), ...rows.map((r) => r.id)]).size >
      500
    )
      throw new Error("ANALYTICS_DEFINITION_HISTORY_LIMIT");
    for (const item of rows) {
      const existing = historical.find(
        (r) => r.id === item.id && r.revision === item.revision,
      );
      const semantic = kind === "goal" ? goalSemantics : funnelSemantics;
      if (
        existing &&
        semantic(existing.definition as never) !== semantic(item as never)
      )
        throw new Error("ANALYTICS_DEFINITION_REVISION_CONFLICT");
      const highest = Math.max(
        0,
        ...historical.filter((r) => r.id === item.id).map((r) => r.revision),
      );
      if (item.revision < highest)
        throw new Error("ANALYTICS_DEFINITION_REVISION_CONFLICT");
      await c.query(
        `INSERT INTO ${definitions}(workspace_id,project_id,site_id,${key},revision,definition,created_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,project_id,site_id,${key},revision) DO UPDATE SET definition=excluded.definition`,
        [...ids(s), item.id, item.revision, item, at],
      );
    }
    const active = (
      await c.query(
        `SELECT ${key} id,revision FROM ${windows} WHERE ends_at IS NULL`,
      )
    ).rows;
    for (const current of active) {
      const desired = rows.find((r) => r.id === current.id);
      if (!desired || !desired.enabled || desired.revision !== current.revision)
        await c.query(
          `UPDATE ${windows} SET ends_at=$1 WHERE ${key}=$2 AND ends_at IS NULL`,
          [at, current.id],
        );
    }
    for (const item of rows) {
      if (
        !item.enabled ||
        active.some((r) => r.id === item.id && r.revision === item.revision)
      )
        continue;
      await c.query(
        `INSERT INTO ${windows}(workspace_id,project_id,site_id,${key},revision,starts_at) VALUES($1,$2,$3,$4,$5,$6)`,
        [...ids(s), item.id, item.revision, at],
      );
    }
  }
  await c.query("UPDATE analytics.sites SET conversion_config=$1", [config]);
  return config;
}
export function siteConversionConfig(value: unknown): ConversionConfig {
  return conversionConfigSchema.parse(value ?? { goals: [], funnels: [] });
}
