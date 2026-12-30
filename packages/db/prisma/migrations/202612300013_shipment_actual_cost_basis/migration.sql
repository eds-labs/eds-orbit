ALTER TABLE "FinanceShipment" ADD COLUMN "costBasis" TEXT;
ALTER TABLE "FinanceShipment" ADD CONSTRAINT "finance_shipment_cost_basis_ck"
  CHECK ("costBasis" IS NULL OR ("costBasis" IN ('net', 'gross') AND "costMinor" IS NOT NULL AND "currency" IS NOT NULL));
