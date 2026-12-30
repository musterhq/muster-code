# MUS-SPEC-18: Updates, release and packaging

Muster ships as a signed desktop app for macOS, Windows and Linux and updates itself.

What the user can do:
- check for updates, pick an update channel, and install an update with a restart;
- see what is new in a release.

Boundaries:
- An update is verified before it is installed; a failed or partial download never replaces the running app.
- Release builds are made by the GitHub release workflow, never by hand.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-18-1051A](18-updates-release-and-packaging.md#mus-spec-18-1051a) | Reject mixed native architectures, failed verification and multiple packages. | [`the APK gate rejects mixed architectures, failed signing and ambiguous outputs`](../../../packages/agent-app/tests/release-gates.test.ts) |
| [MUS-SPEC-18-479L](18-updates-release-and-packaging.md#mus-spec-18-479l) | An update never restarts Muster while a turn is running. | [`an update install waits for running work, says so once, and installs when it finishes`](../../../packages/agent-app/tests/auto-resume.test.ts) |
| [MUS-SPEC-18-89A](18-updates-release-and-packaging.md#mus-spec-18-89a) | No package in the dependency report has the license UNKNOWN, and the license bundle records buffers as MIT with its source and the MIT terms. | [`no bundled dependency has an unknown license`](../../../packages/agent-app/tests/dependency-discipline.test.ts) |
| [MUS-SPEC-18-561A](18-updates-release-and-packaging.md#mus-spec-18-561a) | After a failed first read a 15-second retry is scheduled, and when it runs the update status appears. | [`the update status is read again after a failed first read`](../../../packages/agent-app/tests/update-status-retry-dom.tsx) |
| [MUS-SPEC-18-899A](18-updates-release-and-packaging.md#mus-spec-18-899a) | Each new packaged profile counts once through updates and retries. | [`new profiles count once through retries and updates`](../../../packages/agent-app/tests/first-launch.test.cjs) |
| [MUS-SPEC-18-1217A](18-updates-release-and-packaging.md#mus-spec-18-1217a) | At start, staged update folders for the running version or older (prereleases included) are removed; newer ones, non-version entries and the install script stay. Windows and Linux still clear the whole folder. | [`at start, staged updates for this version or older are removed, and newer ones and other files are kept`](../../../packages/agent-app/tests/app-updater.test.ts) |
| [MUS-SPEC-18-1287A](18-updates-release-and-packaging.md#mus-spec-18-1287a) | Simulated: a newer release signed by the same publisher is verified, swapped in and reopened, with nothing left behind. | [`Simulated signed update: a newer release signed by the same publisher is verified, swapped in and the app is opened again, with nothing left behind`](../../../packages/agent-app/tests/app-updater-signing-sim-1287.test.ts) |
| [MUS-SPEC-18-1287B](18-updates-release-and-packaging.md#mus-spec-18-1287b) | Simulated: another publisher, a broken signature, a wrong checksum, another app or a wrong version is refused and the installed app is untouched. | [`Simulated signed update: a release signed by another publisher, with a broken signature, a wrong checksum, another app or a wrong version is refused and the installed app is untouched`](../../../packages/agent-app/tests/app-updater-signing-sim-1287.test.ts) |
| [MUS-SPEC-18-1287C](18-updates-release-and-packaging.md#mus-spec-18-1287c) | Simulated: an older or equal release is not offered, and an ad-hoc signed copy cannot verify updates. | [`Simulated signed update: an older or equal release is not offered, and a copy that is not properly signed cannot verify updates at all`](../../../packages/agent-app/tests/app-updater-signing-sim-1287.test.ts) |
| [MUS-SPEC-18-1287D](18-updates-release-and-packaging.md#mus-spec-18-1287d) | Simulated: when the copy into place fails the installed app is unchanged and reopened. | [`Simulated signed update: when the copy into place fails the installed app is left exactly as it was and is opened again`](../../../packages/agent-app/tests/app-updater-signing-sim-1287.test.ts) |
| [MUS-SPEC-18-1287E](18-updates-release-and-packaging.md#mus-spec-18-1287e) | Simulated, KNOWN GAP pinned: a signed release that does not start is installed and nothing rolls it back. | [`Simulated signed update, KNOWN GAP pinned: a correctly signed release that does not start is installed and nothing rolls it back`](../../../packages/agent-app/tests/app-updater-signing-sim-1287.test.ts) |
| [MUS-SPEC-18-1239C](18-updates-release-and-packaging.md#mus-spec-18-1239c) | A turn ended by an update says "Muster updated while this was working", and the next launch continues it once on the same thread. | [`an update that interrupts a turn says the update did it, and the turn continues once at launch as after any quit`](../../../packages/agent-app/tests/update-interrupt-1239.test.ts) |
| [MUS-SPEC-18-1239D](18-updates-release-and-packaging.md#mus-spec-18-1239d) | With automatic continuation off, interrupted chats wait as resumable; the runtime's Resume continues once on the same thread; a new message clears it. | [`with automatic continuation off, a chat interrupted by an update stays resumable, chat.resumeInterrupted continues it once, and a new message clears it`](../../../packages/agent-app/tests/update-interrupt-1239.test.ts) |
| [MUS-SPEC-18-1310A](18-updates-release-and-packaging.md#mus-spec-18-1310a) | GPL, AGPL, LGPL-with-exception and MIT-AND-GPL production packages each fail with their name, version and lockfile path; an allowlist entry needs a reason, covers its pinned version only, and an unused entry is reported. | [`a copyleft production package fails the licence check until the allowlist records a reason for it`](../../../packages/agent-app/tests/check-licences-1310.test.ts) |
| [MUS-SPEC-18-1310B](18-updates-release-and-packaging.md#mus-spec-18-1310b) | "(MIT OR GPL)" and "(MIT OR EUPL)" pass, EPL-or-GPL is a weak-copyleft warning, SSPL and OSL fail, dev-only packages are skipped, optional ones are checked, a missing licence warns. | [`a dual licence with a permissive option passes, dev-only packages are skipped, and a missing licence only warns`](../../../packages/agent-app/tests/check-licences-1310.test.ts) |
| [MUS-SPEC-18-1310C](18-updates-release-and-packaging.md#mus-spec-18-1310c) | The real script reads both shipped lockfiles and exits 0 with "check-licences: OK". | [`the shipped desktop app and Muster Server lockfiles pass the copyleft licence check`](../../../packages/agent-app/tests/check-licences-1310.test.ts) |
| [MUS-SPEC-18-1219A](18-updates-release-and-packaging.md#mus-spec-18-1219a) | Auto release starts from any run that finds every required CI workflow finished green on the main tip, and never for a commit whose version is already tagged. | [`the automatic release starts once every required CI workflow finished green, from any run that sees it`](../../../packages/agent-app/tests/ci-workflows-1219.test.ts) |
| [MUS-SPEC-18-1219B](18-updates-release-and-packaging.md#mus-spec-18-1219b) | The release gate waits up to 60 minutes inside a longer job limit, the tag step keeps a tag already at the commit and refuses one elsewhere, and publishing overwrites same-named files. | [`the release gate waits longer than CI takes and the tag and publish steps can run twice`](../../../packages/agent-app/tests/ci-workflows-1219.test.ts) |
| [MUS-SPEC-18-1219C](18-updates-release-and-packaging.md#mus-spec-18-1219c) | Windows CI builds only the NSIS installer with electron-builder and makes the portable zip with the same script as the release. | [`Windows CI packages exactly what the release packages`](../../../packages/agent-app/tests/ci-workflows-1219.test.ts) |
| [MUS-SPEC-18-1219D](18-updates-release-and-packaging.md#mus-spec-18-1219d) | The macOS unit tests run on three runners, each test file runs exactly once, the once-only checks run on one runner, and verify still needs every runner. | [`the macOS unit tests run in three shards and every test file runs exactly once`](../../../packages/agent-app/tests/ci-workflows-1219.test.ts) |
| [MUS-SPEC-18-1219E](18-updates-release-and-packaging.md#mus-spec-18-1219e) | Every job that installs the app caches the Electron download (and the packaging jobs the electron-builder downloads) keyed on the locked versions, or skips the download; the npm cache covers every lockfile a job installs. | [`every job that installs the app caches its downloads`](../../../packages/agent-app/tests/ci-workflows-1219.test.ts) |

### Updates wait for running work

<a id="mus-spec-18-479l"></a>
#### MUS-SPEC-18-479L: An update waits until running chats finish, then installs

- Precondition: Two turns are running when an update install is requested.
- Action: Request the install twice, then let the turns finish one at a time, then request it again.
- Expected result: The install waits and says "Muster will update when the running work finishes." once. It runs once when the last turn ends, and runs at once when nothing is running.
- Test: `packages/agent-app/tests/auto-resume.test.ts::an update install waits for running work, says so once, and installs when it finishes`
- Environment: Node test runner; a fake gate with fake notices; no Electron and no real updater.
- Known gaps: Tests the gate on its own; the app's main process wiring is not run.
- Evidence: UNVERIFIED

### Third-party licenses

<a id="mus-spec-18-89a"></a>
#### MUS-SPEC-18-89A: Every bundled dependency has a known license

- Precondition: The committed dependency report and license bundle, which cover every package built into the app. `buffers@0.1.1` (pulled in by the XLSX reader) ships no license field and no license file.
- Action: Read the dependency report and the license bundle.
- Expected result: No package in the report has the license UNKNOWN. `buffers` is recorded as MIT. Its entry in the license bundle says where the license was confirmed and gives the MIT terms with the author's copyright line.
- Test: `packages/agent-app/tests/dependency-discipline.test.ts::no bundled dependency has an unknown license`
- Environment: Node test runner, no network.
- Known gaps: The test reads the committed files; it does not rebuild the bundles. They are regenerated with `node scripts/dependency-report.mjs`.
- Evidence: UNVERIFIED

### Update status

<a id="mus-spec-18-561a"></a>
#### MUS-SPEC-18-561A: The update status is read again after a failed first read

- Precondition: The runtime is still starting, so the first read of the update status fails.
- Action: A component that shows the update status is drawn, the first read fails, and then the scheduled retry runs.
- Expected result: At first no status is shown and one retry is scheduled. When the retry runs, the status (ready) is shown, so the update button is not missing for the whole session.
- Test: `packages/agent-app/tests/update-status-retry-dom.tsx::the update status is read again after a failed first read`
- Environment: Node and linkedom: a DOM suite with the real update status hook and a fake bridge; the 15-second timer is run by hand, so it does not wait.
- Known gaps: The retry timer is run by the test, not waited for. Retries stop after 8 failed attempts; that limit is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-18-899a"></a>
#### MUS-SPEC-18-899A: Count new desktop profiles once

- Precondition: A collector is configured for the packaged app. One profile predates tracking.
- Action: Launch fresh and existing profiles, lose a successful response, reopen its database, then relaunch after an update.
- Expected result: The aggregate increases once per fresh profile and stays unchanged for upgrades, repeated launches and opted-out profiles.
- Test: `packages/agent-app/tests/first-launch.test.cjs::new profiles count once through retries and updates`
- Environment: Node, temporary profiles, SQLite on disk and a loopback HTTP server.
- Known gaps: Clearing all app data creates a new profile. The count measures profiles, not people.
- Evidence: UNVERIFIED

<a id="mus-spec-18-1051a"></a>
#### MUS-SPEC-18-1051A: the APK gate rejects mixed architectures, failed signing and ambiguous outputs

- Precondition: A mobile testing package is ready for upload.
- Action: Validate the architecture and signature before upload.
- Expected result: Reject mixed native architectures, failed verification and multiple packages.
- Test: `packages/agent-app/tests/release-gates.test.ts::the APK gate rejects mixed architectures, failed signing and ambiguous outputs`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

### Staged updates do not pile up (#1217)

<a id="mus-spec-18-1217a"></a>
#### MUS-SPEC-18-1217A: At start, staged updates for this version or older are removed; newer ones stay

- Precondition: A Mac install running 0.2.0 whose staging folder holds version folders 0.1.9, 0.2.0-beta.3, 0.2.0, 0.2.1-beta.1 and 0.3.0, plus `install.sh`, a `notes` folder and a `0.2` folder.
- Action: Start the updater. Then start an updater that installs with the Windows installer on a staging folder with the same contents.
- Expected result: On the Mac, 0.1.9, 0.2.0-beta.3 and 0.2.0 are removed. 0.2.1-beta.1, 0.3.0, `install.sh`, `notes` and `0.2` are left as they were. The Windows updater removes the whole staging folder, as before.
- Test: `packages/agent-app/tests/app-updater.test.ts::at start, staged updates for this version or older are removed, and newer ones and other files are kept`
- Environment: Node test runner, temporary folders, no network: the first check is stopped before it runs.
- Known gaps: A version folder that cannot be removed (for example, a file in use) is left for the next start; nothing reports it.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/app-updater.test.ts; exit 0; 17 passed, 0 failed, 0 skipped; commit ba0dac59534023113e97a1fe17f86b0cd2050a35

### Simulated signed update (no Developer ID, no real release feed)

These cases run the real updater with a real `codesign` and a throwaway self-signed publisher in a temporary keychain, against a local server that stands in for GitHub. They are SIMULATED: nothing is a Developer ID, notarized or stapled, and the feed is not a real release.

<a id="mus-spec-18-1287a"></a>
#### MUS-SPEC-18-1287A: Simulated signed update: a newer release signed by the same publisher is verified, swapped in and the app is opened again, with nothing left behind

- Precondition: Simulated. An installed `Muster Agent.app` 1.0.0 signed by the test publisher A with a certificate requirement, and a local release feed with a 2.0.0 zip signed by A and its SHA256SUMS.
- Action: Check for updates, install, and let the install script run after the old process has gone.
- Expected result: The check ends `ready` and nothing moves yet. Install asks Muster to quit once, the bundle is replaced by 2.0.0, which verifies and runs, is still signed by the same publisher, no `.new` or `.previous` copy remains, the staging copy is cleaned up and the app is opened again at the same path.
- Test: `packages/agent-app/tests/app-updater-signing-sim-1287.test.ts::Simulated signed update: a newer release signed by the same publisher is verified, swapped in and the app is opened again, with nothing left behind`
- Environment: macOS with `codesign`, `security`, `ditto` and openssl, and `MUSTER_TEST_UPDATE_SIGNING=1` (`scripts/sim/run-update-signing-tests.sh`). Skipped elsewhere and by default.
- Known gaps: Simulated. Developer ID signing, notarization, stapling, Gatekeeper and quarantine, a real GitHub release and the relaunch through LaunchServices (`open`) are not exercised; the relaunch is a stand-in script. Windows and Linux installs are covered only by the file-based cases in `app-updater-e2e.test.ts`.
- Evidence: local; MUSTER_TEST_UPDATE_SIGNING=1 node --experimental-transform-types --test --test-concurrency=1 tests/app-updater-signing-sim-1287.test.ts (simulated: macOS 27.2, real codesign, throwaway self-signed publisher keychain, local feed); exit 0; 5 passed, 0 failed, 0 skipped; commit 13b42ed5c4d664e4a9e00f6714357b122a24a8ac

<a id="mus-spec-18-1287b"></a>
#### MUS-SPEC-18-1287B: Simulated signed update: a release signed by another publisher, with a broken signature, a wrong checksum, another app or a wrong version is refused and the installed app is untouched

- Precondition: Simulated, as 18-1287A, with one bad release at a time: signed by another publisher B; changed after signing; a zip that does not match SHA256SUMS; another bundle id; a bundle whose own version differs from the release's.
- Action: Check for updates, then ask to install.
- Expected result: Each ends in an error naming the reason (not the same publisher, signature invalid, checksum mismatch, different app, version mismatch). Installing does nothing, Muster is never asked to quit, the installed app is still 1.0.0, still verifies, nothing is left beside it or in staging and the install script never ran.
- Test: `packages/agent-app/tests/app-updater-signing-sim-1287.test.ts::Simulated signed update: a release signed by another publisher, with a broken signature, a wrong checksum, another app or a wrong version is refused and the installed app is untouched`
- Environment: As 18-1287A.
- Known gaps: Simulated. The trust anchor is a certificate hash in the running app's own requirement; what a real Developer ID team identifier and revocation would add is not tested. SHA256SUMS comes from the same feed as the zip, so it detects corruption, not a compromised feed; the code signature is what binds the publisher.
- Evidence: local; MUSTER_TEST_UPDATE_SIGNING=1 node --experimental-transform-types --test --test-concurrency=1 tests/app-updater-signing-sim-1287.test.ts (simulated: macOS 27.2, real codesign, throwaway self-signed publisher keychain, local feed); exit 0; 5 passed, 0 failed, 0 skipped; commit 13b42ed5c4d664e4a9e00f6714357b122a24a8ac

<a id="mus-spec-18-1287c"></a>
#### MUS-SPEC-18-1287C: Simulated signed update: an older or equal release is not offered, and a copy that is not properly signed cannot verify updates at all

- Precondition: Simulated. A feed with 0.9.0 and 1.0.0 against an installed 1.0.0; and an installed copy that is only ad-hoc signed, with a good 2.0.0 signed by A.
- Action: Check for updates in each.
- Expected result: The first reports up to date and changes nothing. The second ends in an error that this copy is not signed so it cannot verify updates, and its app is untouched.
- Test: `packages/agent-app/tests/app-updater-signing-sim-1287.test.ts::Simulated signed update: an older or equal release is not offered, and a copy that is not properly signed cannot verify updates at all`
- Environment: As 18-1287A.
- Known gaps: Simulated. A developer build can therefore never take a signed update; that is the designed behaviour.
- Evidence: local; MUSTER_TEST_UPDATE_SIGNING=1 node --experimental-transform-types --test --test-concurrency=1 tests/app-updater-signing-sim-1287.test.ts (simulated: macOS 27.2, real codesign, throwaway self-signed publisher keychain, local feed); exit 0; 5 passed, 0 failed, 0 skipped; commit 13b42ed5c4d664e4a9e00f6714357b122a24a8ac

<a id="mus-spec-18-1287d"></a>
#### MUS-SPEC-18-1287D: Simulated signed update: when the copy into place fails the installed app is left exactly as it was and is opened again

- Precondition: Simulated. A verified 2.0.0 is staged and ready; its contents then become unreadable.
- Action: Install and let the install script run.
- Expected result: The script's copy fails, the installed 1.0.0 is unchanged and still verifies, no `.new` or `.previous` copy is left, and the old app is opened again.
- Test: `packages/agent-app/tests/app-updater-signing-sim-1287.test.ts::Simulated signed update: when the copy into place fails the installed app is left exactly as it was and is opened again`
- Environment: As 18-1287A.
- Known gaps: Simulated. Only the copy step failing is exercised; a failure of the second rename (which the script also undoes) is not forced, and a power loss between the two renames is not tested.
- Evidence: local; MUSTER_TEST_UPDATE_SIGNING=1 node --experimental-transform-types --test --test-concurrency=1 tests/app-updater-signing-sim-1287.test.ts (simulated: macOS 27.2, real codesign, throwaway self-signed publisher keychain, local feed); exit 0; 5 passed, 0 failed, 0 skipped; commit 13b42ed5c4d664e4a9e00f6714357b122a24a8ac

<a id="mus-spec-18-1287e"></a>
#### MUS-SPEC-18-1287E: Simulated signed update, KNOWN GAP pinned: a correctly signed release that does not start is installed and nothing rolls it back

- Precondition: Simulated. A 2.0.0 signed by A and matching its checksum whose program exits with an error when started.
- Action: Check, install, wait for the relaunch.
- Expected result: This pins today's behaviour, which is a gap: the update is accepted, installed and kept, the previous version is deleted as soon as the swap succeeds, and no start-up health check or automatic rollback exists. When rollback is built, this case must change to expect 1.0.0 back.
- Test: `packages/agent-app/tests/app-updater-signing-sim-1287.test.ts::Simulated signed update, KNOWN GAP pinned: a correctly signed release that does not start is installed and nothing rolls it back`
- Environment: As 18-1287A.
- Known gaps: The update-and-rollback release gate stays open: the updater has no health check and no rollback to a bad release, and its only recovery is the swap-failure restore in 18-1287D. Rollback would also need the previous bundle kept until the new one has started and reported healthy.
- Evidence: local; MUSTER_TEST_UPDATE_SIGNING=1 node --experimental-transform-types --test --test-concurrency=1 tests/app-updater-signing-sim-1287.test.ts (simulated: macOS 27.2, real codesign, throwaway self-signed publisher keychain, local feed); exit 0; 5 passed, 0 failed, 0 skipped; commit 13b42ed5c4d664e4a9e00f6714357b122a24a8ac

<a id="mus-spec-18-1239c"></a>
#### MUS-SPEC-18-1239C: A turn interrupted by an update says so and continues once

- Precondition: A turn is running on a native provider thread. Continue after a restart is on (the default).
- Action: Install an update (the runtime is closed with the update as its cause), then start Muster.
- Expected result: The turn's ending says "Muster updated while this was working. It continues when Muster starts again." and not the generic quit line. At launch the chat continues once on the same thread with the short continuation, and offers no Resume button.
- Test: `packages/agent-app/tests/update-interrupt-1239.test.ts::an update that interrupts a turn says the update did it, and the turn continues once at launch as after any quit`
- Environment: Node test runner; the real agent service with a fake provider and short timers; no network.
- Known gaps: Main passing the update cause to the runtime is wiring in `main/index.ts` and is not driven here. The runtime and terminals still stop during the update; keeping them running is a follow-up.
- Evidence: UNVERIFIED

<a id="mus-spec-18-1239d"></a>
#### MUS-SPEC-18-1239D: With automatic continuation off, an interrupted chat stays resumable

- Precondition: Continue after a restart is off. Two chats are running when an update is installed.
- Action: Start Muster. Call `chat.resumeInterrupted` for the first chat. Send a new message in the second.
- Expected result: The ending says "Muster updated while this was working. Send a message to continue." After launch nothing runs by itself and both chats are interrupted and resumable with the cause update. Resume continues the first chat once on the same thread with the short continuation, and the offer is gone (a second Resume is refused). The new message in the second chat is sent as written, and its offer is gone too.
- Test: `packages/agent-app/tests/update-interrupt-1239.test.ts::with automatic continuation off, a chat interrupted by an update stays resumable, chat.resumeInterrupted continues it once, and a new message clears it`
- Environment: Node test runner; the real agent service with a fake provider and short timers; no network.
- Known gaps: No button calls `chat.resumeInterrupted` yet (UI change held for founder approval); today the person continues by sending a message. A chat that was waiting on an approval or question when Muster closed is never resumable, as before.
- Evidence: UNVERIFIED

### No copyleft code ships (decision F09b, #1310)

<a id="mus-spec-18-1310a"></a>
#### MUS-SPEC-18-1310A: A copyleft production dependency fails CI unless the allowlist says why

- Precondition: A shipped npm lockfile lists production packages licensed GPL-3.0, AGPL-3.0, LGPL-2.1 with an exception, and MIT AND GPL-2.0, next to an MIT package.
- Action: Run the licence check with an empty allowlist, with an entry that has no reason, then with a reasoned entry for each package plus one unused entry and one entry pinned to another version.
- Expected result: With no allowlist the check fails and names each copyleft package with its version, licence and lockfile path, and points at `scripts/licence-allowlist.txt`. An entry with no reason is an error. With reasoned entries the check passes, counts 4 allowlisted packages and warns about the unused entry. An entry pinned to another version does not cover the package.
- Test: `packages/agent-app/tests/check-licences-1310.test.ts::a copyleft production package fails the licence check until the allowlist records a reason for it`
- Environment: Node test runner; in-memory lockfile objects; no install and no network.
- Known gaps: The check reads the `license` field npm records in the lockfile, which comes from each package's `package.json`; a package whose field is wrong is not caught. Vendored code under `packages/agent-app/vendor` and bundled extensions are not in the lockfile and are not checked.
- Evidence: UNVERIFIED

<a id="mus-spec-18-1310b"></a>
#### MUS-SPEC-18-1310B: A permissive choice passes, dev-only packages are skipped, and a missing licence only warns

- Precondition: Licence fields that offer a permissive choice, weak copyleft, SSPL and OSL, a legacy licence array, none at all, and "SEE LICENSE IN"; a lockfile with a dual-licensed package, a dev-only GPL package, an optional GPL package and one with no licence.
- Action: Classify each licence and run the check on the lockfile.
- Expected result: "(MIT OR GPL-3.0-or-later)", "(MIT OR EUPL-1.1+)", "MIT/X11" and a legacy MIT-or-GPL array are acceptable. "EPL-2.0 OR GPL-3.0-or-later" is weak copyleft (a warning). SSPL-1.0 and OSL-3.0 are copyleft. A missing or "SEE LICENSE IN" licence is unknown. The check fails only on the optional GPL package (it still ships), skips the dev-only one, and warns about the package with no licence.
- Test: `packages/agent-app/tests/check-licences-1310.test.ts::a dual licence with a permissive option passes, dev-only packages are skipped, and a missing licence only warns`
- Environment: Node test runner; in-memory lockfile objects; no install and no network.
- Known gaps: Only the listed copyleft families fail (AGPL, GPL, LGPL, SSPL, EUPL, OSL); MPL, EPL and CDDL only warn. Licence ids are matched by prefix, not against the full SPDX list.
- Evidence: UNVERIFIED

<a id="mus-spec-18-1310c"></a>
#### MUS-SPEC-18-1310C: The shipped lockfiles pass the licence check

- Precondition: The repository's `packages/agent-app/package-lock.json` and `packages/server/package-lock.json` as committed.
- Action: Run `node scripts/check-licences.mjs`, as the CI workflow's Copyleft licences step does.
- Expected result: It reads both lockfiles, prints its counts and "check-licences: OK", and exits 0.
- Test: `packages/agent-app/tests/check-licences-1310.test.ts::the shipped desktop app and Muster Server lockfiles pass the copyleft licence check`
- Environment: Node test runner; reads the committed lockfiles; no install and no network.
- Known gaps: The IDE extension (pnpm workspace) is not checked. A dependency change that adds a copyleft package makes this test and the CI step fail until the package is replaced or allowlisted.
- Evidence: UNVERIFIED

### CI and the automatic release (#1219)

These cases read the workflow files and run the workflows' own shell steps against a stand-in `gh`. They do not run GitHub Actions.

<a id="mus-spec-18-1219a"></a>
#### MUS-SPEC-18-1219A: the automatic release starts once every required CI workflow finished green, from any run that sees it

- Precondition: A push to main whose app version has no `agent-v` tag yet. The three required workflows ("Muster Agent CI", "Muster Agent Windows & Linux", "CI") finish at different times, and each one's completion starts the auto-release workflow. GitHub keeps one pending run per concurrency group and a newly queued run cancels the older pending one, so the run for the workflow that finished last can be cancelled when completions arrive out of order.
- Action: Run the auto-release plan step for each completion: while one workflow is still running, after one failed, when one never ran, when the version is already tagged, when main has moved on, when all three finished green (once for the run that finished last and once for an earlier one), and after a green or a failed manual re-run.
- Expected result: Any run that finds all three green on the main tip sets `release=true` and the tag, whether or not its own workflow finished last; the newest push or manual run of each workflow is the one that counts. Every other case sets `release=false` and says why. One concurrency group per commit holds the decision and the whole release, and it never cancels a run in progress, so a later run for the commit waits and then finds the tag. The called release workflow's own group is named by tag and differs from it, and no job sets its own group.
- Test: `packages/agent-app/tests/ci-workflows-1219.test.ts::the automatic release starts once every required CI workflow finished green, from any run that sees it`
- Environment: Node test runner; bash and jq; a stand-in `gh` that answers from fixtures. No GitHub Actions run.
- Known gaps: GitHub's own `workflow_run` delivery and concurrency queue are not exercised; the test checks the groups' names and that neither cancels.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/ci-workflows-1219.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 97e53fc8a7d11a1063e0a68733a9b06ea6af3520

<a id="mus-spec-18-1219b"></a>
#### MUS-SPEC-18-1219B: the release gate waits longer than CI takes and the tag and publish steps can run twice

- Precondition: The release workflow's gate and publish jobs.
- Action: Read the gate's wait and the job limit. Run the publish job's tag step when the tag is missing, when it already points at the commit, and when it points at another commit.
- Expected result: The gate waits up to 60 minutes for running checks and its job limit is longer than that wait; the timeout message uses the same number. A missing tag is created at the commit; a tag already at the commit is kept and the step succeeds; a tag at another commit stops the release with an error. The publish step overwrites files of the same name, so publishing again does not fail.
- Test: `packages/agent-app/tests/ci-workflows-1219.test.ts::the release gate waits longer than CI takes and the tag and publish steps can run twice`
- Environment: Node test runner; bash; a stand-in `gh` that answers from fixtures.
- Known gaps: The real GitHub release upload is not run.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/ci-workflows-1219.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 97e53fc8a7d11a1063e0a68733a9b06ea6af3520

<a id="mus-spec-18-1219c"></a>
#### MUS-SPEC-18-1219C: Windows CI packages exactly what the release packages

- Precondition: The Windows & Linux CI workflow and the release workflow.
- Action: Read both workflows' Windows packaging steps.
- Expected result: Both build only the NSIS installer with electron-builder (`-c.win.target=nsis`). Both make the portable zip with `scripts/ci-windows-portable-zip.sh`, which zips `win-unpacked` with 7-Zip at normal compression (`-mx=5`) under the release file name. Neither runs electron-builder's zip target.
- Test: `packages/agent-app/tests/ci-workflows-1219.test.ts::Windows CI packages exactly what the release packages`
- Environment: Node test runner, no network.
- Known gaps: The packaging itself runs only on the Windows runner in CI.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/ci-workflows-1219.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 97e53fc8a7d11a1063e0a68733a9b06ea6af3520

<a id="mus-spec-18-1219d"></a>
#### MUS-SPEC-18-1219D: the macOS unit tests run in three shards and every test file runs exactly once

- Precondition: The macOS job of "Muster Agent CI" and the app's `test` and `test:shard` scripts.
- Action: Read the job's matrix and steps. Run the `test:shard` command line for each shard over a folder of small test files.
- Expected result: The job runs on shards 1 to 3 and passes `<shard>/<total>` to `npm run test:shard`. `test:shard` is the `test` command with `--test-shard` placed before `--test`, so the same files are split. Across the shards every file runs exactly once. The spec, typecheck and router checks run only on shard 1. verify still needs `macos-tests`, so a failed or cancelled shard fails it.
- Test: `packages/agent-app/tests/ci-workflows-1219.test.ts::the macOS unit tests run in three shards and every test file runs exactly once`
- Environment: Node test runner; small generated test files in a temporary folder.
- Known gaps: How long each shard takes depends on which files land on it; the split is by file order, not by measured time.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/ci-workflows-1219.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 97e53fc8a7d11a1063e0a68733a9b06ea6af3520

<a id="mus-spec-18-1219e"></a>
#### MUS-SPEC-18-1219E: every job that installs the app caches its downloads

- Precondition: Every workflow job that runs `npm ci` for the app.
- Action: Read the jobs' setup and cache steps.
- Expected result: Each job either skips the Electron download or restores a cache of the Electron download keyed on the OS, CPU and the Electron version from the lockfile. Jobs that run electron-builder use a separate cache that is also keyed on the locked electron-builder version, so its downloads are kept too. The npm cache of each job covers every lockfile it installs.
- Test: `packages/agent-app/tests/ci-workflows-1219.test.ts::every job that installs the app caches its downloads`
- Environment: Node test runner, no network.
- Known gaps: Cache hits are only visible in CI logs. Homebrew is no longer used once the server release job installs PostgreSQL without it (#1134).
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/ci-workflows-1219.test.ts (macOS 27.3.1); exit 0; 5 passed, 0 failed, 0 skipped; commit 97e53fc8a7d11a1063e0a68733a9b06ea6af3520
