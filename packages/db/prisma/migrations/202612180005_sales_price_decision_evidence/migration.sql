BEGIN;
SET LOCAL lock_timeout = '10s';

-- Keep extended policy out of the v1 JSON value. A channel-bound revision is
-- archived for a v1 reader. Its separate activation bit is understood by PR03.
ALTER TABLE "SalesPriceRuleRevision" ADD COLUMN "resolverOptions" jsonb;

CREATE TABLE "SalesOfferPriceEvidence" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "offerId" uuid NOT NULL,
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'),
  PRIMARY KEY ("projectId", "offerId"),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "offerId") REFERENCES "FinanceSaleOffer" ("projectId", id) ON DELETE CASCADE
);
ALTER TABLE "SalesOfferPriceEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesOfferPriceEvidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesOfferPriceEvidence" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true),'')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true),'')::uuid
);
GRANT SELECT, INSERT ON "SalesOfferPriceEvidence" TO orbit_app;

COMMIT;
