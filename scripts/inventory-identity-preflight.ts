/** Read-only inventory identity and reference report for the AP01.1 migration. */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "pg";
import {
  inventoryLookupKey as lookupKey,
  isInventoryCode,
  isValidGtin as validGtinCheckDigit,
  normalizeInventorySku as normalizeSku,
  trimInventoryCode as asciiTrim,
} from "../packages/module-contracts/src/inventory-identities.ts";

type Scope = { workspaceId: string; projectId: string };
type ScopedRecord = Scope & { id: string };
type Master = ScopedRecord & { sku: string; unit: string; ean: string | null };
type Identifier = ScopedRecord & {
  articleId: string;
  kind: string;
  value: string;
};
type Code = Identifier & { source: "sku" | "primary_gtin" | "alternate" };
type References = Scope & {
  kind: string;
  articleId: string | null;
  count: number;
};
type Options = { scope: Scope | null; details?: boolean };

const digitLengths = /^(?:[0-9]{8}|[0-9]{12,14})$/;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function validGtinLength(entry: Code) {
  const value = asciiTrim(entry.value);
  if (entry.kind === "ean") return /^(?:[0-9]{8}|[0-9]{13})$/.test(value);
  if (entry.kind === "upc") return /^[0-9]{12}$/.test(value);
  return digitLengths.test(value);
}

function buckets<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = key(row);
    const members = groups.get(group);
    if (members) members.push(row);
    else groups.set(group, [row]);
  }
  return groups;
}

const distinct = (values: string[]) => new Set(values).size;
const byProject = (row: Scope) => `${row.workspaceId}/${row.projectId}`;
const ids = <T extends ScopedRecord>(rows: T[]) =>
  rows.map(({ id, workspaceId, projectId }) => ({
    id,
    workspaceId,
    projectId,
  }));

function reportObservations<T extends ScopedRecord>(
  rows: T[],
  details: boolean,
) {
  return {
    records: rows.length,
    workspaces: distinct(rows.map((row) => row.workspaceId)),
    projects: distinct(rows.map(byProject)),
    ...(details ? { affectedRecords: ids(rows) } : {}),
  };
}

function reportGroups<T extends ScopedRecord>(
  groups: T[][],
  details: boolean,
  describe: (group: T[]) => object,
) {
  return {
    groups: groups.length,
    records: groups.reduce((count, group) => count + group.length, 0),
    workspaces: distinct(
      groups.flatMap((group) => group.map((row) => row.workspaceId)),
    ),
    projects: distinct(groups.flatMap((group) => group.map(byProject))),
    ...(details
      ? {
          affectedGroups: groups.map((group) => ({
            ...describe(group),
            affectedRecords: ids(group),
          })),
        }
      : {}),
  };
}

function skuGroup(group: Master[]) {
  const trimmed = group.map((row) => asciiTrim(row.sku));
  return {
    articleIds: group.map((row) => row.id),
    caseVariants: distinct(trimmed) > 1,
    surroundingWhitespace: group.some((row) => asciiTrim(row.sku) !== row.sku),
    differentUnits: distinct(group.map((row) => row.unit)) > 1,
  };
}

function codeGroup(group: Code[]) {
  return {
    articleIds: [...new Set(group.map((row) => row.articleId))],
    sources: [...new Set(group.map((row) => row.source))].sort(),
  };
}

const hasMultipleArticles = (group: Code[]) =>
  distinct(group.map((row) => row.articleId)) > 1;
const supportedReferenceKinds = [
  "stock_positions",
  "stock_positions_with_reservations",
  "stock_movements",
  "stock_movements_with_reservations",
  "sale_offers",
  "sale_lines",
  "sale_lines_with_reservations",
  "deliveries",
  "issued_invoices",
  "shipments",
  "returns",
];

function referenceReport(rows: References[], details: boolean) {
  const byKind = buckets(rows, (row) => row.kind);
  return Object.fromEntries(
    supportedReferenceKinds.map((kind) => {
      const group = byKind.get(kind) ?? [];
      return [
        kind,
        {
          references: group.reduce((count, row) => count + row.count, 0),
          unresolved: group.reduce(
            (count, row) => count + (row.articleId ? 0 : row.count),
            0,
          ),
          articles: new Set(
            group.flatMap((row) => (row.articleId ? [row.articleId] : [])),
          ).size,
          ...(details ? { byArticleAndScope: group } : {}),
        },
      ];
    }),
  );
}

