# Weekly compiler upgrade

Blood is pre-alpha and makes no compatibility promise before 1.0, so upgrade on purpose, once a week, one release at a time. Budget 15–20% of the week's time. If it isn't finished in that budget, stay on the current pin and try again next week.

Replace `X.Y.Z` with the new version throughout.

1. **Start clean.** Commit all work. `blood rewrite --apply` refuses a dirty Git tree.
2. **Build the new image** next to the old one, so the old one still works:
   `docker build --build-arg BLOOD_VERSION=X.Y.Z -t blood-lens-dev:X.Y.Z dev`
3. **Read the notes** in `share/migrations/` inside the new toolchain: `UPGRADE.md` first, then `api-diff.txt` for the packages we use (`http`, `grpc`, `proto`, `bsqlite`, `mcp`, `otel`, `otel.http`, `tls`, `tui`, `terminal`).
4. **Update the lock file**, using the new compiler on the old pin:
   `BLOOD_TOOLCHAIN=local blood pkg update`, then commit `package.lock`.
5. **Preview the rewrite, then apply it.** This also moves the `toolchain:` pin in `workspace.blood`:
   `BLOOD_TOOLCHAIN=local blood rewrite --to X.Y.Z`, then again with `--apply`.
6. **Check** in the new image:
   - `bash spikes/run.sh`: every line must say `PASS`. Compare the latency and rows-per-second lines with last week's.
   - `blood test PACKAGE --seeds 0:500` for `core`, `store`, `ingest`, `agent`, `web`, `tui`, `cli` and `log`.
   - `blood build --release lens.cli.main -o /tmp/blood-lens`, then `bash dev/e2e.sh /tmp/blood-lens` (this includes the page, in Chromium) and `python3 dev/tui_check.py /tmp/blood-lens`.
   - `bash dev/speed.sh /tmp/blood-lens`: compare with last week's.
   - `bash dev/sanitize.sh`, in a container started with `--security-opt seccomp=unconfined`: the tests and the page with the address and thread sanitizers.
   - `bash dev/sdks/run.sh CONTAINER /tmp/blood-lens`, on the machine that runs Docker: the Node.js, Go and Blood SDKs send 10,000 spans and logs each, and none may be missing.
7. **Update** the default `BLOOD_VERSION` in `dev/Dockerfile` and commit everything together.

If a step fails, go back to the last commit and keep using the old image. Report upstream defects with the smallest spike that shows them.
