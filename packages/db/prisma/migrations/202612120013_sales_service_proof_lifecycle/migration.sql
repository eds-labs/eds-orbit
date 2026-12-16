BEGIN;
SET LOCAL lock_timeout = '10s';

ALTER TABLE "SalesServiceProof"
  DROP CONSTRAINT sales_service_proof_line_fk,
  ADD CONSTRAINT sales_service_proof_line_fk
    FOREIGN KEY ("workspaceId", "projectId", "orderId", "orderLineId")
    REFERENCES "FinanceSaleLine" ("workspaceId", "projectId", "orderId", id)
    ON DELETE CASCADE;

COMMIT;
