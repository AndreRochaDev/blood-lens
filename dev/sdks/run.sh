#!/usr/bin/env bash
# Sends spans and logs from Node.js, Go and Blood, with their OpenTelemetry SDKs, to blood-lens over
# gRPC and HTTP. Nothing may be lost. Needs Docker and downloads the SDKs. dev/e2e.sh covers Python.
#
# Usage, outside the dev container: bash dev/sdks/run.sh CONTAINER /path/to/blood-lens
# CONTAINER is a running dev container; the path is one inside it.
set -euo pipefail
export MSYS_NO_PATHCONV=1
box=$1; lens=$2; count=10000
here=$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; })
docker exec -d "$box" sh -c "XDG_CACHE_HOME=/tmp/sdks exec $lens </dev/null >/dev/null 2>/tmp/sdks.err"
trap 'docker exec "$box" sh -c "pkill -INT -f \"^$lens\$\"" || true' EXIT
sleep 1
send() { docker run --rm --network "container:$box" -v "$here/$1:/src:ro" -v "blood-lens-sdk-$1:/cache" "$2" sh -c "$3"; }
send node node:22-slim "mkdir -p /cache/app && cp /src/* /cache/app && cd /cache/app && npm install --silent --no-audit --no-fund >&2 && node send.mjs grpc $count && node send.mjs http $count"
send go golang:1 "export GOCACHE=/cache/build GOMODCACHE=/cache/mod && mkdir -p /cache/app && cp /src/* /cache/app && cd /cache/app && { [ -f go.sum ] || go mod tidy; } && go build -o /tmp/send . && /tmp/send grpc $count && /tmp/send http $count"
docker exec -w /work/dev/sdks/blood "$box" sh -c "blood build --release sdks.main -o /tmp/send >&2 && /tmp/send $count"
sleep 1
docker exec -e XDG_CACHE_HOME=/tmp/sdks "$box" "$lens" services | tee /dev/stderr | awk -v n="$count" '
  $1 ~ /^(blood|go|node)-(grpc|http)$/ { seen++; if ($2 != n || $3 != n / 100 || $4 != n || $5 != n / 100) bad = 1 }
  END { if (seen != 6 || bad) { print "FAIL  something was lost"; exit 1 } print "PASS  nothing was lost" }'
