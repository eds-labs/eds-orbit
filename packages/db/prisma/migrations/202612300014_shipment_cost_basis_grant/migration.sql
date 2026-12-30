GRANT UPDATE ("costBasis") ON "FinanceShipment" TO orbit_app;

CREATE FUNCTION logistics_preserve_actual_cost_basis() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."costMinor" IS NOT NULL AND NEW."costBasis" IS DISTINCT FROM OLD."costBasis" THEN
    RAISE EXCEPTION 'SHIPPING_ACTUAL_COST_ALREADY_RECORDED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER logistics_preserve_actual_cost_basis
BEFORE UPDATE OF "costBasis" ON "FinanceShipment"
FOR EACH ROW EXECUTE FUNCTION logistics_preserve_actual_cost_basis();
