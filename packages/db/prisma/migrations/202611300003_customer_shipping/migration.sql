-- EOP #37: additive pilot; no existing rows are rewritten.
ALTER TABLE "CrmContact" ADD CONSTRAINT "CrmContact_project_id_key" UNIQUE ("projectId",id);
ALTER TABLE "ClientDocumentVersion" ADD CONSTRAINT "ClientDocumentVersion_project_id_key" UNIQUE ("projectId",id);
CREATE TABLE "FinanceShipment" (
id uuid PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"deliveryId" uuid NOT NULL,
"companyId" uuid NOT NULL,
"originShipmentId" uuid,
"externalKey" text NOT NULL,
"requestHash" text NOT NULL,
"carrier" text NOT NULL,
"service" text NOT NULL,
"parcel" jsonb NOT NULL,
"lines" jsonb NOT NULL,
"bookingState" text NOT NULL DEFAULT 'pending',
"leaseToken" uuid,
"leaseUntil" timestamptz(3),
"labelFileId" uuid,
"providerReference" text NOT NULL,
"bookingId" text,
"trackingNumber" text,
"costMinor" integer,
"currency" text,
"status" text NOT NULL DEFAULT 'pending',
"lastEventAt" timestamptz(3),
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey"),
UNIQUE ("projectId","providerReference"),
UNIQUE ("projectId","labelFileId"),
FOREIGN KEY ("projectId","deliveryId") REFERENCES "FinanceDelivery" ("projectId",id),
FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId",id),
FOREIGN KEY ("projectId","originShipmentId") REFERENCES "FinanceShipment" ("projectId",id),
FOREIGN KEY ("projectId","labelFileId") REFERENCES "File" ("projectId",id),
CHECK ("originShipmentId" IS NULL OR "originShipmentId" <> id),
CHECK ("bookingState" IN ('pending','booking','uncertain','booked')),
CHECK ("costMinor" IS NULL OR "costMinor">=0),
CHECK ("bookingState" <> 'booked' OR ("bookingId" IS NOT NULL AND "labelFileId" IS NOT NULL AND "trackingNumber" IS NOT NULL))
);
ALTER TABLE "FinanceShipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceShipment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceShipment" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceTrackingEvent" (
id uuid PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"shipmentId" uuid NOT NULL,
"externalKey" text NOT NULL,
"state" text NOT NULL,
"occurredAt" timestamptz(3) NOT NULL,
"notified" boolean NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","shipmentId","externalKey"),
FOREIGN KEY ("projectId","shipmentId") REFERENCES "FinanceShipment" ("projectId",id)
);
ALTER TABLE "FinanceTrackingEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceTrackingEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceTrackingEvent" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceReturnCase" (
id uuid PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"companyId" uuid NOT NULL,
"originShipmentId" uuid NOT NULL,
"shipmentId" uuid NOT NULL,
"externalKey" text NOT NULL,
"requestHash" text NOT NULL,
"reason" text NOT NULL,
"customerMessage" text NOT NULL,
"state" text NOT NULL DEFAULT 'requested',
"receivedAt" timestamptz(3),
"createdBy" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey"),
UNIQUE ("projectId","originShipmentId"),
UNIQUE ("projectId","shipmentId"),
FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId",id),
FOREIGN KEY ("projectId","originShipmentId") REFERENCES "FinanceShipment" ("projectId",id),
FOREIGN KEY ("projectId","shipmentId") REFERENCES "FinanceShipment" ("projectId",id)
);
ALTER TABLE "FinanceReturnCase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceReturnCase" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceReturnCase" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "CustomerPortalMember" (
id uuid PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"companyId" uuid NOT NULL,
"contactId" uuid NOT NULL,
"email" text NOT NULL,
"tokenHash" text NOT NULL,
"expiresAt" timestamptz(3) NOT NULL,
"redeemedAt" timestamptz(3),
"userId" text,
"revokedAt" timestamptz(3),
"createdBy" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","tokenHash"),
FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId",id),
FOREIGN KEY ("projectId","contactId") REFERENCES "CrmContact" ("projectId",id)
);
ALTER TABLE "CustomerPortalMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CustomerPortalMember" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "CustomerPortalMember" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE INDEX "CustomerPortalMember_user_idx" ON "CustomerPortalMember" ("projectId","userId");
CREATE TABLE "CustomerPortalGrant" (
id uuid PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"memberId" uuid NOT NULL,
"documentVersionId" uuid,
"offerId" uuid,
"shipmentId" uuid,
"returnCaseId" uuid,
"canDecide" boolean NOT NULL DEFAULT false,
"revokedAt" timestamptz(3),
"createdBy" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","memberId","documentVersionId"),
UNIQUE ("projectId","memberId","offerId"),
UNIQUE ("projectId","memberId","shipmentId"),
UNIQUE ("projectId","memberId","returnCaseId"),
FOREIGN KEY ("projectId","memberId") REFERENCES "CustomerPortalMember" ("projectId",id),
FOREIGN KEY ("projectId","documentVersionId") REFERENCES "ClientDocumentVersion" ("projectId",id),
FOREIGN KEY ("projectId","offerId") REFERENCES "FinanceSaleOffer" ("projectId",id),
FOREIGN KEY ("projectId","shipmentId") REFERENCES "FinanceShipment" ("projectId",id),
FOREIGN KEY ("projectId","returnCaseId") REFERENCES "FinanceReturnCase" ("projectId",id),
CHECK (num_nonnulls("documentVersionId","offerId","shipmentId","returnCaseId") = 1)
);
ALTER TABLE "CustomerPortalGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CustomerPortalGrant" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "CustomerPortalGrant" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
