-- EOP #36: additive, no backfill. Snapshot/event rows are append-only through grants.
CREATE TABLE "FinanceIssuerRelease" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"profileVersion" integer NOT NULL,
"snapshot" jsonb NOT NULL,
"approvedBy" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE
);
ALTER TABLE "FinanceIssuerRelease" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceIssuerRelease" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceIssuerRelease" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceSaleOffer" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"companyId" uuid NOT NULL,
"revision" integer NOT NULL,
"externalKey" text NOT NULL,
"snapshot" jsonb NOT NULL,
"acceptedAt" timestamptz(3),
"acceptedBy" text,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey","revision"),
FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId","id")
);
ALTER TABLE "FinanceSaleOffer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSaleOffer" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceSaleOffer" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceStockItem" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"sku" text NOT NULL,
"variant" text NOT NULL,
"unit" text NOT NULL,
"location" text NOT NULL,
"onHand" integer NOT NULL DEFAULT 0,
"reserved" integer NOT NULL DEFAULT 0,
"version" integer NOT NULL DEFAULT 1,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","sku","location")
);
ALTER TABLE "FinanceStockItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceStockItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceStockItem" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceSaleOrder" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"offerId" uuid NOT NULL,
"externalKey" text NOT NULL,
"version" integer NOT NULL DEFAULT 1,
"status" text NOT NULL DEFAULT 'open',
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","offerId"),
UNIQUE ("projectId","externalKey"),
FOREIGN KEY ("projectId","offerId") REFERENCES "FinanceSaleOffer" ("projectId","id")
);
ALTER TABLE "FinanceSaleOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSaleOrder" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceSaleOrder" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceSaleLine" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"orderId" uuid NOT NULL,
"itemId" uuid NOT NULL,
"position" integer NOT NULL,
"quantity" integer NOT NULL,
"reserved" integer NOT NULL DEFAULT 0,
"delivered" integer NOT NULL DEFAULT 0,
"canceled" integer NOT NULL DEFAULT 0,
"unitNet" text NOT NULL,
"taxBasisPoints" integer NOT NULL,
"categoryId" uuid NOT NULL,
"description" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","orderId","position"),
FOREIGN KEY ("projectId","orderId") REFERENCES "FinanceSaleOrder" ("projectId","id"),
FOREIGN KEY ("projectId","itemId") REFERENCES "FinanceStockItem" ("projectId","id"),
FOREIGN KEY ("projectId","categoryId") REFERENCES "FinanceCategory" ("projectId","id")
);
ALTER TABLE "FinanceSaleLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSaleLine" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceSaleLine" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceStockMovement" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"itemId" uuid NOT NULL,
"externalKey" text NOT NULL,
"kind" text NOT NULL,
"delta" integer NOT NULL,
"reservedDelta" integer NOT NULL,
"reason" text NOT NULL,
"requestHash" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey"),
FOREIGN KEY ("projectId","itemId") REFERENCES "FinanceStockItem" ("projectId","id")
);
ALTER TABLE "FinanceStockMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceStockMovement" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceStockMovement" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceDelivery" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"orderId" uuid NOT NULL,
"externalKey" text NOT NULL,
"requestHash" text NOT NULL,
"deliveredOn" date NOT NULL,
"lines" jsonb NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey"),
FOREIGN KEY ("projectId","orderId") REFERENCES "FinanceSaleOrder" ("projectId","id")
);
ALTER TABLE "FinanceDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceDelivery" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceDelivery" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceIssuedInvoice" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"deliveryId" uuid NOT NULL,
"invoiceId" uuid NOT NULL,
"issuerReleaseId" uuid NOT NULL,
"number" text NOT NULL,
"snapshot" jsonb NOT NULL,
"pdf" bytea NOT NULL,
"sha256" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","deliveryId"),
UNIQUE ("projectId","invoiceId"),
UNIQUE ("projectId","number"),
FOREIGN KEY ("projectId","deliveryId") REFERENCES "FinanceDelivery" ("projectId","id"),
FOREIGN KEY ("projectId","invoiceId") REFERENCES "FinanceInvoice" ("projectId","id"),
FOREIGN KEY ("projectId","issuerReleaseId") REFERENCES "FinanceIssuerRelease" ("projectId","id")
);
ALTER TABLE "FinanceIssuedInvoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceIssuedInvoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceIssuedInvoice" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceContract" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"companyId" uuid NOT NULL,
"kind" text NOT NULL,
"title" text NOT NULL,
"readerIds" text[] NOT NULL,
"responsibleId" text NOT NULL,
"version" integer NOT NULL DEFAULT 1,
"activeRevisionId" uuid,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","companyId") REFERENCES "CrmCompany" ("projectId","id")
);
ALTER TABLE "FinanceContract" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceContract" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceContract" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceContractRevision" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"contractId" uuid NOT NULL,
"number" integer NOT NULL,
"documentId" uuid NOT NULL,
"documentNumber" integer NOT NULL,
"wording" text NOT NULL,
"deadlineAt" timestamptz(3) NOT NULL,
"timeZone" text NOT NULL,
"approvedBy" text NOT NULL,
"reminderState" text NOT NULL DEFAULT 'pending',
"remindedAt" timestamptz(3),
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","contractId","number"),
FOREIGN KEY ("projectId","contractId") REFERENCES "FinanceContract" ("projectId","id"),
FOREIGN KEY ("projectId","documentId","documentNumber") REFERENCES "ClientDocumentVersion" ("projectId","documentId","number")
);
ALTER TABLE "FinanceContractRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceContractRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceContractRevision" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceSubscription" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"contractId" uuid NOT NULL,
"revisionId" uuid NOT NULL,
"direction" text NOT NULL,
"product" text NOT NULL,
"currency" text NOT NULL,
"unitNet" text NOT NULL,
"taxBasisPoints" integer NOT NULL,
"categoryId" uuid NOT NULL,
"seatLimit" integer NOT NULL,
"intervalMonths" integer NOT NULL,
"startsOn" date NOT NULL,
"termsHistory" jsonb NOT NULL,
"version" integer NOT NULL DEFAULT 1,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","contractId") REFERENCES "FinanceContract" ("projectId","id"),
FOREIGN KEY ("projectId","revisionId") REFERENCES "FinanceContractRevision" ("projectId","id"),
FOREIGN KEY ("projectId","categoryId") REFERENCES "FinanceCategory" ("projectId","id")
);
ALTER TABLE "FinanceSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSubscription" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceSubscription" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceLicenseSeat" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"subscriptionId" uuid NOT NULL,
"holderId" text NOT NULL,
"returnedAt" timestamptz(3),
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","subscriptionId") REFERENCES "FinanceSubscription" ("projectId","id")
);
ALTER TABLE "FinanceLicenseSeat" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceLicenseSeat" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceLicenseSeat" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "FinanceSubscriptionPeriod" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"subscriptionId" uuid NOT NULL,
"contractId" uuid NOT NULL,
"period" text NOT NULL,
"revisionId" uuid NOT NULL,
"snapshot" jsonb NOT NULL,
"status" text NOT NULL DEFAULT 'draft',
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","contractId","period"),
FOREIGN KEY ("projectId","subscriptionId") REFERENCES "FinanceSubscription" ("projectId","id"),
FOREIGN KEY ("projectId","contractId") REFERENCES "FinanceContract" ("projectId","id"),
FOREIGN KEY ("projectId","revisionId") REFERENCES "FinanceContractRevision" ("projectId","id")
);
ALTER TABLE "FinanceSubscriptionPeriod" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinanceSubscriptionPeriod" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinanceSubscriptionPeriod" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkHrGrant" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"userId" text NOT NULL,
"grantedBy" text NOT NULL,
"active" boolean NOT NULL DEFAULT true,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","userId")
);
ALTER TABLE "WorkHrGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkHrGrant" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkHrGrant" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkEmployee" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"userId" text NOT NULL,
"managerId" text NOT NULL,
"timeZone" text NOT NULL,
"scheduledMinutes" integer NOT NULL,
"personnel" jsonb NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","userId")
);
ALTER TABLE "WorkEmployee" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkEmployee" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkEmployee" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkAttendance" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"employeeId" uuid NOT NULL,
"userId" text NOT NULL,
"managerId" text NOT NULL,
"startsAt" timestamptz(3) NOT NULL,
"endsAt" timestamptz(3) NOT NULL,
"breaks" jsonb NOT NULL,
"minutes" integer NOT NULL,
"scheduledMinutes" integer NOT NULL,
"version" integer NOT NULL DEFAULT 1,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","employeeId") REFERENCES "WorkEmployee" ("projectId","id")
);
ALTER TABLE "WorkAttendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkAttendance" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkAttendance" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkTimeCorrection" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"attendanceId" uuid NOT NULL,
"userId" text NOT NULL,
"managerId" text NOT NULL,
"expectedVersion" integer NOT NULL,
"before" jsonb NOT NULL,
"after" jsonb NOT NULL,
"reason" text NOT NULL,
"state" text NOT NULL DEFAULT 'pending',
"decidedBy" text,
"decidedAt" timestamptz(3),
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","attendanceId") REFERENCES "WorkAttendance" ("projectId","id")
);
ALTER TABLE "WorkTimeCorrection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkTimeCorrection" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkTimeCorrection" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkAbsence" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"employeeId" uuid NOT NULL,
"userId" text NOT NULL,
"managerId" text NOT NULL,
"startsOn" date NOT NULL,
"endsOn" date NOT NULL,
"reason" text NOT NULL,
"state" text NOT NULL DEFAULT 'pending',
"shareAvailability" boolean NOT NULL DEFAULT false,
"decidedBy" text,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","employeeId") REFERENCES "WorkEmployee" ("projectId","id")
);
ALTER TABLE "WorkAbsence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkAbsence" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkAbsence" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkEquipment" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"inventoryNumber" text NOT NULL,
"serialNumber" text NOT NULL,
"assetType" text NOT NULL,
"location" text NOT NULL,
"holderId" text,
"status" text NOT NULL DEFAULT 'available',
"maintenanceAt" timestamptz(3),
"remindedAt" timestamptz(3),
"version" integer NOT NULL DEFAULT 1,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","inventoryNumber")
);
ALTER TABLE "WorkEquipment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkEquipment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkEquipment" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkEquipmentEvent" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"equipmentId" uuid NOT NULL,
"externalKey" text NOT NULL,
"requestHash" text NOT NULL,
"kind" text NOT NULL,
"at" timestamptz(3) NOT NULL,
"holderId" text,
"location" text NOT NULL,
"actorId" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","externalKey"),
FOREIGN KEY ("projectId","equipmentId") REFERENCES "WorkEquipment" ("projectId","id")
);
ALTER TABLE "WorkEquipmentEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkEquipmentEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkEquipmentEvent" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkInstructionRevision" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"instructionKey" text NOT NULL,
"number" integer NOT NULL,
"title" text NOT NULL,
"steps" jsonb NOT NULL,
"validFrom" timestamptz(3) NOT NULL,
"releasedBy" text NOT NULL,
"text" text NOT NULL,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","instructionKey","number")
);
ALTER TABLE "WorkInstructionRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkInstructionRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkInstructionRevision" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkQualityCheck" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"revisionId" uuid NOT NULL,
"inspectorId" text NOT NULL,
"results" jsonb NOT NULL,
"completedAt" timestamptz(3),
"version" integer NOT NULL DEFAULT 1,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
FOREIGN KEY ("projectId","revisionId") REFERENCES "WorkInstructionRevision" ("projectId","id")
);
ALTER TABLE "WorkQualityCheck" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkQualityCheck" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkQualityCheck" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE TABLE "WorkQualityMeasure" (
"id" uuid NOT NULL PRIMARY KEY,
"workspaceId" uuid NOT NULL,
"projectId" uuid NOT NULL,
"createdAt" timestamptz(3) NOT NULL DEFAULT now(),
"checkId" uuid NOT NULL,
"stepKey" text NOT NULL,
"taskId" uuid NOT NULL,
"cause" text NOT NULL,
"completedAt" timestamptz(3),
"completedBy" text,
"effectivenessAt" timestamptz(3),
"effectivenessBy" text,
"effectivenessEvidence" text,
UNIQUE ("projectId",id),
FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
UNIQUE ("projectId","checkId","stepKey"),
FOREIGN KEY ("projectId","checkId") REFERENCES "WorkQualityCheck" ("projectId","id"),
FOREIGN KEY ("projectId","taskId") REFERENCES "WorkTask" ("projectId","id")
);
ALTER TABLE "WorkQualityMeasure" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkQualityMeasure" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "WorkQualityMeasure" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);
CREATE UNIQUE INDEX finance_active_seat ON "FinanceLicenseSeat" ("projectId","subscriptionId","holderId") WHERE "returnedAt" IS NULL;
ALTER TABLE "FinanceStockItem" ADD CHECK ("onHand">=0 AND reserved>=0 AND reserved<="onHand");
ALTER TABLE "FinanceSaleLine" ADD CHECK (quantity>0 AND reserved>=0 AND delivered>=0 AND canceled>=0 AND reserved+delivered+canceled<=quantity);
CREATE POLICY hr_reader ON "WorkEmployee" AS RESTRICTIVE USING ("userId"=nullif(current_setting('hr.user',true),'') OR current_setting('hr.admin',true)='true');
CREATE POLICY hr_reader ON "WorkAttendance" AS RESTRICTIVE USING ("userId"=nullif(current_setting('hr.user',true),'') OR current_setting('hr.admin',true)='true' OR "managerId"=nullif(current_setting('hr.user',true),''));
CREATE POLICY hr_reader ON "WorkTimeCorrection" AS RESTRICTIVE USING ("userId"=nullif(current_setting('hr.user',true),'') OR current_setting('hr.admin',true)='true' OR "managerId"=nullif(current_setting('hr.user',true),''));
CREATE POLICY hr_reader ON "WorkAbsence" AS RESTRICTIVE USING ("userId"=nullif(current_setting('hr.user',true),'') OR current_setting('hr.admin',true)='true' OR "managerId"=nullif(current_setting('hr.user',true),''));

