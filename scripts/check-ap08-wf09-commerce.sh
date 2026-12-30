#!/usr/bin/env bash
# Use a prepared worktree database, isolated Redis and the local production Web build.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
umask 077
export E2E_AP08_WF09_1=1 E2E_AP08_WF05=1 E2E_AP08_WF06=1 E2E_AP08_WF04=1 E2E_AP08_INVOICE_ISSUANCE=1 E2E_AP08_RETURNS=1
export E2E_SEED=.runtime/ap08/browser-commerce-user.json
export PLAYWRIGHT_BASE_URL=http://localhost:4336 ORBIT_API_ORIGIN=http://127.0.0.1:4337
mkdir -p .runtime

# Each journey gets a fresh workspace and API rate window.
if [[ $# -eq 0 ]]; then
  status=0
  WF091_GROUP=chain bash "$0" --grep 'follows a simulator' || status=1
  WF091_GROUP=partial bash "$0" --grep 'observe the partial shipment' || status=1
  WF091_GROUP=layout bash "$0" --grep 'retain the real import under Studio changes' || status=1
  exit "$status"
fi

for url in "$PLAYWRIGHT_BASE_URL" "$ORBIT_API_ORIGIN"; do
  if curl --silent --max-time 1 --output /dev/null "$url"; then
    echo "WF.09.1 fixture port is already in use at $url" >&2
    exit 1
  fi
done

pids=()
cleanup() {
  local pid
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
prefix=".runtime/wf091-${PLAYWRIGHT_BROWSER:-chromium}-${E2E_AP08_MODE:-studio}-${WF091_GROUP:-selection}"
node --import tsx scripts/ap08-order-list-fixture.ts seed >"$prefix-seed.log" 2>&1
node --import tsx scripts/ap08-order-list-fixture.ts serve >"$prefix-api.log" 2>&1 &
pids+=("$!")
node --import tsx scripts/ap08-order-list-fixture.ts worker >"$prefix-worker.log" 2>&1 &
pids+=("$!")
node apps/web/node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 4336 >"$prefix-web.log" 2>&1 &
pids+=("$!")
for ((attempt=0; attempt<60; attempt++)); do
  for pid in "${pids[@]}"; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "WF.09.1 fixture exited; see $prefix-*.log" >&2
      exit 1
    fi
  done
  if curl --silent --fail --max-time 3 "$PLAYWRIGHT_BASE_URL/api/health/ready" > /dev/null; then
    PLAYWRIGHT_JSON_OUTPUT_FILE="$prefix-results.json" pnpm exec playwright test --reporter=list,json \
      --output "$prefix-playwright" \
      apps/web/tests/ap08-wf09-commerce.spec.ts "$@"
    exit 0
  fi
  sleep 1
done
echo "WF.09.1 fixture failed to become ready" >&2
exit 1
