-- Additive modular-domain extraction. Physical identities/history remain stable.
ALTER TABLE "FinanceCounterparty" ADD COLUMN roles TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "FinanceCounterparty" ADD CONSTRAINT "business_partner_roles" CHECK (roles <@ ARRAY['customer','supplier']::TEXT[]);
ALTER TABLE "FinanceSaleLine" ALTER COLUMN "itemId" DROP NOT NULL;
ALTER TABLE "FinanceSaleLine" ALTER COLUMN "categoryId" DROP NOT NULL;
ALTER TABLE "FinanceSubscription" ALTER COLUMN "categoryId" DROP NOT NULL;
ALTER TABLE "FinanceIssuedInvoice" ALTER COLUMN "invoiceId" DROP NOT NULL;
CREATE TABLE "FinanceDocumentHandoff" (
 id UUID PRIMARY KEY,
 "workspaceId" UUID NOT NULL,
 "projectId" UUID NOT NULL,
 "sourceModule" TEXT NOT NULL,
 "sourceDocumentId" TEXT NOT NULL,
 "sourceHash" TEXT NOT NULL,
 "invoiceId" UUID NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE ("projectId",id),
 UNIQUE ("projectId","sourceModule","sourceDocumentId"),
 FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
 FOREIGN KEY ("projectId","invoiceId") REFERENCES "FinanceInvoice" ("projectId",id),
 CHECK ("sourceModule"='sales'),
 CHECK (length("sourceDocumentId")>0),
 CHECK ("sourceHash" ~ '^[0-9a-f]{64}$')
);
ALTER TABLE "FinanceDocumentHandoff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceDocumentHandoff" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceDocumentHandoff" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
