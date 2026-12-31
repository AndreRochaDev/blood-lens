#!/usr/bin/env bash
# Builds the Linux x86-64 download from the last commit into out/release, and tries it on several
# Linux systems. Needs Docker and the image from dev/Dockerfile. It publishes nothing.
#
#   bash dev/release.sh
#
# The program must also run on systems older than the one it is built on. So it is linked against
# the libraries of Ubuntu 18.04 (glibc 2.27), for any x86-64 processor, and with
# BLOOD_NO_RELR=1, because only glibc 2.36 and newer can read packed relocations.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 # keeps Git Bash on Windows from changing the paths below
here=$(pwd -W 2>/dev/null || pwd)
image=${BLOOD_LENS_IMAGE:-blood-lens-dev:0.0.28}
version=$(sed -n 's/^ *version: "\(.*\)"$/\1/p' cli/package.blood)
name=blood-lens-$version-linux-x86_64
rm -rf out/release; mkdir -p out/release
trap 'rm -rf out/release/sysroot.tgz out/release/try.sh out/release/unpacked' EXIT

docker run --rm -v "$here/out/release:/out" ubuntu:18.04 bash -c '
  apt-get update -qq && apt-get install -y -qq --no-install-recommends libc6-dev libgcc-7-dev
  tar -czhf /out/sysroot.tgz -C / lib/x86_64-linux-gnu lib64 usr/lib/x86_64-linux-gnu usr/lib/gcc usr/include' >/dev/null 2>&1

docker run --rm --init -v "$here:/src:ro" -v "$here/out/release:/out" -v blood-lens-cache:/root/.cache/blood -e name="$name" "$image" bash -euc '
  mkdir /sysroot /tools; tar -xzf /out/sysroot.tgz -C /sysroot; rm /out/sysroot.tgz
  printf "#!/bin/sh\nexec /usr/bin/clang --sysroot=/sysroot \"\$@\"\n" >/tools/clang
  chmod +x /tools/clang
  git config --global --add safe.directory "*"
  git clone -q file:///src /tmp/source; cd /tmp/source
  mkdir "/tmp/$name"
  BLOOD_CC=/tools/clang BLOOD_CPU=generic BLOOD_NO_RELR=1 blood build --release lens.cli.main -o "/tmp/$name/blood-lens"
  cp README.md LICENSE "/tmp/$name"
  { echo "blood-lens contains parts of Blood and its libraries, under these licenses."; for f in LICENSE THIRD-PARTY-NOTICES.md UNICODE-LICENSE.txt; do printf "\n\n==== Blood: %s ====\n\n" "$f"; cat "/opt/blood/$f"; done; } >"/tmp/$name/THIRD-PARTY-NOTICES.txt"
  commit_time=$(git log -1 --format=%ct)
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$commit_time" -C /tmp -c "$name" | gzip -9n >"/out/$name.tar.gz"
  cd /out && sha256sum "$name.tar.gz" >SHA256SUMS.txt
  echo "built from $(git -C /tmp/source log -1 --format="%h %s")"; cat SHA256SUMS.txt'

cat >out/release/try.sh <<'E2'
cd /tmp; tar -xzf /out/$1.tar.gz 2>/dev/null || { cp -r /out/unpacked/$1 /tmp/; }
lens=/tmp/$1/blood-lens
(printf '{"level":"error","msg":"boom","token":"abc"}\nplain line\n' | $lens --service try >/dev/null 2>/tmp/said &)
result=FAIL
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if $lens services 2>/dev/null | grep -q 'try  *2  *1' && $lens logs 'level>=error' | grep -q REDACTED; then result=ok; break; fi
  sleep 0.2
done
. /etc/os-release; echo "$result  $PRETTY_NAME"
[ $result = ok ] || { cat /tmp/said; exit 1; }
E2
mkdir out/release/unpacked && tar -xzf "out/release/$name.tar.gz" -C out/release/unpacked
failed=0
for system in ubuntu:18.04 ubuntu:22.04 ubuntu:24.04 debian:11-slim debian:12-slim fedora:latest archlinux:latest amazonlinux:2023; do
  docker run --rm --init -v "$here/out/release:/out:ro" "$system" sh /out/try.sh "$name" 2>/dev/null || { failed=1; echo "      on $system"; }
done
exit $failed
