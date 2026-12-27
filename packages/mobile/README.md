# Muster mobile app

See and steer the agents on your own computer from a phone (#326). Expo SDK 58, React Native 0.88, Expo Router. The design,
phases and threat model are in [docs/mobile/DESIGN.md](../../docs/mobile/DESIGN.md); acceptance cases in
[docs/spec/clauses/23-mobile.md](../../docs/spec/clauses/23-mobile.md).

The phone link (protocol, Noise handshake, encrypted channel, client) is shared with the desktop app and lives in
`packages/agent-app/src/shared/mobile`; `src/shared.ts` is the app's one import point for it.

```sh
pnpm install --ignore-workspace   # standalone project, its own lockfile
pnpm typecheck
pnpm test                         # jest-expo in Node: screens and crypto interop; no simulator
```

Phase 1 is tested in Node only. Next steps for real devices: EAS build profiles (development, preview, production), a
development build on a physical iPhone and Android phone paired through `packages/relay` (`npm start` there, then set its
address in Settings › Integrations › Phone on the computer), then TestFlight and Play internal testing.

## Test on an Android phone with the APK

CI builds a testing APK (release build signed with the debug keystore; not a store build) in the
[Mobile Android APK](../../.github/workflows/mobile-android-apk.yml) workflow, on pull requests that touch this package and
on demand (Actions › Mobile Android APK › Run workflow). Download the `muster-<sha>.apk` artifact from the run and install
it on the phone (allow installs from your browser or file manager, or `adb install -r muster-<sha>.apk`).

The phone needs a relay it can reach over `wss://`. To test from anywhere with a free tunnel (no account needed):

```sh
cd packages/relay && npm start                       # ws://127.0.0.1:7480, loopback only
cloudflared tunnel --url http://localhost:7480       # prints https://<random>.trycloudflare.com
```

1. On the computer, open Muster Agent › Settings › General and enable Mobile companion. Open Settings › Phone and set the relay address to the tunnel's address with
   `wss://` in place of `https://` (for example `wss://<random>.trycloudflare.com`).
2. Press Pair a phone. In the app, scan the QR (or paste its link). The QR carries the relay address, so the app needs no
   relay setting of its own.
3. Both screens show a 6-digit check code. If they match, press Add phone on the computer.
4. The phone is read-only at first; switch it to Can act on the computer to send, steer or answer from it.

The quick tunnel's address changes each time `cloudflared` starts; set the new one in Settings and pair again.


## Organisation workspaces (#1100)

On first launch choose **Sign in to your organisation**. Existing personal profiles can open it from Settings or the pairing screen. Enter your company's HTTPS Frappe site. Register a public mobile OAuth client with the exact redirect `muster://enterprise/callback` and expose it as `mobile_client_id` in the site's Muster discovery response. The system browser handles consent. A native build with the Muster scheme is required for the callback.

The mobile session keeps credentials in memory. Closing the process requires signing in again. Sign out clears company data on the phone and requests revocation of both tokens. Personal computers, hosted sessions and offline history stay separate. The gear adjusts spacing for this account and site on this phone. Frappe manages workspace membership, tools and reviewer access.

Run `pnpm test enterprise.test.tsx` for the browser and Frappe contract fixtures. On a development build, verify both themes, cancellation, browser return, denied access, foreground refresh and sign-out before switching to another site with the same workspace name. Verify that a personal pairing still opens after returning to individual work.

Open **My connections** to see the personal services your workspace allows. Gmail and Google Drive searches are private. GitHub searches issues and pull requests in the assigned repository. Autodesk Docs finds AutoCAD drawings (.dwg) in the assigned project folder. Both searches are read-only. Sign in to the same Frappe account in your phone’s default browser before choosing Connect. Complete consent there, then return to Muster and refresh. Searches run only when you tap Search. Switching away clears the query and results. If a provider does not confirm revocation, remove the app’s access in your account with that provider.

When your workspace allows documents, open a purchase order and choose an order, handover or site schedule. Completed drafts open next to chat on a tablet or in a sheet on a phone. Tap the attachment in an earlier agent reply to reopen it. Exporting PDF, Word, Excel or PowerPoint opens the native share sheet and removes the temporary file afterward. Frappe records open in the same viewer with no export actions. These features need a native build with Expo Sharing.

Your administrator chooses the workspace agent’s name, portrait and introduction. When private annotations are enabled, open a document and add a note to the whole file, a PDF page, an Excel row or a PowerPoint slide. The note stays with that revision and only you can read or delete it. Exported files, team messages and shared memory never include your notes.

Open **Inbox** for project notifications, assignments and private agent updates. Pull down to refresh. The inbox also checks for updates when the app returns to the foreground and every 30 seconds while active. Read status applies only to your Muster inbox.

Use **Drafts** to create private letters, minutes, reports and unsent emails. Save a version before opening history or exporting PDF or Word. Existing worksheets and slide decks can be viewed and exported from the phone. Use the desktop app to edit their cells and slides. When your workspace enables drawings, open a record’s PDF attachments in the phone’s viewer.
