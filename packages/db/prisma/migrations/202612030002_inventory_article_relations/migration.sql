BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE "InventoryArticleRelation" (
  id uuid PRIMARY KEY,
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "sourceArticleId" uuid,
  "sourceGroupId" uuid,
  "targetArticleId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('accessory','spare_part','alternative','cross_sell','up_sell','compatible')),
  active boolean NOT NULL DEFAULT true,
  "sortOrder" int NOT NULL DEFAULT 0 CHECK ("sortOrder" >= 0),
  note text CHECK (length(note) <= 800),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "createdBy" text NOT NULL,
  "updatedAt" timestamptz(3) NOT NULL DEFAULT now(),
  "updatedBy" text NOT NULL,
  CONSTRAINT inventory_relation_source_check CHECK (
    ("sourceArticleId" IS NOT NULL AND "sourceGroupId" IS NULL AND "sourceArticleId" <> "targetArticleId") OR
    ("sourceArticleId" IS NULL AND "sourceGroupId" IS NOT NULL AND kind IN ('accessory','cross_sell','up_sell'))
  ),
  CONSTRAINT inventory_relation_pair_check CHECK (kind <> 'compatible' OR ("sourceArticleId" < "targetArticleId" AND "sortOrder" = 0)),
  FOREIGN KEY ("workspaceId","projectId","sourceArticleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","sourceGroupId")
    REFERENCES "InventoryVariantGroup" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","targetArticleId")
    REFERENCES "InventoryArticle" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX inventory_relation_article_key ON "InventoryArticleRelation" ("projectId","sourceArticleId",kind,"targetArticleId") WHERE "sourceArticleId" IS NOT NULL;
CREATE UNIQUE INDEX inventory_relation_group_key ON "InventoryArticleRelation" ("projectId","sourceGroupId",kind,"targetArticleId") WHERE "sourceGroupId" IS NOT NULL;
CREATE INDEX inventory_relation_target_idx ON "InventoryArticleRelation" ("projectId","targetArticleId",kind);

CREATE TABLE "InventoryArticleRelationPolicy" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  "replaceKinds" text[] NOT NULL DEFAULT '{}' CHECK (
    "replaceKinds" <@ ARRAY['accessory','cross_sell','up_sell']::text[] AND array_position("replaceKinds", NULL) IS NULL
  ),
  PRIMARY KEY ("projectId","articleId"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("articleId") REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE
);

CREATE TABLE "InventoryArticleRelationExclusion" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "articleId" uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('accessory','cross_sell','up_sell')),
  "targetArticleId" uuid NOT NULL CHECK ("targetArticleId" <> "articleId"),
  PRIMARY KEY ("projectId","articleId",kind,"targetArticleId"),
  FOREIGN KEY ("workspaceId","projectId","articleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) ON DELETE CASCADE,
  FOREIGN KEY ("articleId") REFERENCES "InventoryVariant" ("articleId") ON DELETE CASCADE,
  FOREIGN KEY ("workspaceId","projectId","targetArticleId") REFERENCES "InventoryArticle" ("workspaceId","projectId",id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX inventory_relation_exclusion_target_idx ON "InventoryArticleRelationExclusion" ("projectId","targetArticleId");

DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['InventoryArticleRelation','InventoryArticleRelationPolicy','InventoryArticleRelationExclusion'] LOOP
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

CREATE VIEW "InventoryEffectiveArticleRelation" WITH (security_invoker = true) AS
SELECT r."workspaceId",r."projectId",r.id,r.kind,r."sourceArticleId" AS "sourceId",r."targetArticleId" AS "targetId",
  r."sourceGroupId",r.note,r."sortOrder",CASE WHEN r.kind = 'compatible' THEN 'compatibility' ELSE 'own' END AS origin
FROM "InventoryArticleRelation" r WHERE r.active AND r."sourceArticleId" IS NOT NULL
UNION ALL
SELECT r."workspaceId",r."projectId",r.id,r.kind,r."targetArticleId",r."sourceArticleId",r."sourceGroupId",r.note,r."sortOrder",'compatibility'
FROM "InventoryArticleRelation" r WHERE r.active AND r.kind = 'compatible'
UNION ALL
SELECT r."workspaceId",r."projectId",r.id,r.kind,v."articleId",r."targetArticleId",r."sourceGroupId",r.note,r."sortOrder",'group'
FROM "InventoryArticleRelation" r
JOIN "InventoryVariant" v ON (v."workspaceId",v."projectId",v."groupId") = (r."workspaceId",r."projectId",r."sourceGroupId")
LEFT JOIN "InventoryArticleRelationPolicy" p ON (p."workspaceId",p."projectId",p."articleId") = (v."workspaceId",v."projectId",v."articleId")
WHERE r.active AND v."articleId" <> r."targetArticleId"
  AND NOT (r.kind = ANY(COALESCE(p."replaceKinds", '{}'::text[])))
  AND NOT EXISTS (SELECT FROM "InventoryArticleRelationExclusion" e
    WHERE (e."workspaceId",e."projectId",e."articleId",e.kind,e."targetArticleId") =
      (v."workspaceId",v."projectId",v."articleId",r.kind,r."targetArticleId"))
  AND NOT EXISTS (SELECT FROM "InventoryArticleRelation" own
    WHERE (own."workspaceId",own."projectId",own."sourceArticleId",own.kind,own."targetArticleId") =
      (v."workspaceId",v."projectId",v."articleId",r.kind,r."targetArticleId") AND own.active)
UNION ALL
SELECT a."workspaceId",a."projectId",a.id,'successor',a.id,a."successorArticleId",NULL::uuid,NULL::text,0,'successor'
FROM "InventoryArticle" a WHERE a."successorArticleId" IS NOT NULL;
COMMIT;
