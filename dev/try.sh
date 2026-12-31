#!/usr/bin/env bash
# Runs blood-lens in Docker with sample logs, traces and metrics, for machines that Blood does not build on.
# The page is then at http://127.0.0.1:4319, and programs on this machine can send OpenTelemetry to
# ports 4317 (gRPC) and 4318 (HTTP). Only this machine can reach them. Ctrl-C ends it.
#
#   docker build -t blood-lens-dev:0.0.28 dev     (once)
#   bash dev/try.sh
set -eu
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 # keeps Git Bash on Windows from changing the paths below
here=$(pwd -W 2>/dev/null || pwd)

terminal=; [ -t 0 ] && [ -t 1 ] && terminal=-t
exec docker run --rm -i $terminal --init --name blood-lens-try \
  -p 127.0.0.1:4317:14317 -p 127.0.0.1:4318:14318 -p 127.0.0.1:4319:14319 \
  -v "$here:/work:ro" -v blood-lens-cache:/root/.cache/blood -w /work \
  "${BLOOD_LENS_IMAGE:-blood-lens-dev:0.0.28}" bash -c '
    echo "Building. The first time takes a few minutes."
    blood build --release lens.cli.main -o /tmp/blood-lens
    python3 dev/demo.py &
    exec /tmp/blood-lens'
