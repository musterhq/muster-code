#!/usr/bin/env bash
# Prepares a release server runner for the whole server suite (#1134): PostgreSQL's command-line tools on PATH and a
# working native worker sandbox. The PostgreSQL suites skip themselves without initdb, so this fails instead.
#
# macOS: Homebrew has no Intel bottles, so `brew install postgresql@17` compiled PostgreSQL and its dependencies from
# source until the 40-minute job limit ended the release on macos-15-intel. This uses EnterpriseDB's PostgreSQL 17
# binaries zip, the macOS download postgresql.org links to. Its tools are universal (x86_64 and arm64), signed with
# EnterpriseDB's Developer ID (team 26QKX55P9K) and load their libraries from ../lib, so one pin serves both Macs.
# EnterpriseDB publishes no checksum for the macOS zip; the pin is the SHA-256 of the copy whose signature, CPU slices
# and libraries were checked. Only bin, lib and share are unpacked (not pgAdmin or StackBuilder). Linux uses the
# PostgreSQL the runner image ships.
#
# Usage, from the repository root on a GitHub runner: ci-server-prerequisites.sh <download cache directory>
set -euo pipefail
CACHE="${1:?usage: ci-server-prerequisites.sh <download cache directory>}"

EDB_ZIP="https://get.enterprisedb.com/postgresql/postgresql-17.12-2-osx-binaries.zip"
EDB_SHA256="4b7e66ece32a349efc2bb3f72d0596694486f4fea779520665091b4a45b1f034"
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
    ZIP="$CACHE/${EDB_ZIP##*/}"
    matches() { [[ -f "$ZIP" && "$(shasum -a 256 "$ZIP" | cut -d ' ' -f 1)" == "$EDB_SHA256" ]]; }
    if matches; then
      echo "Using the cached ${ZIP##*/}."
    else
      mkdir -p "$CACHE"
      rm -f "$ZIP"
      # About 430 MB; the step's 10-minute limit bounds the retries.
      curl --fail --silent --show-error --location --retry 3 --retry-all-errors --connect-timeout 20 --max-time 480 -o "$ZIP" "$EDB_ZIP"
      if ! matches; then
        rm -f "$ZIP"
        echo "::error::${EDB_ZIP##*/} does not match its pinned SHA-256; not using it."
        exit 1
      fi
    fi
    DEST="$RUNNER_TEMP/postgres"
    rm -rf "$DEST"
    unzip -q "$ZIP" 'pgsql/bin/*' 'pgsql/lib/*' 'pgsql/share/*' -d "$DEST"
    BIN="$DEST/pgsql/bin"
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
