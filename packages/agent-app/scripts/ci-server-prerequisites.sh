#!/usr/bin/env bash
# Prepares a release server runner for the whole server suite (#1134): PostgreSQL's command-line tools on PATH and a
# working native worker sandbox. The PostgreSQL suites skip themselves without initdb, so this fails instead.
#
# macOS: Homebrew has no Intel bottles, so `brew install postgresql@17` compiled PostgreSQL and its dependencies from
# source until the 40-minute job limit ended the release on macos-15-intel. This unpacks a relocatable PostgreSQL 16
# build, published on PyPI as the pgserver 0.1.4 wheel, after checking it against its SHA-256. Only the command-line
# tools and their libraries are used; nothing from the wheel is imported or installed. Linux uses the PostgreSQL the
# runner image ships.
#
# Usage, from the repository root on a GitHub runner: ci-server-prerequisites.sh <download cache directory>
set -euo pipefail
CACHE="${1:?usage: ci-server-prerequisites.sh <download cache directory>}"

ARM64_WHEEL="https://files.pythonhosted.org/packages/23/57/94b5f05a23d0fa683c01bfc2d785224057a9eaf0eb00cbfd6da19547012f/pgserver-0.1.4-cp312-cp312-macosx_11_0_arm64.whl"
ARM64_SHA256="780fa89f26a960cca0215caf471e70848dd8597bd8ceaeba7faf42170278980c"
X64_WHEEL="https://files.pythonhosted.org/packages/92/e3/9f8eea535ab4f2906a9924eccc5fb3a7bcff3e02222fbe338d9c24639750/pgserver-0.1.4-cp312-cp312-macosx_10_9_x86_64.whl"
X64_SHA256="dc34f88561b18bc08edd98a84528f99a3720fe713a4e39a4a6210a4d009fe465"
LINUX_POSTGRES="/usr/lib/postgresql"

case "${RUNNER_OS:-}" in
  Linux)
    # The isolated worker setup agent-app-ci.yml uses for the server tests.
    command -v bwrap >/dev/null || { sudo apt-get update -q && sudo apt-get install -yq bubblewrap; }
    sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
    bwrap --ro-bind / / --unshare-all /usr/bin/true
    echo "MUSTER_TEST_SANDBOX=1" >> "$GITHUB_ENV"
    BIN="$( (ls -d "$LINUX_POSTGRES"/*/bin 2>/dev/null || true) | sort -V | tail -n 1)"
    ;;
  macOS)
    sandbox-exec -p '(version 1) (deny default) (allow process*) (allow file-read*) (allow sysctl-read)' /usr/bin/true
    case "${RUNNER_ARCH:-}" in
      ARM64) URL="$ARM64_WHEEL"; SHA256="$ARM64_SHA256" ;;
      X64) URL="$X64_WHEEL"; SHA256="$X64_SHA256" ;;
      *) echo "::error::No pinned PostgreSQL build for macOS on ${RUNNER_ARCH:-an unknown CPU}."; exit 1 ;;
    esac
    WHEEL="$CACHE/${URL##*/}"
    matches() { [[ -f "$WHEEL" && "$(shasum -a 256 "$WHEEL" | cut -d ' ' -f 1)" == "$SHA256" ]]; }
    if matches; then
      echo "Using the cached ${WHEEL##*/}."
    else
      mkdir -p "$CACHE"
      rm -f "$WHEEL"
      curl --fail --silent --show-error --location --retry 3 --retry-all-errors --connect-timeout 20 --max-time 300 -o "$WHEEL" "$URL"
      if ! matches; then
        rm -f "$WHEEL"
        echo "::error::${URL##*/} does not match its pinned SHA-256; not using it."
        exit 1
      fi
    fi
    DEST="$RUNNER_TEMP/postgres"
    rm -rf "$DEST"
    unzip -q "$WHEEL" 'pgserver/pginstall/*' 'pgserver/.dylibs/*' -d "$DEST"
    BIN="$DEST/pgserver/pginstall/bin"
    chmod +x "$BIN"/*
    ;;
  *)
    echo "::error::Unexpected server runner ${RUNNER_OS:-?}."
    exit 1
    ;;
esac

for TOOL in initdb pg_ctl postgres pg_dump pg_restore; do
  if [[ -z "$BIN" || ! -x "$BIN/$TOOL" ]]; then
    echo "::error::PostgreSQL's $TOOL is missing${BIN:+ from $BIN}; the server's PostgreSQL tests would skip."
    exit 1
  fi
done
"$BIN/initdb" --version
"$BIN/pg_ctl" --version
echo "$BIN" >> "$GITHUB_PATH"
