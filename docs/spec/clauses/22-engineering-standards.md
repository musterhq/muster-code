# MUS-SPEC-22: Engineering standards

How Muster itself is built and checked: the spec, its tests, typechecking and CI. These rules are for everyone who changes Muster, people and agents alike.

What the standards require:
- every change starts as acceptance cases in this folder, then tests that fail without the change, then the change (see [README.md](../README.md#the-order));
- every case names exactly one real test, and that test names the case back;
- typecheck, the unit suite and the renderer suite pass on every PR.

Boundaries:
- The checker proves the links and the case format. It does not run tests or judge what they assert; review does that.
- Release and packaging are clause [18](18-updates-release-and-packaging.md).

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-22-1339A](22-engineering-standards.md#mus-spec-22-1339a) | `npm test` covers both enterprise folders, and the ownership guard reports an enterprise test or DOM fixture that no runner owns. | [`enterprise tests beside their components run under npm test and the guard flags one that does not`](../../../packages/agent-app/tests/test-coverage.test.ts) |
| [MUS-SPEC-22-1339B](22-engineering-standards.md#mus-spec-22-1339b) | Both folders run, `*_db.py` and `reconcile.py` are skipped with a reason, the counts are printed, and one failing file makes the run fail with its error shown. | [`the offline runner runs tests and tests_local, skips site and CLI files and fails on any failure`](../../../packages/agent-app/tests/enterprise-frappe-1339.test.ts) |
| [MUS-SPEC-22-1339C](22-engineering-standards.md#mus-spec-22-1339c) | The enterprise job installs the headless Chromium, runs both enterprise folders and fails on a skipped test; the Frappe job runs the offline runner; the verify job needs and checks both. | [`CI runs the enterprise tests with a browser and the Frappe offline tests, and the merge gate waits for both`](../../../packages/agent-app/tests/enterprise-frappe-1339.test.ts) |
| [MUS-SPEC-22-1134C](22-engineering-standards.md#mus-spec-22-1134c) | Release server runners get PostgreSQL from a pinned, checksum-verified download within a time limit, never from Homebrew, and the whole server suite still runs. | [`release server runners get PostgreSQL from a pinned, checked download within a time limit, never from Homebrew`](../../../packages/agent-app/tests/release-gates.test.ts) |
| [MUS-SPEC-22-1134B](22-engineering-standards.md#mus-spec-22-1134b) | Each server runtime must match the requested operating system and CPU before packaging and after extraction. | [`the release matrix verifies Intel and Apple silicon server runtimes before and after packaging`](../../../packages/agent-app/tests/release-gates.test.ts) |
| [MUS-SPEC-22-1134A](22-engineering-standards.md#mus-spec-22-1134a) | Server release tests run with PostgreSQL and a working platform sandbox, and the packaged tarball is smoke-tested. | [`server packaging provisions PostgreSQL and checks the native worker sandbox before tests`](../../../packages/agent-app/tests/release-gates.test.ts) |
| [MUS-SPEC-22-1129A](22-engineering-standards.md#mus-spec-22-1129a) | Every app test has an owner and a separately driven fixture is never run as a standalone renderer test. | [`every app test file belongs to a runner or a documented support role`](../../../packages/agent-app/tests/test-coverage.test.ts) |
| [MUS-SPEC-22-1050A](22-engineering-standards.md#mus-spec-22-1050a) | Require successful results on both platforms. | [`required verify rejects failed, skipped and cancelled platform jobs`](../../../packages/agent-app/tests/release-gates.test.ts) |
| [MUS-SPEC-22-1019C](22-engineering-standards.md#mus-spec-22-1019c) | Use the same server address from a phone. | [`hosted assistant shows the same server address for phone sign-in`](../../../packages/agent-app/tests/muster-server-components.tsx) |
| [MUS-SPEC-22-1019A](22-engineering-standards.md#mus-spec-22-1019a) | Assistant profile health is bounded and does not expose message content. | [`assistant monitoring profile keeps account health bounded and content-free`](../../../packages/agent-app/tests/assistant-monitoring.test.ts) |
| [MUS-SPEC-22-1019B](22-engineering-standards.md#mus-spec-22-1019b) | A signed watcher heartbeat updates the assistant profile without starting a routine. | [`a signed watcher heartbeat reaches the assistant profile without starting a routine`](../../../packages/agent-app/tests/assistant-monitoring.test.ts) |
| [MUS-SPEC-22-1004A](22-engineering-standards.md#mus-spec-22-1004a) | A failed browser launch exits with a suite name. | [`renderer reports early browser exit without waiting for the job timeout`](../../../packages/agent-app/tests/browser-harness.test.ts) |
| [MUS-SPEC-22-1A](22-engineering-standards.md#mus-spec-22-1a) | A case and its test that name each other pass, and the checker reports the case count. | [`a case and its test that name each other pass`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-1B](22-engineering-standards.md#mus-spec-22-1b) | A case missing one of the seven fields fails and names the case and the field. | [`a case missing one of its seven fields fails and names the field`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-1C](22-engineering-standards.md#mus-spec-22-1c) | A case ID whose clause number differs from its file fails. | [`a case ID whose clause number does not match its file fails`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2F](22-engineering-standards.md#mus-spec-22-2f) | Only skip, todo or only set to true, a string or a number skips a test; a run-time skip variable, skip: false and only: false still link; test.skip and test.only do not. | [`a run-time skip variable or skip: false still links; skip: true and test.skip do not`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-1D](22-engineering-standards.md#mus-spec-22-1d) | The same case ID twice fails, and two tests with one name fail. | [`the same case ID twice, or two tests with one name, fail`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2G](22-engineering-standards.md#mus-spec-22-2g) | A Spec comment separated from its test by a blank line does not link. | [`a blank line between the Spec comment and the test breaks the link`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2A](22-engineering-standards.md#mus-spec-22-2a) | A case naming a test that does not exist fails with the missing name. | [`a case whose test does not exist fails`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2B](22-engineering-standards.md#mus-spec-22-2b) | A test marked skip cannot prove a case. | [`a skipped test cannot prove a case`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2C](22-engineering-standards.md#mus-spec-22-2c) | A linked test with no Spec comment above it fails, naming the case. | [`a test without its Spec comment fails the link back`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2D](22-engineering-standards.md#mus-spec-22-2d) | A Spec comment naming a case that does not exist fails. | [`a Spec comment that points at a case that does not exist fails`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-2E](22-engineering-standards.md#mus-spec-22-2e) | A DOM suite links a case through a named check in a file that imports dom-check. | [`a DOM suite links through a named check in a file that imports dom-check`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-3A](22-engineering-standards.md#mus-spec-22-3a) | A passing receipt with failures or no passes is refused; a real passing receipt is accepted. | [`a passing receipt must report zero failures and at least one pass`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-3B](22-engineering-standards.md#mus-spec-22-3b) | A not-written-yet case passes only with UNVERIFIED evidence. | [`a not-written-yet case passes only with UNVERIFIED evidence and an issue number`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-3C](22-engineering-standards.md#mus-spec-22-3c) | The traceability index must list exactly the clauses that have cases. | [`a clause with cases must be listed in the traceability index, and one without must not`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-4A](22-engineering-standards.md#mus-spec-22-4a) | The real Muster spec in this repository passes the checker. | [`the real Muster spec passes the checker`](../../../packages/agent-app/tests/check-spec.test.ts) |
| [MUS-SPEC-22-482A](22-engineering-standards.md#mus-spec-22-482a) | With no dist folder, the Hindsight service test file loads and the tests that use a fake core pass; only the tests that drive the real bundle are skipped. | [`unconfigured status is truthful and never includes a key`](../../../packages/agent-app/tests/hindsight-service.test.ts) |
| [MUS-SPEC-22-5A](22-engineering-standards.md#mus-spec-22-5a) | Every `tests/*.tsx` file in the repository is either a suite run by `npm run test:renderer` or excluded with a stated reason, and every listed name has a file. | [`every tests/*.tsx file is a renderer suite or is excluded with a reason`](../../../packages/agent-app/tests/renderer-suites.test.ts) |
| [MUS-SPEC-22-5B](22-engineering-standards.md#mus-spec-22-5b) | The guard names a stray DOM suite, a stale list entry, a name in both lists and a duplicate. | [`the guard names a stray suite, a stale entry, a name in both lists and a duplicate`](../../../packages/agent-app/tests/renderer-suites.test.ts) |
| [MUS-SPEC-22-876A](22-engineering-standards.md#mus-spec-22-876a) | With the first mirror refusing the package list and the second missing a package, the script installs from the third mirror, rewriting the sources each time; when every mirror fails it exits non-zero after trying each one. | [`the apt install moves to the next mirror when one cannot find a package, and fails only after every mirror`](../../../packages/agent-app/tests/ci-apt-install.test.ts) |
| [MUS-SPEC-22-876B](22-engineering-standards.md#mus-spec-22-876b) | The Linux build job and the Ubuntu 24.04 container job both call the script for their apt packages and no longer run apt-get install themselves. | [`both Linux jobs install their apt packages through the retrying script`](../../../packages/agent-app/tests/ci-apt-install.test.ts) |

### Case format

<a id="mus-spec-22-1134c"></a>
#### MUS-SPEC-22-1134C: release server runners get PostgreSQL from a pinned, checked download within a time limit, never from Homebrew

- Precondition: A release reaches the server matrix: Apple silicon and Intel Macs, each on its own CPU, and Linux. Homebrew has no Intel bottles, so installing PostgreSQL with it on the Intel Mac compiled from source until the 40-minute job limit ended the release.
- Action: Inspect the server job's steps, then run its prerequisites script with stand-in tools for a fresh download on each Mac CPU, a cached download, a damaged cache, a download whose checksum does not match, a failed download, a download missing a tool, Linux with and without PostgreSQL, and an unknown runner.
- Expected result: The job never runs Homebrew. On macOS the script uses one pinned download for both CPUs: EnterpriseDB's universal PostgreSQL 17 binaries zip, the macOS download postgresql.org links to. It unpacks only the command-line tools, their libraries and their data, and only after the zip's SHA-256 matches. It reuses a matching cached copy without downloading, and refuses and removes a mismatch. Downloads are retried and time-limited, and the step has a 10-minute limit. Linux uses the newest PostgreSQL the runner ships and turns on the sandbox tests. initdb, pg_ctl, postgres, pg_dump and pg_restore must all be present before they go on PATH; otherwise the step fails rather than letting the PostgreSQL suites skip. The server suite that follows is unchanged.
- Test: `packages/agent-app/tests/release-gates.test.ts::release server runners get PostgreSQL from a pinned, checked download within a time limit, never from Homebrew`
- Environment: Node test runner and bash, with stand-in curl, unzip, sandbox-exec, sudo and bwrap. No GitHub Actions run.
- Known gaps: Pull requests do not start the release workflow, so the real download and the server suite on macOS run only in a release; the first proof on the Intel Mac comes from the next release. The pinned zip was checked locally on Apple silicon: both CPU slices in every tool, its libraries all inside the zip, EnterpriseDB's Developer ID signature, and initdb, start, a query, pg_dump, pg_restore and stop.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/release-gates.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 822a68608c3286a233b2ef2253535b909e6e9b8e

<a id="mus-spec-22-1134b"></a>
#### MUS-SPEC-22-1134B: the release matrix verifies Intel and Apple silicon server runtimes before and after packaging

- Precondition: The release uses separate Mac server runtimes for x64 and arm64.
- Action: Inspect runtime selection, the build check and the startup check inside the extracted server package.
- Expected result: Each server runtime must match the requested operating system and CPU before packaging and after extraction.
- Test: `packages/agent-app/tests/release-gates.test.ts::the release matrix verifies Intel and Apple silicon server runtimes before and after packaging`
- Environment: Local Node test and CI on the proposed commit.
- Known gaps: This test does not exercise production accounts.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/release-gates.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 822a68608c3286a233b2ef2253535b909e6e9b8e

<a id="mus-spec-22-1134a"></a>
#### MUS-SPEC-22-1134A: server packaging provisions PostgreSQL and checks the native worker sandbox before tests

- Precondition: A tagged commit passes all required workflows and reaches the server packaging matrix.
- Action: Check the Linux and macOS runner setup before the server suite and package smoke check.
- Expected result: Server release tests run with PostgreSQL and a working platform sandbox, and the packaged tarball is smoke-tested.
- Test: `packages/agent-app/tests/release-gates.test.ts::server packaging provisions PostgreSQL and checks the native worker sandbox before tests`
- Environment: Local Node test and CI on the proposed commit.
- Known gaps: This test does not exercise production accounts.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/release-gates.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 822a68608c3286a233b2ef2253535b909e6e9b8e

<a id="mus-spec-22-1129a"></a>
#### MUS-SPEC-22-1129A: every app test file belongs to a runner or a documented support role

- Precondition: The app includes standalone renderer suites and DOM fixtures driven by Node tests.
- Action: Run the coverage audit against the actual app test tree.
- Expected result: Every app test has an owner and a separately driven fixture is never run as a standalone renderer test.
- Test: `packages/agent-app/tests/test-coverage.test.ts::every app test file belongs to a runner or a documented support role`
- Environment: Local Node test and CI on the proposed commit.
- Known gaps: This test does not exercise production accounts.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1019b"></a>
#### MUS-SPEC-22-1019B: signed heartbeats update profile health without a run

- Precondition: A named assistant has an approval-gated signed webhook.
- Action: Post a signed account heartbeat to its loopback webhook.
- Expected result: The assistant profile shows source health and no routine run is created.
- Test: `packages/agent-app/tests/assistant-monitoring.test.ts::a signed watcher heartbeat reaches the assistant profile without starting a routine`
- Environment: isolated runtime and loopback HTTP listener.
- Known gaps: Production provider credentials and push delivery require owner setup.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1019a"></a>
#### MUS-SPEC-22-1019A: assistant profile monitoring stays content-free

- Precondition: source watchers provide account-level health metadata.
- Action: render the assistant profile health summary.
- Expected result: source state, bounded account label, timestamps and queue depth remain visible while excerpts and credentials cannot cross into the renderer.
- Test: `packages/agent-app/tests/assistant-monitoring.test.ts::assistant monitoring profile keeps account health bounded and content-free`
- Environment: local runtime unit test.
- Known gaps: live provider accounts and push credentials require owner setup.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1a"></a>
#### MUS-SPEC-22-1A: A linked case passes

- Precondition: A clause file with one complete case, and a test file whose test carries that case's Spec comment.
- Action: Run the checker on that tree.
- Expected result: It exits 0 and reports 1 case.
- Test: `packages/agent-app/tests/check-spec.test.ts::a case and its test that name each other pass`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1b"></a>
#### MUS-SPEC-22-1B: Every case has all seven fields

- Precondition: A case with no Known gaps field.
- Action: Run the checker.
- Expected result: It exits 1 and the message names the case and "Known gaps".
- Test: `packages/agent-app/tests/check-spec.test.ts::a case missing one of its seven fields fails and names the field`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: Only one missing field is tried; the others go through the same rule.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1c"></a>
#### MUS-SPEC-22-1C: A case ID belongs to its clause file

- Precondition: Case MUS-SPEC-03-1A written in clause file 04.
- Action: Run the checker.
- Expected result: It exits 1 and the message names the case and clause 04.
- Test: `packages/agent-app/tests/check-spec.test.ts::a case ID whose clause number does not match its file fails`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1d"></a>
#### MUS-SPEC-22-1D: IDs and test names are unique

- Precondition: A clause file holding the same case twice; then a test file with two tests of one name.
- Action: Run the checker on each.
- Expected result: Both exit 1: the first says duplicate case ID, the second says 2 tests are named the same.
- Test: `packages/agent-app/tests/check-spec.test.ts::the same case ID twice, or two tests with one name, fail`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Links between cases and tests

<a id="mus-spec-22-2a"></a>
#### MUS-SPEC-22-2A: A case must name a real test

- Precondition: A case whose Test names a test that is not in its file.
- Action: Run the checker.
- Expected result: It exits 1 and the message quotes the missing test name.
- Test: `packages/agent-app/tests/check-spec.test.ts::a case whose test does not exist fails`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2b"></a>
#### MUS-SPEC-22-2B: A skipped test does not count

- Precondition: The linked test is declared with an options object holding skip.
- Action: Run the checker.
- Expected result: It exits 1 and says the test is skipped.
- Test: `packages/agent-app/tests/check-spec.test.ts::a skipped test cannot prove a case`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: A skip decided at run time, such as t.skip() inside the test, is not seen.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2c"></a>
#### MUS-SPEC-22-2C: A test names its case back

- Precondition: The linked test exists but has no Spec comment above it.
- Action: Run the checker.
- Expected result: It exits 1 and the message names the case and the missing Spec line.
- Test: `packages/agent-app/tests/check-spec.test.ts::a test without its Spec comment fails the link back`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2d"></a>
#### MUS-SPEC-22-2D: A Spec comment must point at a real case

- Precondition: A test carries a Spec comment for MUS-SPEC-04-9Z, which no clause defines.
- Action: Run the checker.
- Expected result: It exits 1 and the message names MUS-SPEC-04-9Z.
- Test: `packages/agent-app/tests/check-spec.test.ts::a Spec comment that points at a case that does not exist fails`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2e"></a>
#### MUS-SPEC-22-2E: DOM suites link through named checks

- Precondition: A DOM suite imports dom-check and wraps a behaviour in check('name', …) with the case's Spec comment.
- Action: Run the checker on a case whose Test names that check.
- Expected result: It exits 0.
- Test: `packages/agent-app/tests/check-spec.test.ts::a DOM suite links through a named check in a file that imports dom-check`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: Does not run the DOM suite.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2f"></a>
#### MUS-SPEC-22-2F: A test is skipped only by a fixed skip setting

- Precondition: Seven forms of the linked test: a run-time `{skip}` variable, `skip: false`, `only: false`, `skip: true`, `todo: 'later'`, `test.skip` and `test.only`.
- Action: Run the checker on each.
- Expected result: The first three exit 0. The last four exit 1.
- Test: `packages/agent-app/tests/check-spec.test.ts::a run-time skip variable or skip: false still links; skip: true and test.skip do not`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: A skip decided while the test runs, such as a `{skip}` variable or t.skip(), is not seen.
- Evidence: UNVERIFIED

<a id="mus-spec-22-2g"></a>
#### MUS-SPEC-22-2G: A Spec comment must touch its test

- Precondition: The Spec comment is followed by a blank line, then the test.
- Action: Run the checker.
- Expected result: It exits 1 and says the comment must sit directly above a test call.
- Test: `packages/agent-app/tests/check-spec.test.ts::a blank line between the Spec comment and the test breaks the link`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Evidence and the index

<a id="mus-spec-22-3a"></a>
#### MUS-SPEC-22-3A: A passing receipt must be a real pass

- Precondition: One case whose Evidence says exit 0 with 0 passed and 2 failed; another with 3 passed and 0 failed.
- Action: Run the checker on each.
- Expected result: The first exits 1 and names Evidence. The second exits 0.
- Test: `packages/agent-app/tests/check-spec.test.ts::a passing receipt must report zero failures and at least one pass`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: The checker cannot tell whether the receipt came from a real run; review does.
- Evidence: UNVERIFIED

<a id="mus-spec-22-3b"></a>
#### MUS-SPEC-22-3B: A case with no test yet cannot claim a pass

- Precondition: A case whose Test is "not written yet (#701)", once with UNVERIFIED Evidence and once with a passing receipt.
- Action: Run the checker on each.
- Expected result: The UNVERIFIED one exits 0; the one claiming a pass exits 1.
- Test: `packages/agent-app/tests/check-spec.test.ts::a not-written-yet case passes only with UNVERIFIED evidence and an issue number`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: The checker cannot tell whether issue #701 is open; review does.
- Evidence: UNVERIFIED

<a id="mus-spec-22-3c"></a>
#### MUS-SPEC-22-3C: The index lists exactly the clauses with cases

- Precondition: A clause with a case that the index does not list; then a clause with no cases that the index lists.
- Action: Run the checker on each.
- Expected result: Both exit 1 and the message names test-traceability and MUS-SPEC-04.
- Test: `packages/agent-app/tests/check-spec.test.ts::a clause with cases must be listed in the traceability index, and one without must not`
- Environment: Node test runner; the checker runs as a child process on a temp folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

### The real spec

<a id="mus-spec-22-4a"></a>
#### MUS-SPEC-22-4A: Muster's own spec passes

- Precondition: This repository's docs/spec and tests.
- Action: Run the checker on the repository root.
- Expected result: It exits 0.
- Test: `packages/agent-app/tests/check-spec.test.ts::the real Muster spec passes the checker`
- Environment: Node test runner; the checker runs as a child process on the repository.
- Known gaps: CI also runs the checker directly; this test keeps the unit suite honest when CI is skipped locally.
- Evidence: UNVERIFIED

### Tests that need the built core (#482)

<a id="mus-spec-22-482a"></a>
#### MUS-SPEC-22-482A: Tests that do not need the built core still run when it is not built

- Precondition: A checkout where the app has not been built, so dist/runtime/core-hindsight.cjs does not exist.
- Action: Run the Hindsight service test file.
- Expected result: The file loads and the tests that use a fake core run and pass, including this one. Only the three tests that drive the real bundled core are skipped, with a message that says to run the build first. The file does not stop with a missing-module error.
- Test: `packages/agent-app/tests/hindsight-service.test.ts::unconfigured status is truthful and never includes a key`
- Environment: Node test runner in a checkout with no dist folder; no network.
- Known gaps: This is a rule about the test suite, not a user feature. The linked test must keep running without a build, but no test asserts that the three bundle tests are skipped, and a skipped test cannot be linked. The same skip for the reasoning text test is not linked for that reason. On a built checkout the linked test passes on main too; it fails on main only when dist is missing.
- Evidence: UNVERIFIED

### Renderer suites run in CI

<a id="mus-spec-22-5a"></a>
#### MUS-SPEC-22-5A: Every DOM suite runs in CI or says why not

- Precondition: The `tests/*.tsx` files of the app, the `suites` list in `scripts/renderer-suites.mjs` that `npm run test:renderer` runs, and its `excluded` map.
- Action: Compare the files with the two lists.
- Expected result: Every `tests/*.tsx` file is in `suites` or in `excluded` with a reason, and every name in either list has a file. A DOM suite that nobody lists fails the unit suite, which CI runs on every PR.
- Test: `packages/agent-app/tests/renderer-suites.test.ts::every tests/*.tsx file is a renderer suite or is excluded with a reason`
- Environment: Node test runner; reads the real `tests` folder.
- Known gaps: Proves the suite is listed, not that it passes; the renderer step of CI runs it. A suite in `excluded` is not run by `test:renderer`; the one excluded today (`terminal-load-retry-dom`) is built and run by its own node test.
- Evidence: UNVERIFIED

<a id="mus-spec-22-5b"></a>
#### MUS-SPEC-22-5B: The guard names what is wrong

- Precondition: A file list with a stray DOM suite, a list with a name that has no file, a name in both lists, and a name listed twice.
- Action: Ask the guard for the problems.
- Expected result: Each of the four is reported by name; a file list that matches the lists reports none.
- Test: `packages/agent-app/tests/renderer-suites.test.ts::the guard names a stray suite, a stale entry, a name in both lists and a duplicate`
- Environment: Node test runner; pure function over made-up lists.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Linux CI survives an apt mirror outage (#876)

<a id="mus-spec-22-876a"></a>
#### MUS-SPEC-22-876A: The apt step falls back to another mirror

- Precondition: A Ubuntu apt setup (a deb822 `ubuntu.sources` and a classic `sources.list`). The first mirror fails `apt-get update`; on the second, update works but the install cannot find a package; the third works.
- Action: Run `scripts/ci-apt-install.sh` with the packages to install.
- Expected result: The script points the sources at each mirror in turn, refreshes the package lists and installs from the first mirror that works (the third here). When every mirror fails, it exits non-zero after trying each one, so the job fails with apt's own error.
- Test: `packages/agent-app/tests/ci-apt-install.test.ts::the apt install moves to the next mirror when one cannot find a package, and fails only after every mirror`
- Environment: Node test runner; the real script under bash with a stand-in `apt-get` on PATH and the apt folders in a temp directory; no network and no root.
- Known gaps: Real mirrors are not contacted; a mirror that stalls is covered by apt's own per-request timeout and the script's time limit per attempt, which the test does not exercise.
- Evidence: UNVERIFIED

<a id="mus-spec-22-876b"></a>
#### MUS-SPEC-22-876B: Both Linux jobs use the retrying apt step

- Precondition: The cross-platform workflow, with the Linux build job on the runner and the Ubuntu 24.04 job inside a container.
- Action: Read the apt steps of both jobs.
- Expected result: Each job installs its apt packages through `scripts/ci-apt-install.sh` and does not call `apt-get install` directly.
- Test: `packages/agent-app/tests/ci-apt-install.test.ts::both Linux jobs install their apt packages through the retrying script`
- Environment: Node test runner; reads the real workflow file.
- Known gaps: Checks the wiring, not a real CI run; the PR's own CI run is the end-to-end proof.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1004a"></a>
#### MUS-SPEC-22-1004A: renderer reports early browser exit without waiting for the job timeout

- Precondition: The configured browser exits before serving a page.
- Action: Run a renderer suite in a child process.
- Expected result: The harness exits nonzero and identifies the affected suite before the outer deadline.
- Test: `packages/agent-app/tests/browser-harness.test.ts::renderer reports early browser exit without waiting for the job timeout`
- Environment: Node and a deliberately incompatible browser executable.
- Known gaps: Hosted runner resource pressure varies.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1019c"></a>
#### MUS-SPEC-22-1019C: hosted assistant shows the same server address for phone sign-in

- Precondition: The assistant is running in the hosted web app.
- Action: Inspect the phone connection instructions.
- Expected result: The server origin and phone sign-in entry are visible without desktop-only actions.
- Test: `packages/agent-app/tests/muster-server-components.tsx::hosted assistant shows the same server address for phone sign-in`
- Environment: Web renderer DOM.
- Known gaps: A production host needs a trusted certificate.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1050a"></a>
#### MUS-SPEC-22-1050A: required verify rejects failed, skipped and cancelled platform jobs

- Precondition: Desktop checks run on two platforms.
- Action: Evaluate all combinations of job conclusions.
- Expected result: Require successful results on both platforms.
- Test: `packages/agent-app/tests/release-gates.test.ts::required verify rejects failed, skipped and cancelled platform jobs`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

### Enterprise tests in CI (#1339)

<a id="mus-spec-22-1339a"></a>
#### MUS-SPEC-22-1339A: Enterprise tests beside their components run under npm test

- Precondition: The desktop’s enterprise tests live beside their components in `src/enterprise` and `src/main/enterprise`. `npm test` only ran `tests/*.test.ts`, so none of them ran in CI.
- Action: Read the `npm test` patterns, then run the ownership guard on a folder with enterprise tests and a DOM fixture, first without and then with those patterns.
- Expected result: `npm test` includes `src/enterprise/*.test.ts` and `src/main/enterprise/*.test.ts`. Without them the guard names each unowned test and the DOM fixture; with them it passes.
- Test: `packages/agent-app/tests/test-coverage.test.ts::enterprise tests beside their components run under npm test and the guard flags one that does not`
- Environment: Node 24; temporary folders.
- Known gaps: Other test files under `src/` outside the enterprise folders are not checked by this guard.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1339b"></a>
#### MUS-SPEC-22-1339B: The Frappe offline runner runs both test folders and fails on a failure

- Precondition: `integrations/frappe/run_offline_tests.py` runs the vendored app’s tests that need no bench.
- Action: Run it on a folder with a passing test in `tests/` and in `muster_enterprise/tests_local/`, a `*_db.py` file and `reconcile.py`, then add a failing file.
- Expected result: It runs both passing files, skips the site test and the CLI with their reasons and exits 0 with "2 passed, 0 failed, 2 skipped". With the failing file it exits 1, names the file and shows its error.
- Test: `packages/agent-app/tests/enterprise-frappe-1339.test.ts::the offline runner runs tests and tests_local, skips site and CLI files and fails on any failure`
- Environment: Python 3, run from Node; temporary folders.
- Known gaps: The real suites need the app’s Python dependencies and run in the Frappe offline CI job.
- Evidence: UNVERIFIED

<a id="mus-spec-22-1339c"></a>
#### MUS-SPEC-22-1339C: CI runs the enterprise tests with a browser and the Frappe offline tests

- Precondition: The Muster Agent CI workflow.
- Action: Read the workflow’s jobs.
- Expected result: An enterprise job installs Playwright’s headless Chromium, points `MUSTER_SIM_CHROME` at it, runs both enterprise folders and fails when a test was skipped. A Frappe job runs `run_offline_tests.py`. The required verify job needs both and requires success from both.
- Test: `packages/agent-app/tests/enterprise-frappe-1339.test.ts::CI runs the enterprise tests with a browser and the Frappe offline tests, and the merge gate waits for both`
- Environment: Static read in Node 24.
- Known gaps: Reading the file does not run CI; the jobs’ real results are in the PR checks.
- Evidence: UNVERIFIED