export function summarizeInventory(
  masters: Master[],
  alternate: Identifier[],
  references: References[],
  { scope, details = false }: Options,
  alternateTableExists: boolean,
) {
  const allCodes: Code[] = [
    ...masters.map((row): Code => ({
      ...row,
      articleId: row.id,
      kind: "sku",
      value: row.sku,
      source: "sku",
    })),
    ...masters.flatMap((row): Code[] =>
      row.ean === null
        ? []
        : [
            {
              ...row,
              articleId: row.id,
              kind: "primary_gtin",
              value: row.ean,
              source: "primary_gtin",
            },
          ],
    ),
    ...alternate.map((row): Code => ({ ...row, source: "alternate" })),
  ];
  const gtins = allCodes.filter((row) =>
    ["primary_gtin", "gtin", "ean", "upc"].includes(row.kind),
  );
  const keyedGtins = gtins.filter((row) =>
    digitLengths.test(asciiTrim(row.value)),
  );
  const nonemptySku = masters.filter((row) => normalizeSku(row.sku) !== "");
  const skuByProject = [
    ...buckets(
      nonemptySku,
      (row) => `${byProject(row)}:${normalizeSku(row.sku)}`,
    ).values(),
  ].filter((group) => group.length > 1);
  const skuAcrossProjects = [
    ...buckets(nonemptySku, (row) => normalizeSku(row.sku)).values(),
  ].filter((group) => distinct(group.map(byProject)) > 1);
  const skuWithinWorkspace = [
    ...buckets(
      nonemptySku,
      (row) => `${row.workspaceId}:${normalizeSku(row.sku)}`,
    ).values(),
  ].filter((group) => distinct(group.map(byProject)) > 1);
  const lookup = [
    ...buckets(
      allCodes.filter((row) => asciiTrim(row.value) !== ""),
      (row) => `${byProject(row)}:${lookupKey(row.value)}`,
    ).values(),
  ].filter(hasMultipleArticles);
  const gtinByProject = [
    ...buckets(
      keyedGtins,
      (row) => `${byProject(row)}:${lookupKey(row.value)}`,
    ).values(),
  ].filter(hasMultipleArticles);
  const gtinAcrossProjects = [
    ...buckets(keyedGtins, (row) => lookupKey(row.value)).values(),
  ].filter((group) => distinct(group.map(byProject)) > 1);
  const unitBuckets = [
    ...buckets(masters, (row) => normalizeSku(row.unit)).values(),
  ];
  const describeUnits = (rows: Master[]) => ({
    spellingCount: distinct(rows.map((row) => row.unit)),
    ...(details
      ? { spellings: [...new Set(rows.map((row) => row.unit))].sort() }
      : {}),
  });
  const conflicts = new Set([
    ...skuByProject.flatMap((group) => group.map((row) => row.id)),
    ...lookup.flatMap((group) => group.map((row) => row.articleId)),
  ]);
  return {
    scope: scope
      ? {
          coverage: "selected_project_rows_visible_to_role",
          ...(details ? scope : {}),
        }
      : { coverage: "database_with_row_security_filtering_disallowed" },
    articleCount: masters.length,
    alternateIdentifierCount: alternate.length,
    alternateIdentifierTableAvailable: alternateTableExists,
    skuCollisions: {
      withinProject: reportGroups(skuByProject, details, skuGroup),
      differentUnitsWithinProject: reportGroups(
        skuByProject.filter((group) => skuGroup(group).differentUnits),
        details,
        skuGroup,
      ),
      acrossProjects: scope
        ? null
        : reportGroups(skuAcrossProjects, details, skuGroup),
      acrossProjectsWithinWorkspace: scope
        ? null
        : reportGroups(skuWithinWorkspace, details, skuGroup),
      acrossWorkspaces: scope
        ? null
        : reportGroups(
            skuAcrossProjects.filter(
              (group) => distinct(group.map((row) => row.workspaceId)) > 1,
            ),
            details,
            skuGroup,
          ),
    },
    identifierCollisions: {
      gtinWithinProject: reportGroups(gtinByProject, details, codeGroup),
      gtinAcrossProjects: scope
        ? null
        : reportGroups(gtinAcrossProjects, details, codeGroup),
      ambiguousScannerLookupWithinProject: reportGroups(
        lookup,
        details,
        codeGroup,
      ),
    },
    observations: {
      blankSku: reportObservations(
        masters.filter((row) => normalizeSku(row.sku) === ""),
        details,
      ),
      invalidSku: reportObservations(
        masters.filter((row) => {
          const value = asciiTrim(row.sku);
          return value !== "" && !isInventoryCode(value);
        }),
        details,
      ),
      skuWithSurroundingWhitespace: reportObservations(
        masters.filter((row) => asciiTrim(row.sku) !== row.sku),
        details,
      ),
      gtinInvalidFormatOrLength: reportObservations(
        gtins.filter((row) => !validGtinLength(row)),
        details,
      ),
      gtinInvalidCheckDigit: reportObservations(
        gtins.filter(
          (row) =>
            validGtinLength(row) && !validGtinCheckDigit(asciiTrim(row.value)),
        ),
        details,
      ),
      gtinWithLeadingZero: reportObservations(
        gtins.filter((row) => /^0[0-9]+$/.test(asciiTrim(row.value))),
        details,
      ),
      blankUnit: reportObservations(
        masters.filter((row) => asciiTrim(row.unit) === ""),
        details,
      ),
      unitSpellings: {
        recorded: distinct(masters.map((row) => row.unit)),
        afterTrimAndCaseFold: unitBuckets.length,
        spellingVariationGroups: reportGroups(
          unitBuckets.filter((group) => describeUnits(group).spellingCount > 1),
          details,
          describeUnits,
        ),
        ...(details
          ? {
              byNormalizedSpelling: unitBuckets.map((group) => ({
                ...describeUnits(group),
                articleCount: group.length,
              })),
            }
          : {}),
      },
    },
    references: referenceReport(references, details),
    referencesOnConflictingArticles: referenceReport(
      references.filter((row) => row.articleId && conflicts.has(row.articleId)),
      details,
    ),
  };
}

