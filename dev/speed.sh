#!/usr/bin/env bash
# How fast blood-lens stores and searches one million piped lines.
#
# Usage, inside the dev container: bash dev/speed.sh /path/to/blood-lens
# The database goes to /tmp, which must be a real disk of the container: a mounted Windows folder
# is many times slower.
set -euo pipefail
bin=$1
dir=$(mktemp -d /tmp/blood-lens-speed.XXXXXX)
trap 'rm -rf "$dir"' EXIT
db=$dir/logs.sqlite

ms() { echo $(($(date +%s%N) / 1000000)); }

python3 - "$dir/lines" <<'PY'
import json, sys
with open(sys.argv[1], "w") as out:
    for i in range(1_000_000):
        if i % 2:
            out.write(json.dumps({"ts": "2026-12-30T18:00:00.123Z", "level": "info", "msg": f"request {i} finished", "status": 200, "route": "/api/users/:id", "user_id": f"u-{i}"}) + "\n")
        else:
            out.write(f"2026-12-30 18:00:00 INFO worker-{i} finished job in {i % 900}ms queue=default\n")
PY

mkfifo "$dir/pipe"
"$bin" --service load -q --port 4390 --db "$db" <"$dir/pipe" 2>"$dir/err" &
pid=$!
exec 3>"$dir/pipe"
until [ -s "$db" ]; do sleep 0.02; done
start=$(ms)
cat "$dir/lines" >&3
until [ "$(sqlite3 "$db" 'select max(id) from logs' 2>/dev/null)" = 1000000 ]; do sleep 0.05; done
took=$(($(ms) - start))
echo "stored 1,000,000 lines ($(du -m "$dir/lines" | cut -f1) MB) in $took ms: $((1000000000 / took)) lines/s"
until [ "$(sqlite3 "$db" 'select indexed_to from search_index' 2>/dev/null)" = 1000000 ]; do sleep 0.1; done
echo "indexed after $(($(ms) - start)) ms"
echo "peak memory: $(($(awk '/VmHWM/ {print $2}' "/proc/$pid/status") / 1024)) MB"
for search in "" "worker-123456" "level>=warn" "/9{4}8/"; do
    start=$(ms)
    "$bin" logs --db "$db" "$search" >/dev/null
    echo "search [$search]: $(($(ms) - start)) ms"
done
exec 3>&-
kill -INT $pid
wait $pid || true
