-- Aggregate-only AP01.2 preflight. Use psql -X -v ON_ERROR_STOP=1 with a
-- deliberately authorized connection that can see the entire database.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL row_security = off;

WITH RECURSIVE
  categories AS MATERIALIZED (
    SELECT id, "workspaceId", "projectId", "parentId", "sortOrder",
           to_jsonb(category)->>'categoryNumber' AS category_number
    FROM public."InventoryCategory" category
  ),
  rooted AS (
    SELECT id, "workspaceId", "projectId" FROM categories WHERE "parentId" IS NULL
    UNION ALL
    SELECT child.id, child."workspaceId", child."projectId"
    FROM categories child
    JOIN rooted parent ON (child."workspaceId", child."projectId", child."parentId") =
                          (parent."workspaceId", parent."projectId", parent.id)
  ),
  assignments AS MATERIALIZED (
    SELECT link."workspaceId", link."projectId", link."articleId", link."categoryId",
           coalesce((to_jsonb(link)->>'isPrimary')::boolean, false) AS is_primary,
           article.id IS NULL AS missing_article,
           article.id IS NOT NULL AND (article."workspaceId", article."projectId") <>
                                      (link."workspaceId", link."projectId") AS foreign_article,
           category.id IS NULL AS missing_category,
           category.id IS NOT NULL AND (category."workspaceId", category."projectId") <>
                                       (link."workspaceId", link."projectId") AS foreign_category
    FROM public."InventoryArticleCategory" link
    LEFT JOIN public."InventoryArticle" article ON article.id = link."articleId"
    LEFT JOIN categories category ON category.id = link."categoryId"
  ),
  numbered AS (
    SELECT categories.*,
           row_number() OVER (PARTITION BY "projectId" ORDER BY "sortOrder", id)::text AS suffix
    FROM categories
  ),
  resulting_numbers AS (
    SELECT "projectId", coalesce(nullif(category_number, ''),
           'CAT-' || lpad(suffix, greatest(length(suffix), 6), '0')) AS proposed_number
    FROM numbered
  )
SELECT jsonb_pretty(jsonb_build_object(
  'coverage', 'database_requires_unfiltered_rows',
  'categories', (SELECT count(*) FROM categories),
  'projectsWithCategories', (SELECT count(DISTINCT "projectId") FROM categories),
  'assignments', (SELECT count(*) FROM assignments),
  'articlesWithAssignments', (SELECT count(DISTINCT "articleId") FROM assignments),
  'primaryAssignments', (SELECT count(*) FROM assignments WHERE is_primary),
  'multiplePrimaryGroups', (SELECT count(*) FROM (
    SELECT 1 FROM assignments WHERE is_primary GROUP BY "projectId", "articleId" HAVING count(*) > 1
  ) grouped),
  'duplicateAssignmentGroups', (SELECT count(*) FROM (
    SELECT 1 FROM assignments GROUP BY "projectId", "articleId", "categoryId" HAVING count(*) > 1
  ) grouped),
  'orphanArticleAssignments', (SELECT count(*) FROM assignments WHERE missing_article),
  'orphanCategoryAssignments', (SELECT count(*) FROM assignments WHERE missing_category),
  'crossProjectArticleAssignments', (SELECT count(*) FROM assignments WHERE foreign_article),
  'crossProjectCategoryAssignments', (SELECT count(*) FROM assignments WHERE foreign_category),
  'categoriesOutsideProjectScope', (
    SELECT count(*) FROM categories category LEFT JOIN public."Project" project
      ON (project."workspaceId", project.id) = (category."workspaceId", category."projectId")
    WHERE project.id IS NULL
  ),
  'missingParents', (
    SELECT count(*) FROM categories child LEFT JOIN categories parent ON parent.id = child."parentId"
    WHERE child."parentId" IS NOT NULL AND parent.id IS NULL
  ),
  'crossProjectParents', (
    SELECT count(*) FROM categories child JOIN categories parent ON parent.id = child."parentId"
    WHERE (parent."workspaceId", parent."projectId") <> (child."workspaceId", child."projectId")
  ),
  'selfParents', (SELECT count(*) FROM categories WHERE id = "parentId"),
  'categoriesWithoutRootPath', (
    SELECT count(*) FROM categories category
    WHERE NOT EXISTS (SELECT 1 FROM rooted WHERE rooted.id = category.id)
  ),
  'sortOrder', (SELECT jsonb_build_object(
    'minimum', min("sortOrder"),
    'maximum', max("sortOrder"),
    'outsideSupportedRange', count(*) FILTER (WHERE "sortOrder" NOT BETWEEN 0 AND 10000),
    'siblingTieGroups', (SELECT count(*) FROM (
      SELECT 1 FROM categories GROUP BY "projectId", "parentId", "sortOrder" HAVING count(*) > 1
    ) grouped)
  ) FROM categories),
  'numbering', jsonb_build_object(
    'columnPresent', EXISTS (
      SELECT 1 FROM pg_attribute WHERE attrelid = 'public."InventoryCategory"'::regclass
        AND attname = 'categoryNumber' AND NOT attisdropped
    ),
    'existingNumbers', (SELECT count(*) FROM categories WHERE nullif(category_number, '') IS NOT NULL),
    'invalidExistingFormat', (SELECT count(*) FROM categories
      WHERE nullif(category_number, '') IS NOT NULL
        AND category_number COLLATE "C" !~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'),
    'projectNumberConflictGroups', (SELECT count(*) FROM (
      SELECT 1 FROM resulting_numbers GROUP BY "projectId", proposed_number HAVING count(*) > 1
    ) grouped)
  )
));

ROLLBACK;
