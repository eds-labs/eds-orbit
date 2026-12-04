BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesCustomerProfile"
  ADD COLUMN "deliveryTerms" text CHECK (char_length(btrim("deliveryTerms")) BETWEEN 1 AND 1000),
  ADD COLUMN "dispatchInstructions" text CHECK (char_length(btrim("dispatchInstructions")) BETWEEN 1 AND 1000);

CREATE TABLE "SalesOfferDeliveryDetails" (
  "workspaceId" uuid NOT NULL,
  "projectId" uuid NOT NULL,
  "offerId" uuid NOT NULL,
  "deliveryTerms" text CHECK (char_length(btrim("deliveryTerms")) BETWEEN 1 AND 1000),
  "dispatchInstructions" text CHECK (char_length(btrim("dispatchInstructions")) BETWEEN 1 AND 1000),
  PRIMARY KEY ("projectId", "offerId"),
  CHECK ("deliveryTerms" IS NOT NULL OR "dispatchInstructions" IS NOT NULL),
  FOREIGN KEY ("workspaceId", "projectId") REFERENCES "Project" ("workspaceId", id) ON DELETE CASCADE,
  FOREIGN KEY ("projectId", "offerId") REFERENCES "FinanceSaleOffer" ("projectId", id) ON DELETE CASCADE
);

ALTER TABLE "SalesOfferDeliveryDetails" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SalesOfferDeliveryDetails" FORCE ROW LEVEL SECURITY;
CREATE POLICY project_isolation ON "SalesOfferDeliveryDetails" USING (
  "workspaceId" = nullif(current_setting('app.workspace_id', true), '')::uuid
  AND "projectId" = nullif(current_setting('app.project_id', true), '')::uuid
);

GRANT UPDATE ("deliveryTerms", "dispatchInstructions") ON "SalesCustomerProfile" TO orbit_app;
GRANT SELECT, INSERT ON "SalesOfferDeliveryDetails" TO orbit_app;

COMMIT;
