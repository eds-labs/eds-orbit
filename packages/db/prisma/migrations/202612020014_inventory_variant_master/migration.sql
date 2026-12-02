BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryVariantMaster" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "manufacturerId" uuid,
  "brandId" uuid,
  "itemGroupId" uuid,
  "originCountry" text CHECK ("originCountry" COLLATE "C" ~ '^[A-Z]{2}$'),
  "customsCode" text CHECK (char_length("customsCode") BETWEEN 1 AND 40),
  "customsSystem" text CHECK ("customsSystem" IS NULL OR "customsCode" IS NOT NULL),
  PRIMARY KEY ("projectId","groupId"),
  FOREIGN KEY ("workspaceId","projectId","groupId") REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","manufacturerId") REFERENCES "InventoryManufacturer" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","brandId") REFERENCES "InventoryBrand" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY ("workspaceId","projectId","itemGroupId") REFERENCES "InventoryItemGroup" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "InventoryVariantGroupCategory" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "categoryId" uuid NOT NULL,
  "isPrimary" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("projectId","groupId","categoryId"),
  FOREIGN KEY ("workspaceId","projectId","groupId") REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","categoryId") REFERENCES "InventoryCategory" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX inv_variant_group_primary_category
  ON "InventoryVariantGroupCategory" ("projectId","groupId") WHERE "isPrimary";
CREATE INDEX inv_variant_group_category_reverse ON "InventoryVariantGroupCategory" ("projectId","categoryId");

CREATE TABLE "InventoryVariantGroupTag" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "groupId" uuid NOT NULL,
  "tagId" uuid NOT NULL,
  domain text NOT NULL DEFAULT 'inventory.article' CHECK (domain = 'inventory.article'),
  PRIMARY KEY ("projectId","groupId","tagId"),
  FOREIGN KEY ("workspaceId","projectId","groupId") REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId",domain,"tagId") REFERENCES "ErpTag" ("workspaceId","projectId",domain,id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "InventoryVariantMasterPolicy" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "emptyFields" text[] NOT NULL DEFAULT '{}'
    CHECK ("emptyFields" <@ ARRAY['manufacturerId','brandId','itemGroupId','originCountry','customs','primaryCategory']::text[]
       AND array_position("emptyFields", NULL) IS NULL),
  "withoutGroupCategories" boolean NOT NULL DEFAULT false,
  "withoutGroupTags" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("projectId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("articleId") REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE
);

