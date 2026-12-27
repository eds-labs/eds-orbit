#!/usr/bin/env bash
# A disposable fixture with no published port tests the full historical migration chain.
set -euo pipefail

cd "$(dirname "$0")/.."
migration=packages/db/prisma/migrations/202612200003_inventory_warehouse_structure/migration.sql
fixture=scripts/fixtures/ap04-warehouse-upgrade.sql
case "${1:-ap04.01}" in
  ap04.01) ;;
  ap04.02) migration=packages/db/prisma/migrations/202612200004_inventory_stock_holds/migration.sql ;;
  ap04.06) migration=packages/db/prisma/migrations/202612200005_inventory_stock_trace/migration.sql ;;
  ap04.03) migration=packages/db/prisma/migrations/202612200009_inventory_stock_planning/migration.sql ;;
  ap04.04) migration=packages/db/prisma/migrations/202612200007_sales_pick_confirmation/migration.sql ;;
  ap04.05) migration=packages/db/prisma/migrations/202612200008_inventory_stock_transfers/migration.sql ;;
  ap04.07) migration=packages/db/prisma/migrations/202612200010_inventory_stock_counts/migration.sql ;;
  ap04.08a) migration=packages/db/prisma/migrations/202612200011_article_logistics_shipping_classes/migration.sql ;;
  ap04.08b) migration=packages/db/prisma/migrations/202612200012_packaging_material/migration.sql ;;
  ap04.08c) migration=packages/db/prisma/migrations/202612200013_shipping_master/migration.sql ;;
  ap04.09) migration=packages/db/prisma/migrations/202612200014_shipping_tariffs/migration.sql ;;
  ap04.10) migration=packages/db/prisma/migrations/202612200015_shipping_operations/migration.sql ;;
  ap08-wf04) migration=packages/db/prisma/migrations/202612260001_logistics_shipment_workflow/migration.sql ;;
  ap08-wf05) migration=packages/db/prisma/migrations/202612260002_sales_order_review/migration.sql ;;
  ap08-wf06) migration=packages/db/prisma/migrations/202612260003_erp_workflow/migration.sql ;;
  *) printf 'Expected ap04.01, ap04.02, ap04.03, ap04.04, ap04.05, ap04.06, ap04.07, ap04.08a, ap04.08b, ap04.08c, ap04.09, ap04.10, ap08-wf04, ap08-wf05 or ap08-wf06\n' >&2; exit 2 ;;
esac
test "$#" -le 1
image=pgvector/pgvector:0.8.6-pg17@sha256:cf134a767f474095eeba57e0117be8e568e011a63f33fbf252f14c9b760f8e6f
container=$(docker run --rm --detach --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$image")
trap 'docker stop "$container" >/dev/null' EXIT

for ((tries = 0; tries < 40; tries++)); do
  # The entrypoint's temporary setup server uses sockets only. Wait for the final server.
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

docker exec -i "$container" psql -X -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE orbit_app NOBYPASSRLS;
CREATE ROLE orbit_auth NOBYPASSRLS;
CREATE ROLE orbit_migrator BYPASSRLS;
CREATE DATABASE orbit_ap04_fixture OWNER orbit_migrator;
\connect orbit_ap04_fixture
CREATE EXTENSION vector;
SQL

{
  printf '%s\n' 'SET ROLE orbit_migrator;'
  for historical in packages/db/prisma/migrations/*/migration.sql; do
    [[ "$historical" == "$migration" ]] && break
    cat "$historical"
  done
  printf '%s\n' '\set seed true'
  cat "$fixture"
  if [[ "${1:-}" == "ap04.02" ]]; then
    fixture=scripts/fixtures/ap04-stock-holds-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.03" ]]; then
    fixture=scripts/fixtures/ap04-stock-planning-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.04" ]]; then
    fixture=scripts/fixtures/ap04-pick-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.05" ]]; then
    fixture=scripts/fixtures/ap04-stock-transfers-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.10" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap04-shipping-operations-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap08-wf04" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap08-wf04-shipment-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap08-wf05" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap08-wf05-order-review-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap08-wf06" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap08-wf06-erp-workflow-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.09" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap04-shipping-tariffs-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.08c" ]]; then
    cat scripts/fixtures/ap04-packaging-material-upgrade.sql
    fixture=scripts/fixtures/ap04-shipping-master-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.08b" ]]; then
    fixture=scripts/fixtures/ap04-packaging-material-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.08a" ]]; then
    fixture=scripts/fixtures/ap04-article-logistics-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.07" ]]; then
    fixture=scripts/fixtures/ap04-stock-counts-upgrade.sql
    cat "$fixture"
  elif [[ "${1:-}" == "ap04.06" ]]; then
    fixture=scripts/fixtures/ap04-stock-trace-upgrade.sql
  fi
  printf '%s\n' 'RESET ROLE; ALTER ROLE orbit_migrator NOBYPASSRLS; SET ROLE orbit_migrator;'
  cat "$migration"
  if [[ "${1:-}" == "ap04.06" ]]; then
    cat packages/db/prisma/migrations/202612200006_inventory_trace_project_cascade/migration.sql
  fi
  printf '%s\n' '\set seed false'
  cat "$fixture"
} | docker exec -i "$container" psql -q -X -U postgres -d orbit_ap04_fixture -v ON_ERROR_STOP=1
