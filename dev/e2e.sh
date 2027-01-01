#!/usr/bin/env bash
# Runs the real program against a real OpenTelemetry SDK, pipes and signals.
# Use inside the dev image: bash dev/e2e.sh [path to blood-lens]
set -uo pipefail
cd "$(dirname "$0")/.."
lens=${1:-}; out=$(mktemp -d); export XDG_CACHE_HOME="$out/cache"; failed=0; pid=
trap '[ -n "$pid" ] && kill -9 "$pid" 2>/dev/null; rm -rf "$out"' EXIT
if [ -z "$lens" ]; then lens="$out/blood-lens"; blood build --release lens.cli.main -o "$lens" >"$out/build.log" 2>&1 || { cat "$out/build.log"; exit 1; }; fi
live="$XDG_CACHE_HOME/blood-lens/live-4318.sqlite"
check() { local name=$1; shift; if "$@" >"$out/last" 2>&1; then echo "PASS  $name"; else echo "FAIL  $name"; failed=1; sed 's/^/      /' "$out/last" | tail -20; fi; }
has() { grep -qF -- "$2" "$1" || { echo "missing: $2"; cat "$1"; return 1; }; }
lacks() { if grep -qF -- "$2" "$1"; then echo "unexpected: $2"; cat "$1"; return 1; fi; }
up() { for _ in $(seq 100); do curl -sf http://127.0.0.1:4318/health >/dev/null && return 0; sleep 0.05; done; echo "not listening"; return 1; }
is() { [ "$1" = "$2" ] || { echo "got '$1', expected '$2'"; return 1; }; }

# --- The receiver, with a real SDK ---
"$lens" </dev/null >"$out/serve.out" 2>"$out/serve.err" & pid=$!
check "starts and listens" up
trace=$(python3 -W ignore dev/e2e_send.py http://127.0.0.1:4318 2>"$out/sdk.err")
check "the SDK reports no errors" is "$(cat "$out/sdk.err")" ""
other=$(python3 -W ignore dev/e2e_send.py http://127.0.0.1:4317 grpc 2>"$out/sdk.err")
check "nor over gRPC" is "$(cat "$out/sdk.err")" ""
sleep 0.5
"$lens" trace "$other" >"$out/trace"
check "a trace sent over gRPC shows its spans" has "$out/trace" "charge card"
check "and its logs, without secrets" bash -c "grep -q 'card declined' $out/trace && ! grep -q hunter2 $out/trace"
"$lens" logs >"$out/logs"; "$lens" trace "$trace" >"$out/trace"; "$lens" traces >"$out/traces"; "$lens" services >"$out/services"; "$lens" errors >"$out/errors"
"$lens" logs --json 'level>=error' >"$out/json"
check "logs are found" has "$out/logs" "cart loaded"
check "secrets are hidden in bodies" lacks "$out/logs" hunter2
check "secrets are hidden in attributes" lacks "$out/logs" sk-secret-value
check "a trace shows its spans" has "$out/trace" "charge card"
check "a trace shows its logs" has "$out/trace" "card declined"
check "the trace list names the root span" has "$out/traces" "POST /checkout"
"$lens" metrics >"$out/metrics"
check "metrics from the SDK are listed" bash -c "[ \$(grep -cE 'orders|checkout.duration|cart.size|queue.length' $out/metrics) = 4 ] && grep -qE 'checkout.duration +2[0-9]+\.[0-9]ms' $out/metrics"
curl -s "http://127.0.0.1:4319/api/v1/metric?service=checkout&name=checkout.duration" >"$out/metric"
check "and a measurement leads to its trace" has "$out/metric" "$trace"
check "services are listed" has "$out/services" checkout
check "errors are listed" has "$out/errors" "2×"
check "JSON output is valid and filtered" python3 -c "import json,sys; rows=[json.loads(l) for l in open('$out/json')]; assert [r['trace_id'] for r in rows]==['$trace', '$other'] and rows[0]['attributes']['http.status_code']==402, rows"
check "no secret reaches the disk" bash -c "! grep -aqE 'hunter2|sk-secret-value' $live $live-wal"
check "the directory is private" is "$(stat -c %a "$(dirname "$live")")" 700
"$lens" </dev/null >/dev/null 2>"$out/second"; rc=$?
check "a second run explains the busy port" has "$out/second" "port 4318 is in use"
check "a second run leaves the database alone" test -s "$live"
check "the page is served on the next port" bash -c "curl -sf http://127.0.0.1:4319/ | grep -q assets/app.js"
check "the page answers no other name" is "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' http://127.0.0.1:4319/api/v1/logs)" 403
check "the page is not reachable from other machines" is "$(curl -s -o /dev/null -w '%{http_code}' "http://$(hostname -i | cut -d' ' -f1):4319/")" 000
"$lens" --port 4418 --ui-port 4319 </dev/null >/dev/null 2>"$out/second"
check "a busy port for the page is explained" has "$out/second" "--ui-port"
"$lens" --port 4418 --grpc-port 4317 </dev/null >/dev/null 2>"$out/second"
check "and so is a busy port for gRPC" has "$out/second" "--grpc-port"
check "OTLP/HTTP on the gRPC port is pointed to the right one" bash -c "curl -s -XPOST http://127.0.0.1:4317/v1/logs -d '{}' | grep -q http://127.0.0.1:4318"
check "AI agents get answers over MCP" python3 dev/mcp_check.py "$lens" http://127.0.0.1:4319 4318 "$trace"
blood build --release shop.main -o "$out/shop" >"$out/build.log" 2>&1
check "a Blood program that logs through lens.log runs" "$out/shop" 2000
sleep 0.5; "$lens" logs -n 5000 service=shop >"$out/logs"; "$lens" traces >"$out/traces"
check "and everything it logged arrives, without secrets" bash -c "[ \$(wc -l <$out/logs) = 2001 ] && ! grep -q hunter2 $out/logs"
check "with a span started in another task under its parent" bash -c "\"$lens\" trace \$(grep shop $out/traces | head -1 | cut -d' ' -f1) | grep -q 'charge card'"
"$out/shop" 200000 2>/dev/null & flood=$!
"$lens" save "$out/saved.sqlite" 2>"$out/save.err"
check "a session is saved while logs pour in" has "$out/save.err" "blood-lens open $out/saved.sqlite"
wait $flood
check "to a file that is whole and private" is "$(stat -c %a "$out/saved.sqlite") $(sqlite3 "$out/saved.sqlite" 'PRAGMA integrity_check')" "600 ok"
"$lens" trace "$trace" --db "$out/saved.sqlite" >"$out/trace"
check "and has everything up to then" has "$out/trace" "charge card"
for _ in 1 2 3; do "$out/shop" 60000 2>/dev/null; done; sleep 1
check "the page can save a large session too" bash -c "curl -sf http://127.0.0.1:4319/api/v1/snapshot -o $out/large.sqlite && [ \$(stat -c %s $out/large.sqlite) -gt 17000000 ] && sqlite3 $out/large.sqlite 'PRAGMA integrity_check' | grep -qx ok"
"$lens" save "$out/saved.sqlite" 2>"$out/save.err"
check "a file that exists is not overwritten" has "$out/save.err" "exists already"
"$lens" export "$trace" >"$out/bundle"
check "a trace can be exported as OTLP/JSON, without secrets" bash -c "[ \$(wc -l <$out/bundle) = 2 ] && grep -q 'charge card' $out/bundle && ! grep -qE 'hunter2|sk-secret-value' $out/bundle"
kill -INT $pid; wait $pid; rc=$?; pid=
check "Ctrl-C ends it with code 0" is $rc 0
check "the temporary database is gone" is "$(ls "$(dirname "$live")")" ""
"$lens" logs >"$out/last" 2>"$out/none"; check "searching without a server says so" has "$out/none" "not running on port 4318"

began=$(date +%s%N); "$out/shop" 2000 2>/dev/null; took=$(( ($(date +%s%N) - began) / 1000000 ))
# It retries after short random pauses, which take longer on a Mac. lens.log stops after a second.
most=600; [ "$(uname)" = Darwin ] && most=1200
check "a Blood program hardly waits when nothing listens ($took ms)" test "$took" -lt $most

before=$(sha256sum "$out/saved.sqlite")
"$lens" open "$out/saved.sqlite" 2>"$out/open.err" & pid=$!
for _ in $(seq 100); do curl -sf http://127.0.0.1:4319/ >/dev/null && break; sleep 0.05; done
check "a saved session opens in the browser again" bash -c "curl -s 'http://127.0.0.1:4319/api/v1/traces/$trace' | grep -q 'charge card' && curl -s http://127.0.0.1:4319/api/v1/info | grep -q saved.sqlite"
check "without receiving anything" is "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4318/health)" 000
kill -INT $pid; wait $pid; rc=$?; pid=
check "until Ctrl-C, and stays as it was" is "$rc $(sha256sum "$out/saved.sqlite") $(ls "$out" | grep -c saved.sqlite)" "0 $before 1"

# --- A pipe ---
( for i in $(seq 1 2000); do echo "{\"level\":\"info\",\"msg\":\"line $i\",\"n\":$i}"; done; echo "plain ERROR token=abc123secret"; printf '\033]0;evil\007done'; sleep 1.5 ) | "$lens" --service piped --db "$out/keep.sqlite" >"$out/echo" 2>"$out/pipe.err" & pid=$!
check "a pipe starts it too" up
sleep 0.7
check "lines pass through unchanged" is "$(sed -n 2000p "$out/echo")" '{"level":"info","msg":"line 2000","n":2000}'
"$lens" logs --db "$out/keep.sqlite" '@n>=1999' >"$out/last2"
check "attributes are searchable" is "$(wc -l <"$out/last2")" 2
sleep 1.5; kill -INT "$(pgrep -f 'service piped')"; wait $pid; pid=
"$lens" services --db "$out/keep.sqlite" >"$out/services"
check "every line was stored and the file is kept" has "$out/services" "2002"
"$lens" logs --db "$out/keep.sqlite" -n 3 >"$out/tail"
check "escape sequences do not reach the terminal" bash -c "! grep -q $'\\033' $out/tail"
check "stock SQLite can read the file" is "$(sqlite3 "$out/keep.sqlite" 'PRAGMA integrity_check; SELECT count(*) FROM logs;' | tr '\n' ' ')" "ok 2002 "

# --- A wrapped command ---
"$lens" --wrap job --db "$out/wrap.sqlite" -- sh -c 'echo out; echo err >&2; exit 7' </dev/null >"$out/echo" 2>"$out/wrap.err"; rc=$?
check "the exit code of the command is kept" is $rc 7
check "its output passes through in order" is "$(tr '\n' ' ' <"$out/echo")" "out err "
"$lens" logs --db "$out/wrap.sqlite" service=job >"$out/last2"
check "its output is stored" is "$(wc -l <"$out/last2")" 2
"$lens" --wrap job -- no-such-command </dev/null >/dev/null 2>"$out/wrap.err"; rc=$?
check "a missing command gives 127" is $rc 127
"$lens" --wrap job --db "$out/term.sqlite" -- sh -c 'trap "echo bye; exit 3" TERM INT; echo ready; while :; do sleep 0.1; done' </dev/null >"$out/echo" 2>/dev/null & pid=$!
up; sleep 0.3; kill -TERM $pid; wait $pid; rc=$?; pid=
check "a stop request reaches the command, and its last words are kept" is "$rc $(tr '\n' ' ' <"$out/echo")" "3 ready bye "
"$lens" --wrap job --db "$out/int.sqlite" -- python3 -c '
import signal, sys, time
def bye(*_): print("caught", flush=True); sys.exit(4)
signal.signal(signal.SIGINT, bye); print("ready", flush=True)
while True: time.sleep(0.1)' </dev/null >"$out/echo" 2>/dev/null & pid=$!
up; sleep 0.5; kill -INT "$(pgrep -P $pid)" $pid; wait $pid; rc=$?; pid=
check "Ctrl-C reaches both, and the command decides the exit code" is "$rc $(tr '\n' ' ' <"$out/echo")" "4 ready caught "

# --- The page ---
check "the page in web/assets.blood is the one in web/page" bash dev/embed.sh --check
"$lens" --no-ui --no-grpc </dev/null >/dev/null 2>"$out/serve.err" & pid=$!
up; check "--no-ui and --no-grpc open no further port" is "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4319/; curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4317/)" 000000
kill -INT $pid; wait $pid; pid=
check "the page works in a browser" python3 dev/page_check.py "$lens"
exit $failed