const selected = `
  selected AS (
    SELECT id, "workspaceId" FROM "Project"
    WHERE ($1::uuid IS NULL OR "workspaceId" = $1)
      AND ($2::uuid IS NULL OR id = $2)
  )`;

const referenceQuery = `
WITH ${selected},
  stock AS (
    SELECT stock.id, stock."workspaceId", stock."projectId", stock."articleId", stock.reserved
    FROM "FinanceStockItem" stock JOIN selected p
      ON (p."workspaceId", p.id) = (stock."workspaceId", stock."projectId")
  ),
  sale_lines AS (
    SELECT line.id, line."workspaceId", line."projectId", line."itemId", line.reserved
    FROM "FinanceSaleLine" line JOIN selected p
      ON (p."workspaceId", p.id) = (line."workspaceId", line."projectId")
  ),
  document_refs AS (
    SELECT 'deliveries' AS kind, d.id AS "documentId", d."workspaceId", d."projectId", entry.value
    FROM "FinanceDelivery" d JOIN selected p
      ON (p."workspaceId", p.id) = (d."workspaceId", d."projectId")
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(d.lines) = 'array' THEN d.lines ELSE '[]'::jsonb END
    ) AS entry(value)
    UNION ALL
    SELECT 'shipments', shipment.id, shipment."workspaceId", shipment."projectId", entry.value
    FROM "FinanceShipment" shipment JOIN selected p
      ON (p."workspaceId", p.id) = (shipment."workspaceId", shipment."projectId")
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(shipment.lines) = 'array' THEN shipment.lines ELSE '[]'::jsonb END
    ) AS entry(value)
  ),
  document_stock AS (
    SELECT document_refs.kind, document_refs."documentId", document_refs."workspaceId",
      document_refs."projectId", coalesce(document_refs.value->>'itemId', sale_lines."itemId"::text) AS "itemId"
    FROM document_refs
    LEFT JOIN sale_lines
      ON (sale_lines."workspaceId", sale_lines."projectId") =
        (document_refs."workspaceId", document_refs."projectId")
      AND sale_lines.id::text = lower(document_refs.value->>'lineId')
    WHERE document_refs.value->>'itemId' IS NOT NULL
       OR sale_lines."itemId" IS NOT NULL
       OR (document_refs.value->>'lineId' IS NOT NULL AND sale_lines.id IS NULL)
  ),
  references_by_position AS (
    SELECT 'stock_positions' AS kind, "workspaceId", "projectId", id::text AS "itemId" FROM stock
    UNION ALL SELECT 'stock_positions_with_reservations', "workspaceId", "projectId", id::text
      FROM stock WHERE reserved > 0
    UNION ALL SELECT 'stock_movements', movement."workspaceId", movement."projectId", movement."itemId"::text
      FROM "FinanceStockMovement" movement JOIN selected p
        ON (p."workspaceId", p.id) = (movement."workspaceId", movement."projectId")
    UNION ALL SELECT 'stock_movements_with_reservations',
      movement."workspaceId", movement."projectId", movement."itemId"::text
      FROM "FinanceStockMovement" movement JOIN selected p
        ON (p."workspaceId", p.id) = (movement."workspaceId", movement."projectId")
      WHERE movement."reservedDelta" <> 0
    UNION ALL SELECT 'sale_offers', offer."workspaceId", offer."projectId", entry.value->>'itemId'
      FROM "FinanceSaleOffer" offer JOIN selected p
        ON (p."workspaceId", p.id) = (offer."workspaceId", offer."projectId")
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(offer.snapshot->'lines') = 'array' THEN offer.snapshot->'lines' ELSE '[]'::jsonb END
      ) AS entry(value)
      WHERE entry.value->>'itemId' IS NOT NULL
    UNION ALL SELECT 'sale_lines', "workspaceId", "projectId", "itemId"::text
      FROM sale_lines WHERE "itemId" IS NOT NULL
    UNION ALL SELECT 'sale_lines_with_reservations', "workspaceId", "projectId", "itemId"::text
      FROM sale_lines WHERE "itemId" IS NOT NULL AND reserved > 0
    UNION ALL SELECT kind, "workspaceId", "projectId", "itemId" FROM document_stock
    UNION ALL SELECT 'issued_invoices', invoice."workspaceId", invoice."projectId", docs."itemId"
      FROM "FinanceIssuedInvoice" invoice JOIN document_stock docs
        ON docs.kind = 'deliveries'
        AND (docs."workspaceId", docs."projectId", docs."documentId") =
          (invoice."workspaceId", invoice."projectId", invoice."deliveryId")
    UNION ALL SELECT 'returns', returns."workspaceId", returns."projectId", docs."itemId"
      FROM "FinanceReturnCase" returns JOIN document_stock docs
        ON docs.kind = 'shipments'
        AND (docs."workspaceId", docs."projectId", docs."documentId") =
          (returns."workspaceId", returns."projectId", returns."shipmentId")
  )
SELECT refs.kind, refs."workspaceId", refs."projectId", article.id AS "articleId", count(*)::text AS count
FROM references_by_position refs
LEFT JOIN stock
  ON (stock."workspaceId", stock."projectId", stock.id::text) =
    (refs."workspaceId", refs."projectId", lower(refs."itemId"))
LEFT JOIN "InventoryArticle" article
  ON (article."workspaceId", article."projectId", article.id) =
    (stock."workspaceId", stock."projectId", stock."articleId")
GROUP BY refs.kind, refs."workspaceId", refs."projectId", article.id
ORDER BY refs.kind, refs."workspaceId", refs."projectId", article.id`;

