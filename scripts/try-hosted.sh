#!/bin/sh
# One-command local demo of the hosted Muster Server (see docs/TRY-IT.md). Needs Node 24 and PostgreSQL 14 (brew install postgresql@14).
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "try-hosted: Node.js 24 is required." >&2; exit 127; }
exec "$NODE" --disable-warning=ExperimentalWarning "$ROOT/scripts/try-hosted.mjs" "$@"
