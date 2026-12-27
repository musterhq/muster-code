#!/bin/sh
# Runs the worker-sandbox tests on a SIMULATED Linux host: a throwaway Docker container with a real bubblewrap (13-1274, 13-1285).
# The result is evidence about the code on a Linux kernel, not about any operator's server. It needs Docker; without it the script
# says so and exits 0 (the tests themselves also skip when bwrap is missing).
#   scripts/sim/run-linux-sandbox-tests.sh            privileged container: bwrap works, the sandbox cases must pass
#   scripts/sim/run-linux-sandbox-tests.sh --default  default container: user namespaces are refused, the job must be refused (never run bare)
set -eu
cd "$(dirname "$0")/../.."
if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then echo "SKIPPED: Docker is not available; the Linux sandbox cases did not run."; exit 0; fi
IMAGE=h1222-sim-bwrap; NAME="h1222-sim-bwrap-$$"
docker build -q -t "$IMAGE" -f scripts/sim/linux-sandbox.Dockerfile scripts/sim >/dev/null
MODE=privileged; FLAGS="--privileged"; ENVV="MUSTER_TEST_SANDBOX=1"
if [ "${1:-}" = "--default" ]; then MODE=default; FLAGS=""; ENVV="MUSTER_TEST_SANDBOX_EXPECT=none"; fi
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT INT TERM
echo "== container mode: $MODE =="
# The repository is streamed in (tracked and new files, no node_modules), so the container never writes to the checkout.
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | \
docker run --rm -i --name "$NAME" $FLAGS -e "$ENVV" "$IMAGE" sh -ec '
  tar --warning=no-unknown-keyword -xf - -C /work
  cd /work/packages/server
  npm install --no-save --no-package-lock --ignore-scripts --silent pg@8 >/dev/null 2>&1
  (cd ../agent-app && npm install --no-save --no-package-lock --ignore-scripts --silent diff >/dev/null 2>&1)
  echo "== simulated Linux host: $(uname -sr) / $(bwrap --version) / node $(node --version) / user $(id -un) ($(id -u)) =="
  node --experimental-transform-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test --test-concurrency=1 \
    tests/worker-sandbox-1274.test.ts tests/worker-sandbox-linux-sim-1285.test.ts
'
