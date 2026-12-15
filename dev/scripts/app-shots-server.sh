#!/usr/bin/env bash
# Starts the dev mock and a Tidepool server for app screenshots, and prints a bearer token for "sarah".
# Used by .github/workflows/screens.yml. Run from the repo root after `npm ci && npm run build`.
set -euo pipefail
node dev/mock/server.mjs > mock.log 2>&1 &
sleep 2
(set -a; . dev/mock.env; set +a; HOST=0.0.0.0 node server/dist/index.js > server.log 2>&1 &)
for _ in $(seq 1 30); do curl -sf localhost:8433/healthz > /dev/null && break; sleep 1; done
curl -sf -H 'X-Tidepool-Client: native' -H 'content-type: application/json' \
  -d '{"username":"sarah","password":"tidepool"}' localhost:8433/api/auth/login | jq -r .token