ALTER TABLE "ClientDocument" ADD COLUMN "readerIds" text[] NOT NULL DEFAULT ARRAY[]::text[];

ALTER TABLE "WorkInstructionRevision" ADD COLUMN "documentId" uuid NOT NULL, ADD COLUMN "documentNumber" integer NOT NULL, ADD COLUMN "fileSha256" text NOT NULL, ADD FOREIGN KEY ("projectId","documentId","documentNumber") REFERENCES "ClientDocumentVersion" ("projectId","documentId",number);

CREATE TABLE "FinancePaymentNotice" (
 id uuid PRIMARY KEY, "workspaceId" uuid NOT NULL, "projectId" uuid NOT NULL,
 "subscriptionId" uuid NOT NULL, "sourceKey" text NOT NULL, "requestHash" text NOT NULL,
 "invoiceId" uuid NOT NULL, "paymentId" uuid NOT NULL, "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
 UNIQUE ("projectId",id), UNIQUE ("projectId","sourceKey"),
 FOREIGN KEY ("workspaceId","projectId") REFERENCES "Project" ("workspaceId",id) ON DELETE CASCADE,
 FOREIGN KEY ("projectId","subscriptionId") REFERENCES "FinanceSubscription" ("projectId",id),
 FOREIGN KEY ("projectId","invoiceId") REFERENCES "FinanceInvoice" ("projectId",id),
 FOREIGN KEY ("projectId","paymentId") REFERENCES "FinancePayment" ("projectId",id)
);
ALTER TABLE "FinancePaymentNotice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancePaymentNotice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON "FinancePaymentNotice" USING ("workspaceId"=nullif(current_setting('app.workspace_id',true),'')::uuid AND "projectId"=nullif(current_setting('app.project_id',true),'')::uuid);

ALTER TABLE "FinanceContract" ADD FOREIGN KEY ("projectId","activeRevisionId") REFERENCES "FinanceContractRevision" ("projectId",id);
