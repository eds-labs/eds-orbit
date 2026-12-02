import { Prisma } from "../../../../../packages/db/src/index.ts";
import { effectiveVariantMediaSelection } from "./variant-media-selection.ts";

/** Build the page projection and filters around the exact same scoped criteria. */
export function articleMediaSummaryJoin(
  locale: string,
  defaultLocale: string,
  documentType?: string,
) {
  const visible = effectiveVariantMediaSelection({
    workspace: Prisma.sql`article."workspaceId"`,
    project: Prisma.sql`article."projectId"`,
    id: Prisma.sql`article.id`,
  });
  return Prisma.sql`
    CROSS JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE link.kind = 'image')::int AS "imageCount",
        count(*) FILTER (WHERE link.kind = 'document')::int AS "documentCount",
        bool_or(effective."effectiveMain") IS TRUE AS "hasMainImage",
        (jsonb_agg(jsonb_build_object(
          'assignmentId', link.id, 'versionId', version.id, 'alt',
          CASE WHEN alternative.decorative THEN NULL ELSE alternative.alt END,
          'decorative', COALESCE(alternative.decorative, false)
        )) FILTER (WHERE effective."effectiveMain")) -> 0 AS "mainImage",
        bool_or(link.kind = 'document' AND version."validUntil" < project_clock.today) IS TRUE
          AS "hasExpiredDocuments",
        bool_or(link.kind = 'image' AND NOT COALESCE(alternative.decorative, false)
          AND COALESCE(btrim(alternative.alt), '') = '') IS TRUE AS "missingAlt",
        bool_or(link.kind = 'document' AND (
          active_release.id IS NULL OR link.visibility <> 'external'
          OR version."validUntil" < project_clock.today OR version."validFrom" > project_clock.today
        )) IS TRUE AS "hasUnreleasedDocuments",
        bool_or(link.kind = 'document' AND link.role = ${documentType ?? null}) IS TRUE AS "matchesMediaDocumentType"
      FROM LATERAL (${visible}) AS effective
      JOIN "InventoryMediaAssignment" AS link
        ON (link."workspaceId",link."projectId",link.id) =
          (article."workspaceId",article."projectId",effective.id)
      JOIN "InventoryMediaAsset" AS asset
        ON (asset."workspaceId",asset."projectId",asset.id) = (link."workspaceId",link."projectId",link."assetId")
      JOIN "InventoryMediaVersion" AS version
        ON (version."workspaceId",version."projectId",version."assetId",version.id)
           = (asset."workspaceId",asset."projectId",asset.id,asset."currentVersionId")
      CROSS JOIN LATERAL (
        SELECT (CURRENT_TIMESTAMP AT TIME ZONE timezone)::date AS today
        FROM "Project" WHERE id = article."projectId" AND "workspaceId" = article."workspaceId"
      ) AS project_clock
      LEFT JOIN "InventoryMediaRelease" AS active_release
        ON effective.source = 'child' AND (active_release."projectId",active_release."assignmentId",active_release."versionId")
           = (link."projectId",link.id,version.id) AND active_release."revokedAt" IS NULL
      LEFT JOIN LATERAL (
        SELECT value ->> 'alt' AS alt, value ->> 'decorative' = 'true' AS decorative
        FROM jsonb_array_elements(link.metadata)
        WHERE (value ->> 'locale') IN (${locale}, ${defaultLocale})
          AND (value ->>'alt' IS NOT NULL OR value ->> 'decorative' = 'true')
        ORDER BY (value ->> 'locale' = ${locale}) DESC
        LIMIT 1
      ) AS alternative ON link.kind = 'image'
      WHERE effective.exclusion IS NULL
    ) AS media_status
  `;
}
