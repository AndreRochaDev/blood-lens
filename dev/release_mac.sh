#!/usr/bin/env bash
# Builds the download for Macs with Apple Silicon from the last commit into out/release-mac, and
# tries it. Runs on such a Mac, with the Blood version from workspace.blood. It publishes nothing.
#
#   bash dev/release_mac.sh              build and try
#   bash dev/release_mac.sh FILE.tar.gz  only try a download
#
# GitHub runs this for every push to main and keeps the result as the artifact `mac-download`.
# The linker signs the program so that it can run, but it has no certificate from Apple.
set -euo pipefail
download=${1:-}
[ -z "$download" ] || download=$(cd "$(dirname "$download")" && pwd)/$(basename "$download")
cd "$(dirname "$0")/.."
work=$(mktemp -d); pid=
trap '[ -z "$pid" ] || kill "$pid" 2>/dev/null; rm -rf "$work"' EXIT

if [ -z "$download" ]; then
  version=$(sed -n 's/^ *version: "\(.*\)"$/\1/p' cli/package.blood)
  name=blood-lens-$version-macos-arm64
  git clone -q . "$work/source"
  mkdir "$work/$name"
  (cd "$work/source" && blood build --release lens.cli.main -o "$work/$name/blood-lens")
  cp "$work/source/README.md" "$work/source/LICENSE" "$work/$name"
  blood_home=$(dirname "$(command -v blood)")
  { echo "blood-lens contains parts of Blood and its libraries, under these licenses."; for f in LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt; do printf '\n\n==== Blood: %s ====\n\n' "$f"; cat "$blood_home/$f"; done; } >"$work/$name/THIRD-PARTY-NOTICES.txt"
  rm -rf out/release-mac; mkdir -p out/release-mac
  download=$PWD/out/release-mac/$name.tar.gz
  COPYFILE_DISABLE=1 tar --uid 0 --gid 0 --uname '' --gname '' -czf "$download" -C "$work" "$name"
  echo "built from $(git log -1 --format='%h %s')"
  rm -rf "${work:?}/$name"
fi

shasum -a 256 "$download"
tar -xzf "$download" -C "$work"
lens=$(echo "$work"/blood-lens-*/blood-lens)
file "$lens"; otool -L "$lens" | tail -n +2; otool -l "$lens" | grep -A3 LC_BUILD_VERSION | grep minos
codesign --verify "$lens"
"$lens" --version
export XDG_CACHE_HOME="$work/cache"
(printf '{"level":"error","msg":"boom","token":"abc"}\nplain line\n'; sleep 15) | "$lens" --service try >/dev/null 2>"$work/said" & pid=$!
result=FAIL
for _ in $(seq 50); do
  if "$lens" services 2>/dev/null | grep -q 'try  *2  *1' && "$lens" logs 'level>=error' | grep -q REDACTED && curl -sf http://127.0.0.1:4319/ | grep -q assets/app.js; then result=ok; break; fi
  sleep 0.2
done
echo "$result  macOS $(sw_vers -productVersion)"
[ $result = ok ] || { cat "$work/said"; exit 1; }
