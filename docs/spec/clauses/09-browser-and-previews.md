# MUS-SPEC-09: Browser and previews

A chat can open web pages and local app previews in a browser tab inside Muster, and the agent can use that browser.

What the user can do:
- open a URL or a local dev server in a browser tab, with back, forward, reload and dev tools;
- let the agent read, click and type in the page, and pick an element to point the agent at;
- keep sign-ins per workspace, and see the page picture-in-picture while working elsewhere.
- fill a sign-in form from their own 1Password; agents never see the password.

Boundaries:
- Each workspace has its own browser storage; one workspace's sign-in does not leak to another.
- A page that hangs does not freeze the app.

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-09-1108A](09-browser-and-previews.md#mus-spec-09-1108a) | Only the final position is persisted. Cancellation restores the previous size. | [`resize follows the pointer without storing intermediate positions and supports cancel and precise movement`](../../../packages/agent-app/tests/pip-placement-dom.tsx) |
| [MUS-SPEC-09-1315A](09-browser-and-previews.md#mus-spec-09-1315a) | Three apps are sending frames during a drag; every frame changes which card is in front. The stack follows all 120 moves within 2px and stays where it is released. | [`with three apps sending frames during a drag the preview follows every move and stays where it is dropped`](../../../packages/agent-app/tests/pip-drag-1315.browser.tsx) |
| [MUS-SPEC-09-1315B](09-browser-and-previews.md#mus-spec-09-1315b) | With one app the stack follows all 120 moves within 2px, is placed at the release point and does not move when later frames arrive. | [`with one app sending frames the dragged preview follows every move and stays where it is dropped`](../../../packages/agent-app/tests/pip-drag-1315.browser.tsx) |
| [MUS-SPEC-09-1315C](09-browser-and-previews.md#mus-spec-09-1315c) | Frames that change the front card leave the card elements in place. A drag follows the pointer until Escape, which puts the stack back where the drag began. | [`frames from other apps never move the card elements, and Escape is the only key that ends a drag early`](../../../packages/agent-app/tests/pip-drag-1315.browser.tsx) |
| [MUS-SPEC-09-1315D](09-browser-and-previews.md#mus-spec-09-1315d) | A click on a back card raises it without moving the stack; a click on the front card opens its sidebar tab. | [`a click without a drag still raises a back card and opens the front one`](../../../packages/agent-app/tests/pip-drag-1315.browser.tsx) |
| [MUS-SPEC-09-1060A](09-browser-and-previews.md#mus-spec-09-1060a) | Browser identity stays bound to the agent across both entry points. | [`named agents reuse only their own signed-in browser across renames and shared work folders`](../../../packages/agent-app/tests/agent-browser-pane.test.ts) |
| [MUS-SPEC-09-1000A](09-browser-and-previews.md#mus-spec-09-1000a) | A blank page omits the raw page title. One button reveals page tools without navigating. | [`blank browser keeps secondary tools behind one disclosure`](../../../packages/agent-app/tests/browser-components.tsx) |
| [MUS-SPEC-09-942A](09-browser-and-previews.md#mus-spec-09-942a) | The address and page tools fit a narrow pane. | [`browser controls reflow without losing the website address`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-09-611A](09-browser-and-previews.md#mus-spec-09-611a) | A newly opened browser tab's view is given a white background colour. | [`web pages use a white background independent of the app theme`](../../../packages/agent-app/tests/browser-workspace.test.ts) |
| [MUS-SPEC-09-629A](09-browser-and-previews.md#mus-spec-09-629a) | With a live browser preview card on screen, either the card clears the transcript text or the conversation pane has a reserve on that side; a reserve exists only when the card would otherwise cover text. | [`the visible browser preview never covers transcript text`](../../../packages/agent-app/tests/pip-components.tsx) |
| [MUS-SPEC-09-629B](09-browser-and-previews.md#mus-spec-09-629b) | When a card overlaps the text column, the calculated reserve makes the text end one gap short of the card, in a wide pane and in a pane narrower than the column. | [`the smallest reserve that clears the card: the text ends at the card minus the gap`](../../../packages/agent-app/tests/pip-reserve.test.ts) |
| [MUS-SPEC-09-972B](09-browser-and-previews.md#mus-spec-09-972b) | Live work follows the reader. | [`the browser follows the reader out of the reply and returns inline on scroll back`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-09-975A](09-browser-and-previews.md#mus-spec-09-975a) | Browser input automatically yields and resumes. | [`local browser input defers the next agent action until idle without releasing a manual pause`](../../../packages/agent-app/tests/agent-browser-pane.test.ts) |
| [MUS-SPEC-09-980A](09-browser-and-previews.md#mus-spec-09-980a) | Free placement across the workspace. | [`a manually dragged preview stays at the release point beyond the chat column`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-09-972A](09-browser-and-previews.md#mus-spec-09-972a) | Minimize the current session without cropping its frame. | [`minimizing the agent browser keeps the complete live frame and reopens the same tab`](../../../packages/agent-app/tests/finishing-919.browser.tsx) |
| [MUS-SPEC-09-637A](09-browser-and-previews.md#mus-spec-09-637a) | At 1180px with the sidebar and a tall summary visible, the transcript viewport sits below the preview rather than shrinking below 440px; widening restores its height. | [`a narrow window keeps the transcript below the preview without squeezing its text`](../../../packages/agent-app/tests/pip-components.tsx) |
| [MUS-SPEC-09-465A](09-browser-and-previews.md#mus-spec-09-465a) | Taking a picture of a frozen tab wakes it first; a tab whose page was dropped to save memory is recreated; an unknown tab gives nothing. | [`frame() on a frozen tab thaws it and on a discarded tab recreates it`](../../../packages/agent-app/tests/browser-workspace-memory.test.ts) |
| [MUS-SPEC-09-465B](09-browser-and-previews.md#mus-spec-09-465b) | A tab an agent tool is using is not frozen when the panel closes and is not discarded to make room; once the agent is done it can be frozen and discarded again. | [`a tab an agent tool is using is neither frozen nor discarded by the memory paths`](../../../packages/agent-app/tests/browser-workspace-memory.test.ts) |
| [MUS-SPEC-09-465C](09-browser-and-previews.md#mus-spec-09-465c) | A lost connection retries read-only browser tools with backoff, never repeats a click, retries a refused connection for any tool, and gives up after three retries. | [`MCP server: connection resets retry read-only tools with backoff but never repeat a click`](../../../packages/agent-app/tests/browser-route-matrix.test.ts) |
| [MUS-SPEC-09-465D](09-browser-and-previews.md#mus-spec-09-465d) | The idle sweep leaves a tab an agent tool just used awake for three minutes, then freezes it. | [`agent use thaws a hidden page; the sweeper refreezes it once idle`](../../../packages/agent-app/tests/browser-freeze.test.ts) |
| [MUS-SPEC-09-564A](09-browser-and-previews.md#mus-spec-09-564a) | A download name with a right-to-left override keeps its real .exe extension and holds no direction control characters. | [`a downloaded file name cannot use text-direction controls to disguise its extension`](../../../packages/agent-app/tests/browser-download-name.test.ts) |
| [MUS-SPEC-09-721A](09-browser-and-previews.md#mus-spec-09-721a) | When an agent clicks a button in a watched tab, an orange cursor glides there first and the click lands under its tip. | [`the agent cursor glides to a button and the press lands under it`](../../../packages/agent-app/tests/agent-cursor.test.ts) |
| [MUS-SPEC-09-721B](09-browser-and-previews.md#mus-spec-09-721b) | Typing shows a ring around the field; after 1.6 s of quiet the cursor fades out and comes back from the same spot. | [`typing rings the field, and the cursor fades once the agent goes quiet, then returns where it was`](../../../packages/agent-app/tests/agent-cursor.test.ts) |
| [MUS-SPEC-09-721C](09-browser-and-previews.md#mus-spec-09-721c) | Screenshots the agent takes never include the cursor, and a tab nobody can see gets no cursor at all. | [`the model never sees its own cursor, and a page nobody watches pays nothing`](../../../packages/agent-app/tests/agent-cursor.test.ts) |
| [MUS-SPEC-09-721D](09-browser-and-previews.md#mus-spec-09-721d) | With Reduce motion on, the cursor moves to each target instantly. | [`with Reduce motion on, the cursor jumps instead of gliding`](../../../packages/agent-app/tests/agent-cursor.test.ts) |
| [MUS-SPEC-09-843A](09-browser-and-previews.md#mus-spec-09-843a) | The key menu lists only the 1Password logins saved for the page's site (subdomains included; other sites, look-alike hosts and an https login on an http page excluded), with title and username but no password. | [`the key menu offers only logins saved for this site, never their passwords`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-843B](09-browser-and-previews.md#mus-spec-09-843b) | Choosing a login fills its username and password into the page's sign-in form with real input events; `op` is run as `item get <id> --vault <vault> --format json` and an invalid id never runs it. | [`choosing a login fills the sign-in form from 1Password`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-843C](09-browser-and-previews.md#mus-spec-09-843c) | After a fill, the agent's snapshot, typing result and screenshot never reveal the password, even when the page switches the field to plain text or the field has no label. | [`after a fill the agent never reads the password: snapshot, typing and screenshot stay masked`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-843D](09-browser-and-previews.md#mus-spec-09-843d) | A login saved for another site, a page that navigated away while 1Password was asked, and a page with no sign-in form are refused and nothing is typed. | [`a fill is refused when the login is for another site or the page changed meanwhile`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-843E](09-browser-and-previews.md#mus-spec-09-843e) | A fill emits and returns no password, keeps no page form state in the tab's saved history, writes nothing containing it to disk, and no agent browser tool can trigger it. | [`a fill leaves no password in events, saved history, files or agent tools`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-843F](09-browser-and-previews.md#mus-spec-09-843f) | The browser toolbar's key button lists matching logins and choosing one asks main to fill it; without the 1Password CLI it says so. | [`the key button lists matching logins and fills the chosen one`](../../../packages/agent-app/tests/browser-passwords-843-dom.tsx) |
| [MUS-SPEC-09-843G](09-browser-and-previews.md#mus-spec-09-843g) | A value is typed only into the field focused for it: when the page moves focus to another field before the value lands, nothing is typed there, the fill stops and says the page changed during the fill. | [`a value is typed only into the field focused for it; focus moved by the page stops the fill`](../../../packages/agent-app/tests/browser-passwords-843.test.ts) |
| [MUS-SPEC-09-147A](09-browser-and-previews.md#mus-spec-09-147a) | Forwarding a host port returns a `http://127.0.0.1:<port>` URL that reaches the host’s server, is listed, and stops working once closed. | [`a port on the SSH host opens on 127.0.0.1 through a forward`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-09-911A](09-browser-and-previews.md#mus-spec-09-911a) | The key equals the independently computed key; both values decrypt to their plaintext; a value copied onto another host’s row, a wrong key, an unknown scheme and a truncated value all return nothing instead of a guess. | [`Chrome’s cookie encryption is read with the key derived from the Keychain password, and a value for another host or key is refused`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911B](09-browser-and-previews.md#mus-spec-09-911b) | Only the domain cookie, the host-only cookie and the session cookie come back; the domain cookie carries its domain and a Lax rule, the host-only cookie carries none, the session cookie has no expiry; four rows are counted as skipped and one of them as undecryptable. Chrome’s own file is byte-for-byte unchanged and the private copy is removed again. | [`a Chrome cookie file is read from a private copy, becomes cookies for the host they were set for, and what cannot be used is counted`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911C](09-browser-and-previews.md#mus-spec-09-911c) | A host with a path, port, space, control character, stray `;` or leading `-` is refused; a name with a space, `;`, `=` or a line break is refused; a value containing `;` is refused; the host is lower-cased; a dot host gives a domain cookie and a plain host a host-only one; a path without a slash becomes `/`. | [`a cookie is only ever set for the host it belongs to, and a row with a hostile host or name is dropped`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911D](09-browser-and-previews.md#mus-spec-09-911d) | Profiles list in Chrome’s order with their names and addresses; each copy asks the Keychain once; the Personal store holds only the Personal values and the Work store only the Work values; no other store is touched; the status afterwards says how many sites and cookies each copy holds. | [`each Chrome profile is copied into its own store, so two accounts on one site never share a cookie jar`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911E](09-browser-and-previews.md#mus-spec-09-911e) | The Jira host goes to Work and another Jira host to nothing; a Google subdomain goes to the first store on a tie and lists both; the analytics cookie is not a sign-in; a file URL and nonsense go nowhere; after a use the last store wins for that site only and still wins after a restart; the saved index holds host names and counts and no cookie value. | [`a page opens in the store that holds a sign-in for it, the last one used wins when two fit, and only host names are kept`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911F](09-browser-and-previews.md#mus-spec-09-911f) | A refusal rejects with the “choose Allow” message and no store is touched and nothing is recorded; a missing profile says it is no longer on this computer; a system without support says so; the Keychain is run as `/usr/bin/security` with the exact argument list and no shell, the trailing newline is trimmed, a missing item, an empty answer, a refusal and a timeout each get their own message; only macOS has a Chrome folder. | [`when macOS does not allow the key to be read nothing is copied and the person is told what to do`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911G](09-browser-and-previews.md#mus-spec-09-911g) | Default and Profile 2 are listed with their names and the address when there is one; the profile with no cookie file and the climbing name are left out; a missing folder lists nothing; ids contain only letters, digits and `-`, are capped in length and are valid Muster browser profile ids. | [`Chrome profiles are listed from Local State with their names, and a folder with no cookie file or an odd name is left out`](../../../packages/agent-app/tests/chrome-signins-911.test.ts) |
| [MUS-SPEC-09-911H](09-browser-and-previews.md#mus-spec-09-911h) | Each profile is a row with its name, address and what was copied (“Not copied” or sites and when); choosing Copy sends `browser.importSignins` for that profile only; the screen then says how many sign-ins were copied from it and the row shows the sites copied. | [`Settings lists each Chrome profile and copies its sign-ins on request, then says what was copied`](../../../packages/agent-app/tests/chrome-signins-911-settings-dom.tsx) |
| [MUS-SPEC-09-911I](09-browser-and-previews.md#mus-spec-09-911i) | The screen shows the refusal in plain words without the internal command prefix; the row stays “Not copied”; the next attempt clears the error and shows the summary. | [`when macOS refuses the key the screen shows its words and the row stays as it was`](../../../packages/agent-app/tests/chrome-signins-911-settings-dom.tsx) |
| [MUS-SPEC-09-911J](09-browser-and-previews.md#mus-spec-09-911j) | Remove shows “Removing…” while pending and sends `browser.clearData` for that profile’s own store only and the other row is unchanged; where copying is unavailable the group says why instead of listing rows; the Integrations section’s search keywords include Chrome, so Settings search finds it. | [`Remove clears only that profile’s store, and a computer without Chrome sign-ins says why`](../../../packages/agent-app/tests/chrome-signins-911-settings-dom.tsx) |
| [MUS-SPEC-09-911K](09-browser-and-previews.md#mus-spec-09-911k) | The Jira page is opened once, in the Work store, never first in the usual store, and main is asked once with only the address; the toolbar says “Chrome · Work” and the store is remembered for the tab; the news page opens in the usual store; the blank tab asks main nothing. | [`a tab opens in the Chrome profile that holds a sign-in for its page, and in its usual store when none does`](../../../packages/agent-app/tests/chrome-signins-911-tab-dom.tsx) |
| [MUS-SPEC-09-911L](09-browser-and-previews.md#mus-spec-09-911l) | The Jira address is opened in the Work store (the blank page in the first store is let go) rather than navigated in the wrong store; the second address in that tab is navigated in place and main is not asked again. The unknown address is navigated in the usual store, and the Google address typed after it is navigated in place too: a tab already showing a page is never moved. | [`the first address typed into a blank tab picks the store, and a tab already showing a page keeps its own`](../../../packages/agent-app/tests/chrome-signins-911-tab-dom.tsx) |
| [MUS-SPEC-09-911M](09-browser-and-previews.md#mus-spec-09-911m) | The menu lists each copied Chrome profile as “Chrome · <name>” with “Copied from Chrome” and leaves out the profile that was not copied; choosing Work moves the tab there and tells main the pick for that site so it wins next time; the pick is kept across a reload. The second tab opens in the store the person chose and main is not asked. | [`the profile menu offers the copied stores, and a store the person picked is never replaced and is remembered for the site`](../../../packages/agent-app/tests/chrome-signins-911-tab-dom.tsx) |
| [MUS-SPEC-09-911N](09-browser-and-previews.md#mus-spec-09-911n) | The Jira page still opens, in the usual store; the file address opens in the usual store and is never sent to main; the local address opens in the usual store. | [`when main cannot say which store fits, or the page is not a website, the tab opens where it would have`](../../../packages/agent-app/tests/chrome-signins-911-tab-dom.tsx) |
| [MUS-SPEC-09-975B](09-browser-and-previews.md#mus-spec-09-975b) | Terminal links use the originating chat and approved forwards only. | [`terminal links stay in their source chat`](../../../packages/agent-app/tests/processes-components.tsx) |
| [MUS-SPEC-09-1228A](09-browser-and-previews.md#mus-spec-09-1228a) | Every form-changing tool (click, type, select, fill form, check, file upload, dialog, drag) is listed at every access level in the same order; each refused call returns one message that names the cause (Plan/Ask mode or Read-only access) and the fix (switch to Agent mode with Workspace access); a refused HTTP call never reaches the browser while a snapshot still does; the instructions for codex, claude and native routes say the same and name the form tools. | [`a Plan, Ask or read-only chat still lists every form tool and a blocked call says why and how to fix it`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1228B](09-browser-and-previews.md#mus-spec-09-1228b) | All eight values are in the page, and the controlled input was told once through its input event; the call names the number filled; a bad field is reported by name while the others still go in and the call is an error; more than 40 fields is refused; checking sets the state asked for and never toggles. | [`browser_fill_form fills text, checkbox, radio, select, date, range, rich-text and controlled inputs in one call`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1228C](09-browser-and-previews.md#mus-spec-09-1228c) | A date value is set because characters cannot be typed into it; clearing a rich-text editor tells the page; the password and the secret value never appear in the action text or the result, while the page did receive them. | [`browser_type reaches date and range inputs and rich-text editors, and passwords stay masked everywhere`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1228D](09-browser-and-previews.md#mus-spec-09-1228d) | Only the PDF loads, with its name and type; every other request is refused and the outside file’s contents appear nowhere; the file reaches the input with a change event; a chat with no workspace folder cannot upload. | [`file upload puts only files from the chat workspace into a file input`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1228E](09-browser-and-previews.md#mus-spec-09-1228e) | Dialogs are answered in the page itself and the native ones never open; accept returns true and the prompt text, dismiss returns false and null; status lists each question without changing the policy; an unknown action is an error. | [`browser_handle_dialog answers alert, confirm and prompt the page raises, and reports what it saw`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1228F](09-browser-and-previews.md#mus-spec-09-1228f) | The page receives a move, a press, several moves and a release, in that order; a missing target is an error. | [`browser_drag presses on one element, moves, and releases on another with trusted input`](../../../packages/agent-app/tests/browser-form-writing.test.ts) |
| [MUS-SPEC-09-1245A](09-browser-and-previews.md#mus-spec-09-1245a) | The spot and width are read back for this window only; a bad record is ignored and the preview starts inline. Nothing snaps the view back or moves it. | [`a placed preview is kept for this window across a reload, and a bad record is ignored`](../../../packages/agent-app/tests/pip-layout.test.ts) |
| [MUS-SPEC-09-1245B](09-browser-and-previews.md#mus-spec-09-1245b) | The top-left stays put, the width stays within 200–640px and inside the window, and the aspect ratio is kept. | [`resizing keeps the top-left where it is, stays within the width limits and inside the window`](../../../packages/agent-app/tests/pip-layout.test.ts) |
| [MUS-SPEC-09-1245C](09-browser-and-previews.md#mus-spec-09-1245c) | The view is placed at the saved spot and width without moving, and it does not snap to its inline position. | [`a preview parked by the user is back in the same spot and size after the window reloads, and stays there`](../../../packages/agent-app/tests/pip-placement-dom.tsx) |
| [MUS-SPEC-09-1245D](09-browser-and-previews.md#mus-spec-09-1245d) | The handle is a labelled slider; each key changes the width by 16px (64px with Shift) within the limits, and the new width is saved. | [`a placed preview has a resize handle: the arrow keys widen and narrow it within limits, and the size is kept`](../../../packages/agent-app/tests/pip-placement-dom.tsx) |
| [MUS-SPEC-09-1245E](09-browser-and-previews.md#mus-spec-09-1245e) | The saved placement is cleared and the handle is gone. | [`returning the preview to the chat forgets the kept spot`](../../../packages/agent-app/tests/pip-placement-dom.tsx) |

### Page background

<a id="mus-spec-09-611a"></a>
#### MUS-SPEC-09-611A: Web pages sit on white, not on the app's dark colour

- Precondition: The browser workspace is set up with a fake window and fake page views. Nothing has been opened yet.
- Action: Open a browser tab on a web page.
- Expected result: The page view is given the background colour white (`#ffffff`), whatever the app theme is. A page that sets no background of its own therefore shows white, not the app's dark colour.
- Test: `packages/agent-app/tests/browser-workspace.test.ts::web pages use a white background independent of the app theme`
- Environment: Node test runner; fake window, view and session objects; no Electron and no network.
- Known gaps: The page view is a fake that records the colour it was given. The test does not render a real page, so it shows the colour is set, not that a real page looks white.
- Evidence: UNVERIFIED

### The preview card and the transcript

<a id="mus-spec-09-629a"></a>
#### MUS-SPEC-09-629A: The browser preview does not cover transcript text

- Precondition: A chat has two live browser sessions, so two preview cards show in the corner. The conversation pane is 1000px wide and its text column is 804px, centred.
- Action: Render the app with the preview cards visible.
- Expected result: Either the cards sit clear of the transcript text, or the conversation pane has been given a reserve on the card's side. Space is reserved only when the card would cover text.
- Test: `packages/agent-app/tests/pip-components.tsx::the visible browser preview never covers transcript text`
- Environment: DOM suite (`linkedom`); the native browser views are stubbed and layout sizes are faked, so no real window is used.
- Known gaps: Sizes come from a fake layout, not a real one, so it does not show the look on screen. It checks one pane width and one card size; other sizes are covered only by the calculation test in MUS-SPEC-09-629B.
- Evidence: UNVERIFIED

<a id="mus-spec-09-629b"></a>
#### MUS-SPEC-09-629B: The reserve is the smallest that clears the card

- Precondition: A pane width, a text column width, a window width and a card position and size, once for a wide pane and once for a pane narrower than the column.
- Action: Ask for the reserve for a card that overlaps the text column on the right.
- Expected result: A reserve is returned, and with it the text ends within 1px of one gap short of the card in both panes.
- Test: `packages/agent-app/tests/pip-reserve.test.ts::the smallest reserve that clears the card: the text ends at the card minus the gap`
- Environment: Node test runner; no window or network.
- Known gaps: A unit test of the pure calculation. The other tests in the file cover the no-reserve, left-side and 440px cases, but only this one is linked. MUS-SPEC-09-629A links the screen-level check.
- Evidence: UNVERIFIED

<a id="mus-spec-09-637a"></a>
#### MUS-SPEC-09-637A: Narrow windows keep the transcript clear of the preview

- Precondition: A running chat has two browser previews, an open sidebar and a tall summary card in a window 1180px wide. Clearing the preview horizontally would leave less than 440px for the transcript.
- Action: Resize to that narrow window, hide and show the preview, then widen the window again.
- Expected result: The scrollable transcript viewport starts at least 8px below the entire preview stack, with no extra horizontal reserve. Hiding the preview or widening the window removes the vertical reserve.
- Test: `packages/agent-app/tests/pip-components.tsx::a narrow window keeps the transcript below the preview without squeezing its text`
- Environment: DOM suite (`linkedom`); fake layout dimensions, no Electron or network.
- Known gaps: Layout dimensions are faked. Separate narrow-window screenshots in both themes verify real browser layout.
- Evidence: local; ~/.muster-work/review/637/green-pip.txt; exit 0; 2 passed, 0 failed, 0 skipped; commit d84d030210ccc9ce29ea7a7398654a006ab5cee3

### The agent's tab survives a closed panel

<a id="mus-spec-09-465a"></a>
#### MUS-SPEC-09-465A: A picture of a frozen or discarded tab wakes or recreates it

- Precondition: A browser tab was hidden, so it is frozen. Other tabs are then opened and hidden until the live-page cap is reached and the first tab's page is discarded.
- Action: Ask for a frame of the frozen tab, then of the discarded tab, then of a tab that does not exist.
- Expected result: The frozen tab is thawed and returns a frame. The discarded tab is recreated and returns a frame. The unknown tab returns nothing.
- Test: `packages/agent-app/tests/browser-workspace-memory.test.ts::frame() on a frozen tab thaws it and on a discarded tab recreates it`
- Environment: Node test runner; a fake browser view and debugger; no Electron.
- Known gaps: Uses fake web contents, so it does not show a real page render.
- Evidence: UNVERIFIED

<a id="mus-spec-09-465b"></a>
#### MUS-SPEC-09-465B: A tab the agent is using is not frozen or discarded

- Precondition: An agent tool has opened a tab, and the user then closes the browser panel. The live-page cap is 2.
- Action: Open and hide more tabs, run the idle discard, then move the clock four minutes past the agent's last use and run the freeze and discard sweeps again.
- Expected result: Closing the panel does not freeze the agent's tab. It keeps its page while other tabs are discarded and while the idle sweep runs. After the agent is idle for the hold time, the tab is frozen and may be discarded.
- Test: `packages/agent-app/tests/browser-workspace-memory.test.ts::a tab an agent tool is using is neither frozen nor discarded by the memory paths`
- Environment: Node test runner; a fake browser view; no Electron.
- Known gaps: Uses fake web contents and a fake clock.
- Evidence: UNVERIFIED

<a id="mus-spec-09-465c"></a>
#### MUS-SPEC-09-465C: Browser tool calls retry safely after a lost connection

- Precondition: The browser tool server's connection fails: a reset on a read-only tool, a reset on a click, a refused connection on a click, and a refused connection on every try.
- Action: Call each through the retry wrapper.
- Expected result: The read-only tool succeeds on the third try. The click after a reset runs once and the error is passed on, so it is never doubled. The click after a refused connection is retried and succeeds on the third try. A call that is always refused is tried four times (the first call and three retries) and then fails.
- Test: `packages/agent-app/tests/browser-route-matrix.test.ts::MCP server: connection resets retry read-only tools with backoff but never repeat a click`
- Environment: Node test runner; a fake tool call, no network. The wait between tries is set to 1 ms.
- Known gaps: Does not use a real tool server.
- Evidence: UNVERIFIED

<a id="mus-spec-09-465d"></a>
#### MUS-SPEC-09-465D: The idle sweep waits three minutes after the agent's last use

- Precondition: A hidden tab was just driven by an agent tool and has been thawed.
- Action: Run the idle freeze sweep 15 seconds later, then again after three more minutes.
- Expected result: The first sweep freezes nothing. The second sweep freezes the tab.
- Test: `packages/agent-app/tests/browser-freeze.test.ts::agent use thaws a hidden page; the sweeper refreezes it once idle`
- Environment: Node test runner; a fake browser view and clock; no Electron.
- Known gaps: Uses fake web contents and a fake clock.
- Evidence: UNVERIFIED

### Downloads

<a id="mus-spec-09-564a"></a>
#### MUS-SPEC-09-564A: A downloaded file name has no hidden text-direction characters

- Precondition: A page offers a download whose name has a right-to-left override character in the middle, so `invoice` + override + `fdp.exe` would read as `invoiceexe.pdf`.
- Action: Work out the file name the in-app browser saves the download under.
- Expected result: The saved name holds no invisible text-direction characters and still ends in `.exe`. A name that starts with an override character and then reads `report.pdf` is saved as `report.pdf`.
- Test: `packages/agent-app/tests/browser-download-name.test.ts::a downloaded file name cannot use text-direction controls to disguise its extension`
- Environment: Node test runner; no network, no provider.
- Known gaps: Calls the name function used by the download handler, not a real download in the browser tab.
- Evidence: UNVERIFIED

### Agent cursor

<a id="mus-spec-09-721a"></a>
#### MUS-SPEC-09-721A: The agent cursor glides to the control and the press lands under it

- Precondition: An in-app browser tab is open and visible, showing a page with two buttons far apart.
- Action: The agent clicks the near button, then the far button.
- Expected result: An orange "Muster" cursor appears at the near button, then glides to the far button in 140–520 ms depending on distance, with a press ring on each click. Both clicks register on the page, and the cursor tip ends at the centre of the far button.
- Test: `packages/agent-app/tests/agent-cursor.test.ts::the agent cursor glides to a button and the press lands under it`
- Environment: Node test runner driving a real headless Chrome over the DevTools protocol; skipped locally when Chrome is not installed.
- Known gaps: Drives the cursor script in a plain Chrome page, not inside the Electron browser pane.
- Evidence: UNVERIFIED

<a id="mus-spec-09-721b"></a>
#### MUS-SPEC-09-721B: Typing rings the field; the cursor fades when the agent goes quiet

- Precondition: A watched tab shows a text field.
- Action: The agent types into the field, then does nothing for two seconds, then clicks again.
- Expected result: A halo ring circles the field while text goes in. After about 1.6 s idle the cursor fades to transparent over about half a second and stops catching anything. The next action brings it back from where it faded.
- Test: `packages/agent-app/tests/agent-cursor.test.ts::typing rings the field, and the cursor fades once the agent goes quiet, then returns where it was`
- Environment: Node test runner driving a real headless Chrome over the DevTools protocol; skipped locally when Chrome is not installed.
- Known gaps: Drives the cursor script in a plain Chrome page, not inside the Electron browser pane.
- Evidence: UNVERIFIED

<a id="mus-spec-09-721c"></a>
#### MUS-SPEC-09-721C: The model never sees its own cursor, and unwatched pages pay nothing

- Precondition: A watched tab with the cursor showing, and a second tab that is not on screen.
- Action: The agent takes a screenshot of the watched tab, then clicks in the hidden tab.
- Expected result: The screenshot has no cursor pixels, and the cursor reappears afterwards. The hidden tab never mounts a cursor element, and its click costs no extra time.
- Test: `packages/agent-app/tests/agent-cursor.test.ts::the model never sees its own cursor, and a page nobody watches pays nothing`
- Environment: Node test runner driving a real headless Chrome over the DevTools protocol; skipped locally when Chrome is not installed.
- Known gaps: Drives the cursor script in a plain Chrome page, not inside the Electron browser pane.
- Evidence: UNVERIFIED

<a id="mus-spec-09-721d"></a>
#### MUS-SPEC-09-721D: Reduce motion makes the cursor jump instead of glide

- Precondition: The system asks for reduced motion.
- Action: The agent clicks two buttons far apart.
- Expected result: The cursor jumps straight to each target with no glide, and the click still lands under it.
- Test: `packages/agent-app/tests/agent-cursor.test.ts::with Reduce motion on, the cursor jumps instead of gliding`
- Environment: Node test runner driving a real headless Chrome over the DevTools protocol; skipped locally when Chrome is not installed.
- Known gaps: Drives the cursor script in a plain Chrome page, not inside the Electron browser pane.
- Evidence: UNVERIFIED

### Passwords

<a id="mus-spec-09-843a"></a>
#### MUS-SPEC-09-843A: The key menu offers only logins saved for the site

- Precondition: A fake `op` CLI on disk returns four Login items: one for `example.test`, one for `accounts.example.test` with an `https` URL, one for `example.test.evil.invalid`, and one for `other.invalid`. No real password manager is used.
- Action: Ask for the logins for the page `app.example.test/login` over https, then for `example.test/login` over plain http.
- Expected result: The `https` page gets the `example.test` login (it covers subdomains) but not the look-alike or other sites; the `http` page gets no `https`-only login. Each entry carries id, vault, title and username only, and the whole reply contains no password. `op` was run as `item list --categories Login --format json`.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::the key menu offers only logins saved for this site, never their passwords`
- Environment: Node test runner; a fake `op` script that logs its arguments; no Electron, no network.
- Known gaps: Matching compares host names (with subdomains) and scheme; it does not use the public suffix list, so a login saved for a whole shared domain would match its subdomains. The real `op` JSON shape is reproduced from 1Password CLI 2 output, not recorded live.
- Evidence: UNVERIFIED

<a id="mus-spec-09-843b"></a>
#### MUS-SPEC-09-843B: Choosing a login fills the sign-in form

- Precondition: A real headless Chrome shows a test sign-in page with an email field, a password field and listeners that count input events. The fake `op` returns the chosen item with a username and a password.
- Action: Fill the `example.test` login into the page; separately, ask to fill an id that is not a 1Password item id.
- Expected result: The email and password fields hold the item's values and each got trusted input events. `op` was run as `item get <id> --vault <vault> --format json`. The malformed id is refused before `op` runs.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::choosing a login fills the sign-in form from 1Password`
- Environment: Node test runner driving real headless Chrome over the DevTools protocol (Electron's WebContents swapped for CDP); skipped locally when Chrome is not installed.
- Known gaps: Runs in a plain Chrome page, not the Electron pane; isolated worlds collapse to the main world over CDP. Logins inside cross-origin frames are not filled.
- Evidence: UNVERIFIED

<a id="mus-spec-09-843c"></a>
#### MUS-SPEC-09-843C: After a fill the agent never reads the password

- Precondition: The test page is filled as in MUS-SPEC-09-843B. It also has a "Show password" button that turns the field into plain text, and a second form whose password field has no label or placeholder.
- Action: The agent takes a snapshot, clicks Show password, snapshots again, types into the email field, and takes a screenshot.
- Expected result: No snapshot or tool reply contains the password (the filled field reads `••••••` even after it is shown as text, and an unlabeled password field is not named by its value). While the screenshot is taken the revealed field is drawn as dots, and it reads as text again afterwards.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::after a fill the agent never reads the password: snapshot, typing and screenshot stay masked`
- Environment: Node test runner driving real headless Chrome over the DevTools protocol; skipped locally when Chrome is not installed.
- Known gaps: The page itself can still read and log its own field; a page that copies the password into other text or the console is not masked. The live picture-in-picture the person watches is not masked (it never reaches the model).
- Evidence: UNVERIFIED

<a id="mus-spec-09-843d"></a>
#### MUS-SPEC-09-843D: A fill is refused for another site or a changed page

- Precondition: The fake `op` has a login saved for `other.invalid`. The browser page is `example.test/login` over https.
- Action: Fill the `other.invalid` login; then fill a matching login while the page navigates to `evil.invalid` during the `op` call; then fill a matching login on a page that moves to `evil.invalid` as soon as the username is typed; then fill on a page with no password or username field.
- Expected result: The first is refused as not saved for this site; the second is refused because the page changed and nothing is typed; the third types the username only, never the password, and is refused because the page changed; the fourth says no sign-in form was found. The password is never typed into a page of another origin.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::a fill is refused when the login is for another site or the page changed meanwhile`
- Environment: Node test runner; fake page contents that record typed text; fake `op` script.
- Known gaps: The page change check compares origins, so a single-page app that changes path keeps the fill.
- Evidence: UNVERIFIED

<a id="mus-spec-09-843e"></a>
#### MUS-SPEC-09-843E: A fill leaves no password anywhere but the page

- Precondition: A browser workspace with fake views opens `example.test/login` over https; its history entries carry page state. The fake `op` returns a login whose password is a unique marker.
- Action: Fill through the workspace, then read the emitted events, the fill reply, the tab's saved sessions, every file in the test's data folder and the agent browser tool list.
- Expected result: The marker appears only in the text typed into the page. Events and the reply hold no marker; the tab's saved history has no page state; no file contains it; no agent browser tool fills logins, and the bridge refuses one by name.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::a fill leaves no password in events, saved history, files or agent tools`
- Environment: Node test runner; fake window, views and session; fake `op`; no Electron.
- Known gaps: Checks this process's outputs only; it cannot prove Chromium keeps no copy in its own memory or caches.
- Evidence: UNVERIFIED

<a id="mus-spec-09-843g"></a>
#### MUS-SPEC-09-843G: A value is typed only into the field focused for it

- Precondition: The browser page is `example.test/login` over https with a sign-in form and a plain text field ("Notes") outside it; the fake `op` has a matching login.
- Action: Fill the login while the page moves focus to the Notes field after the password field was focused and before the password is typed. Then fill again while the page moves focus to the Notes field before the username is typed.
- Expected result: A value is typed only while `document.activeElement` is still exactly the field focused for it, still connected, a password field for the password (or the username field for the username), and the page is still on the same origin. Otherwise nothing more is typed: the Notes field stays empty, the password field stays empty, and the fill fails with "The page changed during the fill". Any field that receives input while the password is typed is treated as secret, so agent snapshots show its value as dots.
- Test: `packages/agent-app/tests/browser-passwords-843.test.ts::a value is typed only into the field focused for it; focus moved by the page stops the fill`
- Environment: Node test runner; real headless Chrome running the real fill scripts; the page's focus move is made between the focus step and the typed text; fake `op` script.
- Known gaps: The guard runs in the top frame, so focus moved into a cross-origin iframe in the instant between the last check and the typed text is detected afterwards (the fill fails) but cannot stop that one value from reaching the iframe. A username typed before the page changed stays typed.
- Evidence: local; ~/.muster-work/review/857/green-843G.log; exit 0; 1 passed, 0 failed, 0 skipped; commit e92f8884a0e9e0d8c82527bb201322ebcd691ac6

<a id="mus-spec-09-843f"></a>
#### MUS-SPEC-09-843F: The key button fills a chosen login

- Precondition: The browser tab shows `example.test/login`. The bridge fakes `browser.passwords` with one login, then a reply that the 1Password CLI is not installed.
- Action: Open the key menu and choose the login; then open it again with no CLI.
- Expected result: The menu lists the login's title and username; choosing it sends `browser.fillLogin` with the tab and the item's id and vault, and the tab says it filled the login. Without the CLI the menu says 1Password's command-line tool is needed.
- Test: `packages/agent-app/tests/browser-passwords-843-dom.tsx::the key button lists matching logins and fills the chosen one`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Does not open a real menu on screen or drive 1Password's approval prompt.
- Evidence: UNVERIFIED

### Ports on an SSH host (#147)

<a id="mus-spec-09-147a"></a>
#### MUS-SPEC-09-147A: A port on the SSH host opens on 127.0.0.1 through a forward

- Precondition: A remote folder on a connected host and a web server on the host.
- Action: Open a forward for the server’s port, fetch the URL, list forwards, close it and fetch again.
- Expected result: The fetch returns the host server’s page; the list has the forward; after closing, the URL refuses connections.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::a port on the SSH host opens on 127.0.0.1 through a forward`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: The in-app browser is not opened here; the URL it would load is.
- Evidence: UNVERIFIED

### Sign-ins copied from Chrome (#911)

<a id="mus-spec-09-911a"></a>
#### MUS-SPEC-09-911A: Chrome’s cookie encryption is read with the key from the Keychain password

- Precondition: Cookie values encrypted the way Chrome on macOS does it (`v10`, AES-128-CBC), made outside this code with python and openssl: one for database version 24 (value prefixed with the host’s SHA-256) and one for an older version.
- Action: Derive the key from a known Keychain password and decrypt each value; then decrypt with another host’s name, with another password, with a `v20` value and with a truncated value.
- Expected result: The key equals the independently computed key; both values decrypt to their plaintext; a value copied onto another host’s row, a wrong key, an unknown scheme and a truncated value all return nothing instead of a guess.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::Chrome’s cookie encryption is read with the key derived from the Keychain password, and a value for another host or key is refused`
- Environment: Node test runner; no Chrome, no Keychain.
- Known gaps: Only the macOS `v10` scheme is read. Chrome on Windows and Linux, and any newer app-bound scheme, are not.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911b"></a>
#### MUS-SPEC-09-911B: A Chrome cookie file is read from a private copy and each row becomes a cookie for its own host

- Precondition: A synthetic Chrome cookie file (database version 24) with a domain cookie, a host-only cookie, an unencrypted session cookie, an expired cookie, a cookie encrypted with another key, a `__Host-` cookie on a domain and a SameSite=None cookie without Secure.
- Action: Read the file with the key derived from the known password.
- Expected result: Only the domain cookie, the host-only cookie and the session cookie come back; the domain cookie carries its domain and a Lax rule, the host-only cookie carries none, the session cookie has no expiry; four rows are counted as skipped and one of them as undecryptable. Chrome’s own file is byte-for-byte unchanged and the private copy is removed again.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::a Chrome cookie file is read from a private copy, becomes cookies for the host they were set for, and what cannot be used is counted`
- Environment: Node test runner with the real `node:sqlite`; a temp folder; no Chrome.
- Known gaps: The file is a copy built to Chrome’s table layout, not one written by a running Chrome.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911c"></a>
#### MUS-SPEC-09-911C: A cookie is only set for the host it belongs to and hostile rows are dropped

- Precondition: Cookie rows whose host or name is built to reach another host or to add a second cookie.
- Action: Turn each row into an importable cookie.
- Expected result: A host with a path, port, space, control character, stray `;` or leading `-` is refused; a name with a space, `;`, `=` or a line break is refused; a value containing `;` is refused; the host is lower-cased; a dot host gives a domain cookie and a plain host a host-only one; a path without a slash becomes `/`.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::a cookie is only ever set for the host it belongs to, and a row with a hostile host or name is dropped`
- Environment: Node test runner; pure function.
- Known gaps: Checks the cookie handed to Electron, not what Chromium then does with it.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911d"></a>
#### MUS-SPEC-09-911D: Each Chrome profile is copied into its own store

- Precondition: A synthetic Chrome folder with two profiles, Personal and Work, both signed in to google.com with different sessions.
- Action: List the profiles, copy both, then read what each store was given.
- Expected result: Profiles list in Chrome’s order with their names and addresses; each copy asks the Keychain once; the Personal store holds only the Personal values and the Work store only the Work values; no other store is touched; the status afterwards says how many sites and cookies each copy holds.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::each Chrome profile is copied into its own store, so two accounts on one site never share a cookie jar`
- Environment: Node test runner; a fake Keychain and fake cookie stores.
- Known gaps: Does not run Electron’s real cookie store; `session.cookies.set` is faked.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911e"></a>
#### MUS-SPEC-09-911E: A page opens in the store that holds a sign-in for it

- Precondition: Two copied profiles: both signed in to google.com, only Work signed in to a Jira host; Personal also holds an analytics cookie for another site.
- Action: Ask which store fits a page for the Jira host, another Jira host, a Google subdomain, the analytics site, a file URL and nonsense; record a use of a Google page in Work; restart.
- Expected result: The Jira host goes to Work and another Jira host to nothing; a Google subdomain goes to the first store on a tie and lists both; the analytics cookie is not a sign-in; a file URL and nonsense go nowhere; after a use the last store wins for that site only and still wins after a restart; the saved index holds host names and counts and no cookie value.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::a page opens in the store that holds a sign-in for it, the last one used wins when two fit, and only host names are kept`
- Environment: Node test runner; a temp data folder.
- Known gaps: The routing is decided here; the tab adopting it is the renderer’s part and is not tested in this case.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 600aec6a8d41de9f7579412ca783ebf0cf6b6350

<a id="mus-spec-09-911f"></a>
#### MUS-SPEC-09-911F: When macOS does not allow the key nothing is copied

- Precondition: A Chrome folder with one signed-in profile and a Keychain that refuses; and a system with no Chrome folder.
- Action: Copy the profile; copy a profile that is gone; copy on a system with no Chrome support; run the Keychain read against stand-in results.
- Expected result: A refusal rejects with the “choose Allow” message and no store is touched and nothing is recorded; a missing profile says it is no longer on this computer; a system without support says so; the Keychain is run as `/usr/bin/security` with the exact argument list and no shell, the trailing newline is trimmed, a missing item, an empty answer, a refusal and a timeout each get their own message; only macOS has a Chrome folder.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::when macOS does not allow the key to be read nothing is copied and the person is told what to do`
- Environment: Node test runner; stand-in process runner; no Keychain.
- Known gaps: Does not show the real macOS prompt or answer it.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911g"></a>
#### MUS-SPEC-09-911G: Chrome profiles are listed from Local State

- Precondition: A Chrome folder whose Local State lists Default, Profile 2, a profile with no cookie file and a name that climbs out of the folder (whose target really has a cookie file).
- Action: List the profiles; list a folder that does not exist; build ids from odd folder names.
- Expected result: Default and Profile 2 are listed with their names and the address when there is one; the profile with no cookie file and the climbing name are left out; a missing folder lists nothing; ids contain only letters, digits and `-`, are capped in length and are valid Muster browser profile ids.
- Test: `packages/agent-app/tests/chrome-signins-911.test.ts::Chrome profiles are listed from Local State with their names, and a folder with no cookie file or an odd name is left out`
- Environment: Node test runner; temp folders.
- Known gaps: Reads names from Local State as Chrome writes them today; a changed layout lists nothing.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/chrome-signins-911.test.ts; exit 0; 7 passed, 0 failed, 0 skipped; commit 21982eceaf2008aa9ca4beaafc730f80cad50533

<a id="mus-spec-09-911h"></a>
#### MUS-SPEC-09-911H: Settings lists each Chrome profile and copies its sign-ins on request

- Precondition: Settings shows the Browser sign-ins group on macOS. The bridge fakes `browser.signins` with two profiles (one copied before, one not) and `browser.importSignins` with a summary.
- Action: Read the rows; choose Copy sign-ins on the profile not copied yet.
- Expected result: Each profile is a row with its name, address and what was copied (“Not copied” or sites and when); choosing Copy sends `browser.importSignins` for that profile only; the screen then says how many sign-ins were copied from it and the row shows the sites copied.
- Test: `packages/agent-app/tests/chrome-signins-911-settings-dom.tsx::Settings lists each Chrome profile and copies its sign-ins on request, then says what was copied`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Does not open the real macOS permission prompt or read a real Chrome folder.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-settings-dom.mjs; exit 0; 3 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911i"></a>
#### MUS-SPEC-09-911I: A refusal from macOS shows its words and records nothing

- Precondition: The faked `browser.importSignins` rejects with macOS’s refusal message, then succeeds.
- Action: Choose Copy sign-ins; then choose it again.
- Expected result: The screen shows the refusal in plain words without the internal command prefix; the row stays “Not copied”; the next attempt clears the error and shows the summary.
- Test: `packages/agent-app/tests/chrome-signins-911-settings-dom.tsx::when macOS refuses the key the screen shows its words and the row stays as it was`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: The wording of the refusal comes from main (see 09-911F); this case checks only that the screen shows it as it is.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-settings-dom.mjs; exit 0; 3 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911j"></a>
#### MUS-SPEC-09-911J: Remove clears only one profile’s store and a computer without support says why

- Precondition: Two profiles are copied; the bridge records `browser.clearData`. A second run has `browser.signins` answering that Chrome sign-ins are unavailable.
- Action: Choose Remove on one profile; then open the group where copying is unavailable and read the Integrations section’s search keywords.
- Expected result: Remove shows “Removing…” while pending and sends `browser.clearData` for that profile’s own store only and the other row is unchanged; where copying is unavailable the group says why instead of listing rows; the Integrations section’s search keywords include Chrome, so Settings search finds it.
- Test: `packages/agent-app/tests/chrome-signins-911-settings-dom.tsx::Remove clears only that profile’s store, and a computer without Chrome sign-ins says why`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Whether the store’s cookies are really emptied is main’s job (see 09-911D); this case checks the command sent.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-settings-dom.mjs; exit 0; 3 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911k"></a>
#### MUS-SPEC-09-911K: A tab opens in the Chrome profile that holds a sign-in for its page

- Precondition: The faked main process knows `acme.atlassian.net` is signed in under the Work profile and `mail.google.com` under Personal. A tab is mounted on the usual store with each of: a Jira page, a news page, a blank page.
- Action: Mount each tab and read what is opened and what the toolbar says.
- Expected result: The Jira page is opened once, in the Work store, never first in the usual store, and main is asked once with only the address; the toolbar says “Chrome · Work” and the store is remembered for the tab; the news page opens in the usual store; the blank tab asks main nothing.
- Test: `packages/agent-app/tests/chrome-signins-911-tab-dom.tsx::a tab opens in the Chrome profile that holds a sign-in for its page, and in its usual store when none does`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Does not show a real page or real cookies. Agent-driven tabs are not routed; that needs a decision about letting agents use the person’s own sign-ins.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-tab-dom/chrome-signins-911-tab-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911l"></a>
#### MUS-SPEC-09-911L: The first address typed into a blank tab picks the store and a tab already showing a page keeps its own

- Precondition: A blank tab on the usual store, and the same fake main process.
- Action: Type a Jira address and submit; then type a Google address and submit in the same tab; in another blank tab type an address nobody has a sign-in for, then a Google address.
- Expected result: The Jira address is opened in the Work store (the blank page in the first store is let go) rather than navigated in the wrong store; the second address in that tab is navigated in place and main is not asked again. The unknown address is navigated in the usual store, and the Google address typed after it is navigated in place too: a tab already showing a page is never moved.
- Test: `packages/agent-app/tests/chrome-signins-911-tab-dom.tsx::the first address typed into a blank tab picks the store, and a tab already showing a page keeps its own`
- Environment: DOM suite (`linkedom`); the bridge is faked. React’s input watching is satisfied with the key events linkedom needs.
- Known gaps: Does not type with a real keyboard.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-tab-dom/chrome-signins-911-tab-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911m"></a>
#### MUS-SPEC-09-911M: A store the person picked is never replaced and is remembered for the site

- Precondition: A tab showing a Google page on the usual store; the profile menu is open. A second tab has been put back in its usual store by the person.
- Action: Read the profile menu; choose the Work Chrome profile; then mount the second tab on a page that has a sign-in in a Chrome profile.
- Expected result: The menu lists each copied Chrome profile as “Chrome · <name>” with “Copied from Chrome” and leaves out the profile that was not copied; choosing Work moves the tab there and tells main the pick for that site so it wins next time; the pick is kept across a reload. The second tab opens in the store the person chose and main is not asked.
- Test: `packages/agent-app/tests/chrome-signins-911-tab-dom.tsx::the profile menu offers the copied stores, and a store the person picked is never replaced and is remembered for the site`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Reloading is simulated by mounting a new tab with the same saved choices.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-tab-dom/chrome-signins-911-tab-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-911n"></a>
#### MUS-SPEC-09-911N: When main cannot say which store fits, or the page is not a website, the tab opens where it would have

- Precondition: The fake main process refuses to answer; then it answers again and tabs are mounted on a file address and a local address.
- Action: Mount a Jira tab while main fails; mount a `file:` tab and a `localhost` tab.
- Expected result: The Jira page still opens, in the usual store; the file address opens in the usual store and is never sent to main; the local address opens in the usual store.
- Test: `packages/agent-app/tests/chrome-signins-911-tab-dom.tsx::when main cannot say which store fits, or the page is not a website, the tab opens where it would have`
- Environment: DOM suite (`linkedom`); the bridge is faked.
- Known gaps: Which store a local address belongs to is main’s answer (see 09-911E); here main knows no sign-in for it, so this case checks only where the tab opens.
- Evidence: local; node packages/agent-app/dist/tests/chrome-signins-911-tab-dom/chrome-signins-911-tab-dom.mjs; exit 0; 4 passed, 0 failed, 0 skipped; commit 22c5b5f9eda37cc76fdc6c60a8081ecc6b6f1f24

<a id="mus-spec-09-942a"></a>
#### MUS-SPEC-09-942A: Browser controls reflow without losing the website address

- Precondition: An open Browser tab beside a chat.
- Action: Enter an address and resize the workspace from wide to narrow and back.
- Expected result: The address stays editable and retains its value. The navigation, address and tools do not overlap or spill outside the toolbar.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::browser controls reflow without losing the website address`
- Environment: Headless Chrome with a browser bridge fixture.
- Known gaps: Does not load an external site.
- Evidence: UNVERIFIED

<a id="mus-spec-09-972a"></a>
#### MUS-SPEC-09-972A: Watch a browser session while it works

- Precondition: A chat receives a portrait browser frame.
- Action: Open its live tab and minimize the view. Send a second frame and reopen it.
- Expected result: Both ends of the frame stay visible, one action minimizes the pane, and the updated preview returns to the same tab.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::minimizing the agent browser keeps the complete live frame and reopens the same tab`
- Environment: Chrome in two themes with controlled browser frames.
- Known gaps: Native view bounds and clicks are checked separately in Electron.
- Evidence: UNVERIFIED

<a id="mus-spec-09-972b"></a>
#### MUS-SPEC-09-972B: Float the session only while the live card is out of sight

- Precondition: The current turn has a live browser frame and enough text to scroll.
- Action: Read the current reply, scroll away and return.
- Expected result: A compact card of at most 420px reveals controls on hover or keyboard focus and hands the session to the floating preview while out of sight. Returning restores the inline card without reopening a page. Dragging leaves the picture at the release point.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::the browser follows the reader out of the reply and returns inline on scroll back`
- Environment: Real browser layout with injected browser events.
- Known gaps: The host OS may throttle frames for a background window.
- Evidence: UNVERIFIED

<a id="mus-spec-09-975a"></a>
#### MUS-SPEC-09-975A: Yield to direct browser input

- Precondition: A live agent page is open in the pane.
- Action: Click and type during an agent navigation. Explicitly pause during a second navigation.
- Expected result: The first action waits for idle. The second action cannot override manual control.
- Test: `packages/agent-app/tests/agent-browser-pane.test.ts::local browser input defers the next agent action until idle without releasing a manual pause`
- Environment: Real browser controller and tool bridge with a local content double.
- Known gaps: Operating system input devices.
- Evidence: UNVERIFIED

<a id="mus-spec-09-980a"></a>
#### MUS-SPEC-09-980A: Free placement across the workspace

- Precondition: A live inline browser frame beside a sidebar and composer.
- Action: Drag the image by an off-center point onto the sidebar near the bottom of the window, then receive another frame.
- Expected result: Only one image moves. Its initial size matches the source when motion is enabled. The grabbed point stays under the pointer during movement and after the frame and position observer refresh.
- Test: `packages/agent-app/tests/finishing-919.browser.tsx::a manually dragged preview stays at the release point beyond the chat column`
- Environment: Real browser in both themes with a controlled frame.
- Known gaps: Positioning outside the application window.
- Evidence: UNVERIFIED

<a id="mus-spec-09-1000a"></a>
#### MUS-SPEC-09-1000A: blank browser keeps secondary tools behind one disclosure

- Precondition: A blank browser is open.
- Action: Toggle page tools.
- Expected result: A blank page omits the raw page title. One button reveals page tools without navigating.
- Test: `packages/agent-app/tests/browser-components.tsx::blank browser keeps secondary tools behind one disclosure`
- Environment: Renderer with browser bridge.
- Known gaps: Native view composition tested separately.
- Evidence: UNVERIFIED

<a id="mus-spec-09-1060a"></a>
#### MUS-SPEC-09-1060A: named agents reuse only their own signed-in browser across renames and shared work folders

- Precondition: Several agents share a folder.
- Action: Open and drive each private browser, then rename the agent.
- Expected result: Browser identity stays bound to the agent across both entry points.
- Test: `packages/agent-app/tests/agent-browser-pane.test.ts::named agents reuse only their own signed-in browser across renames and shared work folders`
- Environment: Local test harness with controlled inputs.
- Known gaps: Live accounts and packaged releases require separate testing.
- Evidence: UNVERIFIED

<a id="mus-spec-09-975b"></a>
#### MUS-SPEC-09-975B: Open terminal links in the originating chat

- Precondition: Two chats display terminals, one in a remote folder with an existing port forward.
- Action: Click a listener or terminal link, revisit it, then switch chats while a forward lookup is outstanding.
- Expected result: Use only the source workspace and its browser profile. Map remote loopback through an existing folder forward, preserving the path. Refuse invalid links, missing forwards and stale clicks without opening a connection or granting control.
- Test: `packages/agent-app/tests/processes-components.tsx::terminal links stay in their source chat`
- Environment: Renderer with simulated terminals and read-only forward responses.
- Known gaps: No live SSH, web traffic or native browser session.
- Evidence: UNVERIFIED

### Forms and the agent’s browser (1228)

<a id="mus-spec-09-1228a"></a>
#### MUS-SPEC-09-1228A: A Plan, Ask or read-only chat still lists every form tool, and a blocked call says why and how to fix it

- Precondition: The browser tools exist on every route; a chat is in Plan or Ask mode or has Read-only access; the model calls a form tool; the page is never touched.
- Action: List the browser tools for read-only and workspace access, call each form-changing tool with `readOnly`, call one through an HTTP route with read-only access, and read the instructions given to every model style.
- Expected result: Every form-changing tool (click, type, select, fill form, check, file upload, dialog, drag) is listed at every access level in the same order; each refused call returns one message that names the cause (Plan/Ask mode or Read-only access) and the fix (switch to Agent mode with Workspace access); a refused HTTP call never reaches the browser while a snapshot still does; the instructions for codex, claude and native routes say the same and name the form tools.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::a Plan, Ask or read-only chat still lists every form tool and a blocked call says why and how to fix it`
- Environment: Node test runner; fake browser host and caller; no Electron.
- Known gaps: No real model was asked to read the refusal and relay it, and the chat shows no banner for the mode; the person only sees the model’s words.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

<a id="mus-spec-09-1228b"></a>
#### MUS-SPEC-09-1228B: browser_fill_form and browser_check set several fields and exact states in one call

- Precondition: A page with a text input, checkbox, radio pair, select, date input, range, rich-text editor and a React-style controlled input, run in a real DOM.
- Action: Fill eight fields in one call; fill a list holding a missing selector and an unknown select option; fill 200 fields; ask a checkbox to be unchecked twice.
- Expected result: All eight values are in the page, and the controlled input was told once through its input event; the call names the number filled; a bad field is reported by name while the others still go in and the call is an error; more than 40 fields is refused; checking sets the state asked for and never toggles.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::browser_fill_form fills text, checkbox, radio, select, date, range, rich-text and controlled inputs in one call`
- Environment: Node test runner; linkedom DOM and node:vm worlds running the real page scripts; no Electron.
- Known gaps: linkedom has no layout, so real clicks, focus rings and a real React app are not exercised; run in the app against a live form to prove them.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

<a id="mus-spec-09-1228c"></a>
#### MUS-SPEC-09-1228C: browser_type reaches date, range and rich-text fields, and secrets stay masked everywhere

- Precondition: The same page; a password field and a field marked `secret`.
- Action: Type into a date input, clear and type into a rich-text editor, type and fill a password, fill an ordinary field with `secret` set.
- Expected result: A date value is set because characters cannot be typed into it; clearing a rich-text editor tells the page; the password and the secret value never appear in the action text or the result, while the page did receive them.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::browser_type reaches date and range inputs and rich-text editors, and passwords stay masked everywhere`
- Environment: Node test runner; linkedom DOM and node:vm worlds; no Electron.
- Known gaps: Text typed by trusted keyboard events into a real page is not covered; masking of the page snapshot reuses #843.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

<a id="mus-spec-09-1228d"></a>
#### MUS-SPEC-09-1228D: A file goes into a page’s file input only if it lives in the chat’s workspace

- Precondition: A workspace folder with a PDF, a 3 MB file and a symlink to a file outside; a separate folder with a file; a page with a file input.
- Action: Load the PDF; try the outside file by absolute path, by `../`, through the symlink, a missing file, `/etc/passwd`, no paths, eleven paths and three 3 MB files; run the tool with and without a workspace.
- Expected result: Only the PDF loads, with its name and type; every other request is refused and the outside file’s contents appear nowhere; the file reaches the input with a change event; a chat with no workspace folder cannot upload.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::file upload puts only files from the chat workspace into a file input`
- Environment: Node test runner; real temp folders and symlinks; linkedom with a stub for File and DataTransfer.
- Known gaps: The file input of a real Chromium page is not driven; the stubbed File and DataTransfer are not the browser’s.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

<a id="mus-spec-09-1228e"></a>
#### MUS-SPEC-09-1228E: browser_handle_dialog answers alert, confirm and prompt and reports what the page asked

- Precondition: A page whose alert, confirm and prompt would open native dialogs.
- Action: Arm accept with prompt text, raise each dialog, read the status, switch to dismiss, raise them again, and send an unknown action.
- Expected result: Dialogs are answered in the page itself and the native ones never open; accept returns true and the prompt text, dismiss returns false and null; status lists each question without changing the policy; an unknown action is an error.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::browser_handle_dialog answers alert, confirm and prompt the page raises, and reports what it saw`
- Environment: Node test runner; node:vm world standing in for the page’s own world.
- Known gaps: Dialogs raised by an iframe or opened before the tool ran, and the app’s `disableDialogs` setting in a live Electron page, are not proven.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

<a id="mus-spec-09-1228f"></a>
#### MUS-SPEC-09-1228F: browser_drag presses on one element, moves in steps, and releases on another

- Precondition: A page with a source and a target element.
- Action: Drag from `#a` to `#b`; drag with no target.
- Expected result: The page receives a move, a press, several moves and a release, in that order; a missing target is an error.
- Test: `packages/agent-app/tests/browser-form-writing.test.ts::browser_drag presses on one element, moves, and releases on another with trusted input`
- Environment: Node test runner; a fake input sink; no Electron.
- Known gaps: Whether a real drag-and-drop library reacts to these events is not proven.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/browser-form-writing.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 58c48218b7538232beea0597a5d295681db4b368

### Fixes from the handoff review (1245)

<a id="mus-spec-09-1245a"></a>
#### MUS-SPEC-09-1245A: A placed preview is kept for this window across a reload, and a bad record is ignored

- Precondition: A live view has been dropped at a chosen spot in the window.
- Action: Save the placement, reload, and also try corrupt, partial and out-of-range records.
- Expected result: The spot and width are read back for this window only; a bad record is ignored and the preview starts inline. Nothing snaps the view back or moves it.
- Test: `packages/agent-app/tests/pip-layout.test.ts::a placed preview is kept for this window across a reload, and a bad record is ignored`
- Environment: Node test with an in-memory session store.
- Known gaps: Session storage only: a new window starts inline.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/pip-layout.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

<a id="mus-spec-09-1245b"></a>
#### MUS-SPEC-09-1245B: Resizing keeps the top-left where it is, stays within the width limits and inside the window

- Precondition: A placed live view.
- Action: Resize by a horizontal drag from its corner, including past both limits and past the window edge.
- Expected result: The top-left stays put, the width stays within 200–640px and inside the window, and the aspect ratio is kept.
- Test: `packages/agent-app/tests/pip-layout.test.ts::resizing keeps the top-left where it is, stays within the width limits and inside the window`
- Environment: Node test of the pure resize rule.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/pip-layout.test.ts; exit 0; 8 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

<a id="mus-spec-09-1245c"></a>
#### MUS-SPEC-09-1245C: A preview parked by the user is back in the same spot and size after the window reloads, and stays there

- Precondition: A saved placement exists and the same live view reappears after a reload.
- Action: Render the live view and wait past the anchor poll.
- Expected result: The view is placed at the saved spot and width without moving, and it does not snap to its inline position.
- Test: `packages/agent-app/tests/pip-placement-dom.tsx::a preview parked by the user is back in the same spot and size after the window reloads, and stays there`
- Environment: Node and linkedom: the real component with seeded session storage.
- Known gaps: Pointer dragging is confirmed in the isolated app.
- Evidence: local; cd packages/agent-app && tests/pip-placement-dom.tsx (linkedom suite, esbuild bundle via a one-suite runner); exit 0; 3 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

<a id="mus-spec-09-1245d"></a>
#### MUS-SPEC-09-1245D: A placed preview has a resize handle: the arrow keys widen and narrow it within limits, and the size is kept

- Precondition: A placed live view.
- Action: Focus the handle and press the arrow keys, with and without Shift.
- Expected result: The handle is a labelled slider; each key changes the width by 16px (64px with Shift) within the limits, and the new width is saved.
- Test: `packages/agent-app/tests/pip-placement-dom.tsx::a placed preview has a resize handle: the arrow keys widen and narrow it within limits, and the size is kept`
- Environment: Node and linkedom: the real component and its handle.
- Known gaps: Pointer resizing is confirmed in the isolated app.
- Evidence: local; cd packages/agent-app && tests/pip-placement-dom.tsx (linkedom suite, esbuild bundle via a one-suite runner); exit 0; 3 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

<a id="mus-spec-09-1245e"></a>
#### MUS-SPEC-09-1245E: Returning the preview to the chat forgets the kept spot

- Precondition: A placed live view with a saved placement.
- Action: Return the preview to the chat.
- Expected result: The saved placement is cleared and the handle is gone.
- Test: `packages/agent-app/tests/pip-placement-dom.tsx::returning the preview to the chat forgets the kept spot`
- Environment: Node and linkedom: the real component.
- Known gaps: None.
- Evidence: local; cd packages/agent-app && tests/pip-placement-dom.tsx (linkedom suite, esbuild bundle via a one-suite runner); exit 0; 3 passed, 0 failed, 0 skipped; commit 202ce256ccb9f27c2efa0f6522dbbbdf649dd868

<a id="mus-spec-09-1108a"></a>
#### MUS-SPEC-09-1108A: resize follows the pointer without storing intermediate positions and supports cancel and precise movement

- Precondition: Two isolated Frappe sites with controlled test identities.
- Action: Resize, cancel, release at a different coordinate and move using the keyboard.
- Expected result: Only the final position is persisted. Cancellation restores the previous size.
- Test: `packages/agent-app/tests/pip-placement-dom.tsx::resize follows the pointer without storing intermediate positions and supports cancel and precise movement`
- Environment: Isolated test fixtures and managed clients.
- Known gaps: Customer sign-in policies require a deployment test.
- Evidence: local; cd packages/agent-app && tests/pip-placement-dom.tsx and tests/pip-components.tsx (isolated esbuild DOM suites) (macOS, Node 24); exit 0; 6 passed, 0 failed, 0 skipped; commit 25a90dabf7eaa4d300039ab4e23d3aeceb9305e8

<a id="mus-spec-09-1315a"></a>
#### MUS-SPEC-09-1315A: with three apps sending frames during a drag the preview follows every move and stays where it is dropped

- Precondition: A running chat whose agent uses three apps (synthetic frames); the live view stack shows three cards.
- Action: Press the front card and drag the stack with 120 trusted mouse moves while one of the three apps sends a frame every third move; release; keep sending frames.
- Expected result: Three apps are sending frames during a drag; every frame changes which card is in front. The stack follows all 120 moves within 2px and stays where it is released.
- Test: `packages/agent-app/tests/pip-drag-1315.browser.tsx::with three apps sending frames during a drag the preview follows every move and stays where it is dropped`
- Environment: Headless Chrome with the real ComputerPip and its styles, a stubbed bridge and synthetic frames; trusted input through the DevTools protocol (real pointer capture).
- Known gaps: The packaged Electron window is not driven; the frame rate and pointer speed are fixed by the test.
- Evidence: local; cd packages/agent-app && node tests/run-pip-drag-1315.mjs (headless Chrome, Linux, Node 24); exit 0; 4 passed, 0 failed, 0 skipped; commit 74989dbcc0003c5db5331a30f09e3e2c8209149a

<a id="mus-spec-09-1315b"></a>
#### MUS-SPEC-09-1315B: with one app sending frames the dragged preview follows every move and stays where it is dropped

- Precondition: A running chat whose agent uses one app (synthetic frames).
- Action: Drag the stack with 120 trusted mouse moves while the app sends a frame every third move; release; send three more frames.
- Expected result: With one app the stack follows all 120 moves within 2px, is placed at the release point and does not move when later frames arrive.
- Test: `packages/agent-app/tests/pip-drag-1315.browser.tsx::with one app sending frames the dragged preview follows every move and stays where it is dropped`
- Environment: Headless Chrome with the real ComputerPip and its styles, a stubbed bridge and synthetic frames; trusted input through the DevTools protocol (real pointer capture).
- Known gaps: The packaged Electron window is not driven; the frame rate and pointer speed are fixed by the test.
- Evidence: local; cd packages/agent-app && node tests/run-pip-drag-1315.mjs (headless Chrome, Linux, Node 24); exit 0; 4 passed, 0 failed, 0 skipped; commit 74989dbcc0003c5db5331a30f09e3e2c8209149a

<a id="mus-spec-09-1315c"></a>
#### MUS-SPEC-09-1315C: frames from other apps never move the card elements, and Escape is the only key that ends a drag early

- Precondition: The live view stack shows three cards.
- Action: Send frames from each app and compare the card elements; then drag with trusted moves while frames arrive and press Escape before releasing.
- Expected result: Frames that change the front card leave the card elements in place. A drag follows the pointer until Escape, which puts the stack back where the drag began.
- Test: `packages/agent-app/tests/pip-drag-1315.browser.tsx::frames from other apps never move the card elements, and Escape is the only key that ends a drag early`
- Environment: Headless Chrome with the real ComputerPip and its styles, a stubbed bridge and synthetic frames; trusted input through the DevTools protocol (real pointer capture).
- Known gaps: The packaged Electron window is not driven; the frame rate and pointer speed are fixed by the test.
- Evidence: local; cd packages/agent-app && node tests/run-pip-drag-1315.mjs (headless Chrome, Linux, Node 24); exit 0; 4 passed, 0 failed, 0 skipped; commit 74989dbcc0003c5db5331a30f09e3e2c8209149a

<a id="mus-spec-09-1315d"></a>
#### MUS-SPEC-09-1315D: a click without a drag still raises a back card and opens the front one

- Precondition: The live view stack shows three cards at a placed spot.
- Action: Click the visible strip of the back card, then click the front card, with trusted mouse input.
- Expected result: A click on a back card raises it without moving the stack; a click on the front card opens its sidebar tab.
- Test: `packages/agent-app/tests/pip-drag-1315.browser.tsx::a click without a drag still raises a back card and opens the front one`
- Environment: Headless Chrome with the real ComputerPip and its styles, a stubbed bridge and synthetic frames; trusted input through the DevTools protocol (real pointer capture).
- Known gaps: The packaged Electron window is not driven; the frame rate and pointer speed are fixed by the test.
- Evidence: local; cd packages/agent-app && node tests/run-pip-drag-1315.mjs (headless Chrome, Linux, Node 24); exit 0; 4 passed, 0 failed, 0 skipped; commit 74989dbcc0003c5db5331a30f09e3e2c8209149a
