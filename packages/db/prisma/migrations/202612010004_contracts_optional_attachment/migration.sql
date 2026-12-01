-- Contracts can approve their own terms without purchasing CRM. If a released CRM
-- attachment is supplied, the original composite FK and service release checks remain.
ALTER TABLE "FinanceContractRevision" ALTER COLUMN "documentId" DROP NOT NULL;
ALTER TABLE "FinanceContractRevision" ALTER COLUMN "documentNumber" DROP NOT NULL;
ALTER TABLE "FinanceContractRevision" ADD CONSTRAINT "contract_revision_attachment_pair"
  CHECK (("documentId" IS NULL) = ("documentNumber" IS NULL));
