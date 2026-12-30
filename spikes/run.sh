#!/usr/bin/env bash
# Runs every Phase 0 spike against real clients. Use inside the dev image: bash spikes/run.sh
set -uo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d); pid=; failed=0
trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; rm -rf "$out"' EXIT
verdict() { if [ "$2" = 0 ]; then echo "PASS  $1"; else echo "FAIL  $1"; failed=1; sed 's/^/      /' "$out/$1.log" | tail -40; fi; }
start() { "$@" 2>"$out/server.log" & pid=$!; sleep 0.5; }
stop() { kill -INT "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; pid=; }

blood --version
blood pkg fetch --frozen >"$out/check.log" 2>&1 && blood check spikes >>"$out/check.log" 2>&1; verdict check $?
for s in sse grpc store mcp; do
    blood build --release "spikes.$s.main" -o "$out/$s" >"$out/build-$s.log" 2>&1 || verdict "build-$s" 1
done

start "$out/sse"; python3 spikes/sse_check.py 8 >"$out/sse.log" 2>&1; rc=$?; stop
# The client that never reads must be disconnected, not slow the others down.
grep -q "reason=StreamCloseReason.Overflow" "$out/server.log" || { rc=1; echo "stalled client was not disconnected" >>"$out/sse.log"; }
verdict sse $rc

start "$out/grpc"; timeout 90 python3 -W ignore spikes/grpc_check.py >"$out/grpc.log" 2>&1; rc=$?; kill "$pid"; wait "$pid" 2>/dev/null; pid=
verdict grpc $rc

rm -f /tmp/spike.db*; "$out/store" >"$out/store.log" 2>&1; rc=$?
# Stock SQLite must be able to read the file and agree that the full-text index is sound.
sqlite3 /tmp/spike.db "PRAGMA integrity_check; SELECT count(*) FROM logs; INSERT INTO logs_fts(logs_fts) VALUES('integrity-check');" >"$out/sqlite.txt" 2>&1 || rc=1
[ "$(tr '\n' ' ' <"$out/sqlite.txt")" = "ok 100000 " ] || rc=1
cat "$out/sqlite.txt" >>"$out/store.log"; rm -f /tmp/spike.db*; verdict store $rc

timeout 90 python3 -W ignore spikes/mcp_check.py "$out/mcp" >"$out/mcp.log" 2>&1; verdict mcp $?

echo; grep -hE "^client|rows_per_s|^match|newest page" "$out/sse.log" "$out/store.log"
exit $failed