class ProjectUnavailable extends Error {}

export async function inspectInventoryIdentities(
  client: Client,
  options: Options,
) {
  const values = [
    options.scope?.workspaceId ?? null,
    options.scope?.projectId ?? null,
  ];
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL search_path = pg_catalog, public");
    if (options.scope) {
      await client.query(
        "SELECT set_config('app.workspace_id',$1,true), set_config('app.project_id',$2,true)",
        values,
      );
      const result = await client.query(
        `WITH ${selected} SELECT id FROM selected`,
        values,
      );
      if (result.rowCount !== 1) throw new ProjectUnavailable();
    } else {
      // PostgreSQL raises if a policy would restrict a query with this setting.
      // No privileged role is selected or elevated by the reporting tool.
      await client.query("SET LOCAL row_security = off");
    }
    const masters = await client.query<Master>(
      `WITH ${selected}
      SELECT a.id, a."workspaceId", a."projectId", a.sku, a.unit, a.ean
      FROM "InventoryArticle" a JOIN selected p
        ON (p."workspaceId", p.id) = (a."workspaceId", a."projectId")
      ORDER BY a."workspaceId", a."projectId", a.id`,
      values,
    );
    const availability = await client.query<{ present: boolean }>(
      `SELECT to_regclass('public."InventoryArticleIdentifier"') IS NOT NULL AS present`,
    );
    const present = availability.rows[0]!.present;
    const alternate = present
      ? (
          await client.query<Identifier>(
            `WITH ${selected}
          SELECT a.id, a."workspaceId", a."projectId", a."articleId", a.kind, a.value
          FROM "InventoryArticleIdentifier" a JOIN selected p
            ON (p."workspaceId", p.id) = (a."workspaceId", a."projectId")
          ORDER BY a."workspaceId", a."projectId", a.id`,
            values,
          )
        ).rows
      : [];
    const references = (
      await client.query<Omit<References, "count"> & { count: string }>(
        referenceQuery,
        values,
      )
    ).rows.map((row): References => ({ ...row, count: Number(row.count) }));
    return summarizeInventory(
      masters.rows,
      alternate,
      references,
      options,
      present,
    );
  } finally {
    await client.query("ROLLBACK");
  }
}

