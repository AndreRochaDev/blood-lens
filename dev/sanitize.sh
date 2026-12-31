#!/usr/bin/env bash
# Runs the tests and the whole program with the address and thread sanitizers.
# Start the container with `--security-opt seccomp=unconfined`: the thread sanitizer must turn off
# address randomization, which Docker's default filter forbids.
#
#   bash dev/sanitize.sh
set -u
cd "$(dirname "$0")/.."

failed=0
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

check() { # NAME COMMAND...
  local name=$1; shift
  if "$@" > "$out/log" 2>&1; then
    echo "PASS $name"
  else
    echo "FAIL $name"
    tail -n 25 "$out/log" | cut -c1-400
    failed=1
  fi
}

for sanitizer in asan tsan; do
  for package in core store ingest web tui cli; do
    # The power-cut tests repeat a run for every write, which takes minutes here.
    check "$sanitizer tests of $package" blood test "--$sanitizer" "$package" --timeout 900
  done

  check "$sanitizer build" blood build "--$sanitizer" lens.cli.main -o "$out/blood-lens"
  export ASAN_OPTIONS="log_path=$out/report" TSAN_OPTIONS="log_path=$out/report"
  check "$sanitizer page" python3 dev/page_check.py "$out/blood-lens"
  unset ASAN_OPTIONS TSAN_OPTIONS

  for report in "$out"/report*; do
    [ -e "$report" ] || continue
    echo "FAIL $sanitizer report"
    head -n 60 "$report"
    failed=1
    rm "$report"
  done
done

exit $failed
