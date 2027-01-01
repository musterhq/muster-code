# Vendored Muster core sources

`scripts/build.mjs` bundles a few TypeScript modules from the Muster core (github.com/Dkm0315/muster,
MIT licensed, see each directory's `LICENSE` and `licenses/muster-core-MIT.txt`). They are vendored
here so a fresh clone builds with `npm ci && npm start`: no sibling checkouts, no env vars.

Resolution order in `scripts/build.mjs`, per group: the env var if it is set, otherwise `vendor/<group>`.
The layout under each group mirrors the source checkout (`packages/core/src/...`), so relative imports
are unchanged and a group directory is a drop-in for the checkout root.

Do not edit these files by hand. Fix them upstream, then refresh the snapshot:

```sh
MUSTER_CORE_CLIENT_ENTRY=/path/to/core/packages/core/src/codex-app-server.ts \
MUSTER_RUNTIME_SOURCE_ROOT=/path/to/muster \
MUSTER_SANDBOX_SOURCE_ROOT=/path/to/scoped-checkout \
npm run vendor:sync
```

Local patch (2027-01-01, #1279): `muster-runtime/packages/core/src/hindsight.ts` keeps each recalled memory's provenance (`document_id`, `occurred_at`/`occurred_start`, `mentioned_at`, `context`, `tags` and `metadata.local_id`) and reflect's `based_on`, instead of only `id`/`text`/`type`/`score`. Without it Muster cannot tell which local note an engine copy came from, so deleted and corrected notes kept being recalled. A re-sync must keep it; `tests/memory-privacy.test.ts` ("a deleted note's engine copy…") fails if it is lost.

Local patch (2026-12-14, #920): `muster-core/packages/core/src/codex-app-server.ts` accepts `serviceTier` (a tier id, an explicit `null` for standard speed, or undefined for none) and forwards it in `turn/start`, and `queryCodexAppServer` accepts `env` so a read-only account query runs with the route's own Codex home (the account it names). A re-sync must keep both; `tests/fast-core-920.test.ts` fails if either is lost.

Local patch (2026-10-27, #407): `muster-core/packages/core/src/codex-app-server.ts` uses the app's shared `spawnOwned`/`killOwned` and permission reply helpers, closes the whole app-server process group, handles stdin errors, and rejects stdout lines over 16 MiB. These two app-owned imports are relative to this snapshot's location. A re-sync must retain them or equivalent upstream behaviour; `tests/runtime-quality-407.test.ts` drives real app-server children and catches regressions.

Local patch (2026-10-18, #654): `muster-sandbox/packages/core/src/local-docker-sandbox.ts` passes `--memory-swap` equal to `--memory` (no swap on top of the memory limit), and `--storage-opt size=` (the declared `maxDiskMb`, default 10 GiB) when the storage driver accepts it; `provision` retries once without it when Docker refuses the option. A re-sync must keep it; `tests/sandbox-disk-limit.test.ts` fails if it is lost. The `files` hash in `SOURCES.json` is the synced upstream copy, not this patched one.

Local patch (2026-10-01): `muster-core/packages/core/src/codex-app-server.ts` accepts `threadConfig` and sends it as `config` in `thread/start` and `thread/resume`, so lent secrets and MCP bearer tokens never become `-c` process arguments (readable with `ps`). A re-sync must keep it; `tests/wave1-fix-mcp-bearer.test.ts` and `tests/wave1-fix-secrets-argv.test.ts` fail if it is lost. Upstream issue: see the link in the Wave 1 report.

Local patch (2026-09-24): the example memory scopes in both `memory.ts` copies use a neutral `user:alex` /
`tenant:acme` instead of a real person's name; make the same change upstream before the next sync.

Only groups whose env var is set are refreshed. The file list is computed by esbuild from each entry's
transitive imports. Exact hashes are in `SOURCES.json`.

| Directory | Override env var | Origin | Synced | Files |
| --- | --- | --- | --- | --- |
| `vendor/muster-core` | `MUSTER_CORE_CLIENT_ENTRY` | local checkout, not a git repository (`muster-core-pr97-integration-20260922`) | 2026-09-24 | `packages/core/src/codex-app-server.ts` |
| `vendor/muster-runtime` | `MUSTER_RUNTIME_SOURCE_ROOT` | https://github.com/Dkm0315/muster.git<br>branch `cursor/hindsight-scheduler-foundation`<br>commit `9a567c908d429cd887a83f961febe1078ceabd8f` | 2026-09-24 | `packages/core/src/config.ts`<br>`packages/core/src/hindsight.ts`<br>`packages/core/src/memory.ts`<br>`packages/core/src/profiles.ts`<br>`packages/core/src/providers-catalog.ts`<br>`packages/core/src/store.ts` |
| `vendor/muster-sandbox` | `MUSTER_SANDBOX_SOURCE_ROOT` | https://github.com/Dkm0315/muster.git<br>branch `(detached HEAD)`<br>commit `215b8d3ec53b3762b8fe53f67af15f4c5b31f998`<br>**plus uncommitted changes:** `packages/core/src/local-docker-sandbox.ts`, `packages/core/src/scoped-runtime.ts` | 2026-09-24 | `packages/core/src/agent-graph.ts`<br>`packages/core/src/config.ts`<br>`packages/core/src/local-docker-sandbox.ts`<br>`packages/core/src/memory.ts`<br>`packages/core/src/profiles.ts`<br>`packages/core/src/providers-catalog.ts`<br>`packages/core/src/scoped-runtime.ts`<br>`packages/core/src/store.ts` |

Group purposes:

- `muster-core`: Lifecycle-aware Codex app-server client (CODEX_RUN_LIFECYCLE_VERSION=1, steerActiveCodexTurn) -> dist/runtime/core-client.cjs
- `muster-runtime`: Memory and Hindsight stores -> dist/runtime/core-memory.cjs, core-hindsight.cjs
- `muster-sandbox`: Local Docker sandbox and scoped runtime -> dist/runtime/scoped-computer-core.cjs
