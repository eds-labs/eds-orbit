import { Prisma } from "../../../../../packages/db/src/index.ts";

type GroupSql = {
  workspace: Prisma.Sql;
  project: Prisma.Sql;
  axes: Prisma.Sql;
};

export function defaultMediaAxisPriority(group: GroupSql) {
  return Prisma.sql`ARRAY(
    SELECT definition.id
    FROM "InventoryAttributeDefinition" AS definition
    WHERE (definition."workspaceId",definition."projectId") = (${group.workspace},${group.project})
      AND definition.id = ANY(${group.axes})
    ORDER BY definition.code COLLATE "C", definition.id
  )`;
}

type ArticleSql = {
  workspace: Prisma.Sql;
  project: Prisma.Sql;
  id: Prisma.Sql;
};

export type EffectiveMediaIdentity = {
  id: string;
  source: "child" | "option" | "group";
  definitionId: string | null;
  optionId: string | null;
  effectiveMain: boolean;
  exclusion: "explicit" | "replaced" | null;
};

/** Shared for the scoped child detail and the pre-pagination article aggregate.
 * Each lateral call is anchored to the corresponding existing article identity.
 */
export function effectiveVariantMediaSelection(
  article: ArticleSql,
  prospective?: { groupId: Prisma.Sql; optionIds: Prisma.Sql },
) {
  const defaultPriority = defaultMediaAxisPriority({
    workspace: Prisma.sql`template."workspaceId"`,
    project: Prisma.sql`template."projectId"`,
    axes: Prisma.sql`template."axisIds"`,
  });
  const context = prospective
    ? Prisma.sql`
      SELECT template.id AS "groupId", template."axisIds", ${prospective.optionIds} AS "optionIds",
        COALESCE(group_preferences."axisPriority", ${defaultPriority}) AS priority,
        false AS "replaceGallery", false AS "noMain"
      FROM "InventoryVariantGroup" AS template
      LEFT JOIN "InventoryVariantMediaGroupPreference" AS group_preferences
        ON (group_preferences."workspaceId",group_preferences."projectId",group_preferences."groupId")
          = (template."workspaceId",template."projectId",template.id)
      WHERE (template."workspaceId",template."projectId",template.id)
        = (${article.workspace},${article.project},${prospective.groupId})
    `
    : Prisma.sql`
      SELECT template.id AS "groupId", template."axisIds", child."optionIds",
        COALESCE(group_preferences."axisPriority", ${defaultPriority}) AS priority,
        COALESCE(preferences."replaceGallery", false) AS "replaceGallery",
        COALESCE(preferences."noMain", false) AS "noMain"
      FROM "InventoryVariant" AS child
      JOIN "InventoryVariantGroup" AS template
        ON (template."workspaceId",template."projectId",template.id)
           = (child."workspaceId",child."projectId",child."groupId")
      LEFT JOIN "InventoryVariantMediaGroupPreference" AS group_preferences
        ON (group_preferences."workspaceId",group_preferences."projectId",group_preferences."groupId")
           = (template."workspaceId",template."projectId",template.id)
      LEFT JOIN "InventoryVariantMediaPreference" AS preferences
        ON (preferences."workspaceId",preferences."projectId",preferences."articleId")
           = (child."workspaceId",child."projectId",child."articleId")
      WHERE (child."workspaceId",child."projectId",child."articleId") = (${article.workspace},${article.project},${article.id})
    `;
  return Prisma.sql`
    WITH context AS (${context}
    ), candidates AS (
      SELECT link.id, link."assetId", link.kind,
        CASE WHEN link.kind = 'image' THEN COALESCE(revision."fileId", link."assetId")
          ELSE link."assetId" END AS "deduplicationId",
        CASE WHEN link."ownerKind" = 'articles' THEN 0 WHEN matched."definitionId" IS NOT NULL THEN 1 ELSE 2 END AS tier,
        COALESCE(matched."axisOrder", 0) AS "axisOrder",
        COALESCE(matched."sortOrder", link."sortOrder") AS "galleryOrder",
        (CASE WHEN link."ownerKind" = 'articles' THEN 'child'
          WHEN matched."definitionId" IS NOT NULL THEN 'option' ELSE 'group' END)::text AS source,
        matched."definitionId", matched."optionId",
        link.kind = 'image' AND NOT COALESCE(c."noMain", false) AND
          (CASE WHEN matched."definitionId" IS NOT NULL THEN matched."preferredMain" ELSE link.main END) AS "mainCandidate",
        CASE WHEN exclusions."assignmentId" IS NOT NULL THEN 'explicit'
          WHEN link."ownerKind" = 'variant-groups' AND link.kind = 'image' AND c."replaceGallery"
          THEN 'replaced' ELSE NULL END::text AS exclusion
      FROM "InventoryMediaAssignment" AS link
      LEFT JOIN context AS c ON true
      JOIN "InventoryMediaAsset" AS asset
        ON (asset."workspaceId",asset."projectId",asset.id) = (link."workspaceId",link."projectId",link."assetId")
      JOIN "InventoryMediaVersion" AS revision
        ON (revision."workspaceId",revision."projectId",revision."assetId",revision.id)
           = (asset."workspaceId",asset."projectId",asset.id,asset."currentVersionId")
      LEFT JOIN "InventoryVariantMediaExclusion" AS exclusions
        ON (exclusions."workspaceId",exclusions."projectId",exclusions."articleId",exclusions."assignmentId")
           = (${article.workspace},${article.project},${article.id},link.id)
      LEFT JOIN LATERAL (
        SELECT mapped."definitionId", mapped."optionId", mapped."sortOrder", mapped."preferredMain",
          array_position(c.priority, mapped."definitionId") AS "axisOrder"
        FROM "InventoryVariantOptionImage" AS mapped
        WHERE (mapped."workspaceId",mapped."projectId",mapped."groupId",mapped."assignmentId")
          = (${article.workspace},${article.project},c."groupId",link.id)
          AND mapped."optionId" = c."optionIds"[array_position(c."axisIds", mapped."definitionId")]
        ORDER BY "axisOrder", mapped."sortOrder", mapped."definitionId"
        LIMIT 1
      ) AS matched ON link.kind = 'image' AND link."ownerKind" = 'variant-groups'
      WHERE (link."workspaceId",link."projectId") = (${article.workspace},${article.project})
        AND link."detachedAt" IS NULL
        AND (
          (link."ownerKind" = 'articles' AND link."ownerId" = ${article.id})
          OR (link."ownerKind" = 'variant-groups' AND link."ownerId" = c."groupId" AND (
            matched."definitionId" IS NOT NULL OR link.kind <> 'image' OR NOT EXISTS (
              SELECT 1 FROM "InventoryVariantOptionImage" AS mapped
              WHERE (mapped."workspaceId",mapped."projectId",mapped."groupId",mapped."assignmentId")
                = (${article.workspace},${article.project},c."groupId",link.id)
            )
          ))
        )
    ), effective AS (
      SELECT DISTINCT ON (kind, "deduplicationId") *
      FROM candidates
      WHERE exclusion IS NULL
      ORDER BY kind, "deduplicationId", tier, "axisOrder", "galleryOrder", id
    ), contents AS (
      SELECT * FROM effective
      UNION ALL
      SELECT * FROM candidates WHERE exclusion IS NOT NULL
    )
    SELECT id, source, "definitionId", "optionId", exclusion,
      (exclusion IS NULL AND "mainCandidate" AND
        count(*) FILTER (WHERE exclusion IS NULL AND "mainCandidate") OVER
          (ORDER BY tier, "axisOrder", "galleryOrder", id ROWS UNBOUNDED PRECEDING) = 1) AS "effectiveMain"
      ${prospective ? Prisma.sql`, row_number() OVER (ORDER BY tier, "axisOrder", "galleryOrder", id) AS "displayOrder"` : Prisma.empty}
    FROM contents
    ORDER BY tier, "axisOrder", "galleryOrder", id
  `;
}
