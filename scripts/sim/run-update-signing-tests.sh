#!/bin/sh
# Runs the SIMULATED signed-update cases (18-1287) and the SIMULATED HTTPS dry run (13-1286) on this Mac.
# Update signing: a real AppUpdater, a real codesign, a throwaway self-signed publisher in a temporary keychain (created and deleted by the
# test; never added to the search list, trust settings untouched). It is not a Developer ID, not notarized, and the feed is a local server.
set -eu
cd "$(dirname "$0")/../.."
if [ "$(uname -s)" != "Darwin" ]; then echo "SKIPPED: the signed-update simulation needs macOS (codesign)."; exit 0; fi
FLAGS="--experimental-transform-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-concurrency=1"
echo "== simulated signed update (agent-app) =="
(cd packages/agent-app && MUSTER_TEST_UPDATE_SIGNING=1 node $FLAGS tests/app-updater-signing-sim-1287.test.ts)
echo "== simulated HTTPS dry run (server) =="
(cd packages/server && node $FLAGS tests/https-dry-run-1286.test.ts)