const usage = `Usage:
  node --import tsx scripts/inventory-identity-preflight.ts --all [--details]
  node --import tsx scripts/inventory-identity-preflight.ts --workspace UUID --project UUID [--details]

Set INVENTORY_PREFLIGHT_DATABASE_URL to an authorized PostgreSQL connection.
The report only queries a read-only repeatable snapshot. --all fails if row-level
security applies to a queried table. The explicit project mode reports only rows visible to
the role and omits cross-project comparisons. --details adds affected UUIDs
and recorded unit spellings. Successful reporting is exit 0 even with findings.`;

export function preflightOptions(args: string[]): Options | "help" {
  const { values } = parseArgs({
    args,
    options: {
      all: { type: "boolean" },
      workspace: { type: "string" },
      project: { type: "string" },
      details: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return "help";
  if (
    values.all &&
    values.workspace === undefined &&
    values.project === undefined
  )
    return { scope: null, details: values.details };
  if (
    !values.all &&
    values.workspace &&
    values.project &&
    uuid.test(values.workspace) &&
    uuid.test(values.project)
  )
    return {
      scope: { workspaceId: values.workspace, projectId: values.project },
      details: values.details,
    };
  throw new Error("Specify --all or both a workspace and project UUID.");
}

async function main() {
  let options: Options | "help";
  try {
    options = preflightOptions(process.argv.slice(2));
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  if (options === "help") {
    console.log(usage);
    return;
  }
  const connectionString = process.env.INVENTORY_PREFLIGHT_DATABASE_URL;
  if (!connectionString) {
    console.error(
      "Set INVENTORY_PREFLIGHT_DATABASE_URL before running the preflight.",
    );
    process.exitCode = 2;
    return;
  }
  let client: Client | undefined;
  try {
    client = new Client({ connectionString });
    await client.connect();
    const report = await inspectInventoryIdentities(client, options);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    const code =
      error &&
      typeof error === "object" &&
      "code" in error &&
      typeof error.code === "string" &&
      /^[A-Z0-9]{5}$/.test(error.code)
        ? ` PostgreSQL ${error.code}.`
        : "";
    const reason =
      error instanceof ProjectUnavailable
        ? "The requested project is unavailable under the selected role."
        : "Check the connection and required table reads. --all requires a role that sees the complete database scope.";
    console.error(
      `Inventory preflight did not produce a report.${code} ${reason}`,
    );
    process.exitCode = 1;
  } finally {
    await client?.end().catch(() => undefined);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  await main();