CREATE TABLE "InventoryVariantCategoryExclusion" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "categoryId" uuid NOT NULL,
  PRIMARY KEY ("projectId","articleId","categoryId"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("articleId") REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","categoryId") REFERENCES "InventoryCategory" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE "InventoryVariantTagExclusion" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "tagId" uuid NOT NULL,
  domain text NOT NULL DEFAULT 'inventory.article' CHECK (domain = 'inventory.article'),
  PRIMARY KEY ("projectId","articleId","tagId"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("articleId") REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId",domain,"tagId") REFERENCES "ErpTag" ("workspaceId","projectId",domain,id) DEFERRABLE INITIALLY DEFERRED
);

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'InventoryVariantMaster','InventoryVariantGroupCategory','InventoryVariantGroupTag',
    'InventoryVariantMasterPolicy','InventoryVariantCategoryExclusion','InventoryVariantTagExclusion'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', relation_name);
    EXECUTE format($policy$
      CREATE POLICY project_scope ON %I
      USING ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
      WITH CHECK ("workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
         AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid)
    $policy$, relation_name);
  END LOOP;
END $$;

CREATE VIEW "InventoryEffectiveArticleMaster" WITH (security_invoker = true) AS
SELECT a."workspaceId", a."projectId", a.id AS "articleId", v."groupId",
  COALESCE(a."manufacturerId", CASE WHEN NOT ('manufacturerId' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."manufacturerId" END) AS "manufacturerId",
  COALESCE(a."brandId", CASE WHEN NOT ('brandId' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."brandId" END) AS "brandId",
  COALESCE(a."itemGroupId", CASE WHEN NOT ('itemGroupId' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."itemGroupId" END) AS "itemGroupId",
  COALESCE(a."originCountry", CASE WHEN NOT ('originCountry' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."originCountry" END) AS "originCountry",
  COALESCE(a."customsCode", CASE WHEN NOT ('customs' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."customsCode" END) AS "customsCode",
  CASE WHEN a."customsCode" IS NOT NULL THEN a."customsSystem"
       WHEN NOT ('customs' = ANY(COALESCE(p."emptyFields",'{}'))) THEN g."customsSystem" END AS "customsSystem"
FROM "InventoryArticle" a
LEFT JOIN "InventoryVariant" v ON (v."workspaceId",v."projectId",v."articleId")=(a."workspaceId",a."projectId",a.id)
LEFT JOIN "InventoryVariantMaster" g ON (g."workspaceId",g."projectId",g."groupId")=(v."workspaceId",v."projectId",v."groupId")
LEFT JOIN "InventoryVariantMasterPolicy" p ON (p."workspaceId",p."projectId",p."articleId")=(a."workspaceId",a."projectId",a.id);

CREATE VIEW "InventoryEffectiveArticleCategory" WITH (security_invoker = true) AS
WITH assigned AS (
  SELECT "workspaceId","projectId","articleId","categoryId","isPrimary" AS own_primary,false AS group_primary
  FROM "InventoryArticleCategory"
  UNION ALL
  SELECT v."workspaceId",v."projectId",v."articleId",g."categoryId",false,g."isPrimary"
  FROM "InventoryVariant" v
  JOIN "InventoryVariantGroupCategory" g
    ON (g."workspaceId",g."projectId",g."groupId")=(v."workspaceId",v."projectId",v."groupId")
  LEFT JOIN "InventoryVariantMasterPolicy" p
    ON (p."workspaceId",p."projectId",p."articleId")=(v."workspaceId",v."projectId",v."articleId")
  WHERE NOT COALESCE(p."withoutGroupCategories", false)
    AND NOT EXISTS (SELECT FROM "InventoryVariantCategoryExclusion" x
      WHERE (x."workspaceId",x."projectId",x."articleId",x."categoryId")=
        (v."workspaceId",v."projectId",v."articleId",g."categoryId"))
), merged AS (
  SELECT "workspaceId","projectId","articleId","categoryId",bool_or(own_primary) AS own_primary,bool_or(group_primary) AS group_primary
  FROM assigned GROUP BY "workspaceId","projectId","articleId","categoryId"
)
SELECT m."workspaceId",m."projectId",m."articleId",m."categoryId",
  m.own_primary OR (m.group_primary AND NOT ('primaryCategory' = ANY(COALESCE(p."emptyFields",'{}')))
    AND NOT bool_or(m.own_primary) OVER (PARTITION BY m."workspaceId",m."projectId",m."articleId")) AS "isPrimary"
FROM merged m
LEFT JOIN "InventoryVariantMasterPolicy" p ON (p."workspaceId",p."projectId",p."articleId")=(m."workspaceId",m."projectId",m."articleId");

CREATE VIEW "InventoryEffectiveArticleTag" WITH (security_invoker = true) AS
SELECT "workspaceId","projectId","articleId","tagId",domain FROM "InventoryArticleTag"
UNION
SELECT v."workspaceId",v."projectId",v."articleId",g."tagId",g.domain
FROM "InventoryVariant" v
JOIN "InventoryVariantGroupTag" g ON (g."workspaceId",g."projectId",g."groupId")=(v."workspaceId",v."projectId",v."groupId")
LEFT JOIN "InventoryVariantMasterPolicy" p ON (p."workspaceId",p."projectId",p."articleId")=(v."workspaceId",v."projectId",v."articleId")
WHERE NOT COALESCE(p."withoutGroupTags", false)
  AND NOT EXISTS (SELECT FROM "InventoryVariantTagExclusion" x
    WHERE (x."workspaceId",x."projectId",x."articleId",x."tagId")=(v."workspaceId",v."projectId",v."articleId",g."tagId"));
COMMIT;
