# MUS-SPEC-07: Files, editor and search

The workspace pane shows the chat's folder: a file tree, file tabs with an editor and previews, and search.

What the user can do:
- browse, open, create, rename, move and delete files and folders;
- edit text and code with syntax colouring, and preview images, PDFs, spreadsheets and Markdown;
- search file names and contents, and jump to a file from a link in a reply.

Boundaries:
- File actions stay inside the chat's folder; a path that escapes it is refused.
- A file changed on disk by the agent or another app refreshes in the open tab without losing unsaved edits.
- Diffs and history are clause [08](08-git-changes-and-review.md).

## Acceptance cases

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-07-1275A](07-files-editor-and-search.md#mus-spec-07-1275a) | write_file is refused with a "changed on disk since you last read it" error that names read_file; the outside line stays; after a new read the write goes through. | [`write_file refuses to overwrite a file that changed on disk after the agent read it, and the outside edit stays`](../../../packages/agent-app/tests/live-benchmark-1275.test.ts) |
| [MUS-SPEC-07-1275B](07-files-editor-and-search.md#mus-spec-07-1275b) | write_file over an unread existing file is refused and the file is unchanged; new files, the agent's own rewrites and writes after a read in the same chat go through; another chat's read does not count. | [`write_file refuses to overwrite an existing file the agent never read, but creates new files and rewrites its own`](../../../packages/agent-app/tests/live-benchmark-1275.test.ts) |
| [MUS-SPEC-07-1275C](07-files-editor-and-search.md#mus-spec-07-1275c) | edit_file is refused with the "changed on disk" error and the outside change stays; after a new read the edit applies on top of it. | [`edit_file refuses when the file changed on disk after the agent read it`](../../../packages/agent-app/tests/live-benchmark-1275.test.ts) |
| [MUS-SPEC-07-954A](07-files-editor-and-search.md#mus-spec-07-954a) | The address field resolves local file matches and URLs. Escape clears the query. Git opens the current folder directly in review and existing launches remain available. | [`a new workspace searches files and URLs and exposes Git before opening a tab`](../../../packages/agent-app/tests/resource-pane-components.tsx) |
| [MUS-SPEC-07-959B](07-files-editor-and-search.md#mus-spec-07-959b) | Copy feedback reports the actual clipboard outcome. | [`the document copy glyph confirms only a successful clipboard write`](../../../packages/agent-app/tests/file-viewer-parity.tsx) |
| [MUS-SPEC-07-630A](07-files-editor-and-search.md#mus-spec-07-630a) | After "Load full file" on a 21,184-line file, fewer than 100 rows and 500 elements are on the page, rows keep their height, the table reports every row to assistive tech, a scrollbar jump paints rows in the same frame, and no task runs longer than 50ms. | [`a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`](../../../packages/agent-app/tests/virtual-file-source.browser.tsx) |
| [MUS-SPEC-07-630B](07-files-editor-and-search.md#mus-spec-07-630b) | Copy returns the exact source text, including lines that are not on the page, for forward, backward and spacer-ending selections and Select All; "Add to chat" keeps the text and line bounds. | [`a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`](../../../packages/agent-app/tests/virtual-file-source.browser.tsx) |
| [MUS-SPEC-07-630C](07-files-editor-and-search.md#mus-spec-07-630c) | Find counts matches in the whole file, Next and Previous scroll to an off-screen match (up and sideways) and the page stays at fewer than 100 rows. | [`a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`](../../../packages/agent-app/tests/virtual-file-source.browser.tsx) |
| [MUS-SPEC-07-645A](07-files-editor-and-search.md#mus-spec-07-645a) | A 2 MB file the last turn edited, and its blame view, draw fewer than 2,000 elements and under 100 rows; change markers, Undo, Keep, Previous/Next change, Copy and Find still work, and the plain-patch view is bounded too. | [`a 2 MB edited file and its blame view stay windowed`](../../../packages/agent-app/tests/large-edited-file-dom.tsx) |
| [MUS-SPEC-07-276A](07-files-editor-and-search.md#mus-spec-07-276a) | After a spreadsheet refreshes while the machine is slow to paint, the first cell ends up selected; the check waits for that cell instead of a fixed time. | [`refreshed sheet selects its first available cell`](../../../packages/agent-app/tests/renderer-lifecycle.tsx) |
| [MUS-SPEC-07-559A](07-files-editor-and-search.md#mus-spec-07-559a) | A file read with an encoding warning shows a message, with no text box and no Save button. | [`a file that is not valid UTF-8 is not offered for editing`](../../../packages/agent-app/tests/file-editor-safety-dom.tsx) |
| [MUS-SPEC-07-559B](07-files-editor-and-search.md#mus-spec-07-559b) | A file read as cut short shows a message, with no text box. | [`a file larger than the full-read limit is not offered for editing`](../../../packages/agent-app/tests/file-editor-safety-dom.tsx) |
| [MUS-SPEC-07-559C](07-files-editor-and-search.md#mus-spec-07-559c) | Text typed during a save is still in the box afterwards, and the editor still says Unsaved changes. | [`text typed while a save is in flight is kept`](../../../packages/agent-app/tests/file-editor-safety-dom.tsx) |
| [MUS-SPEC-07-559D](07-files-editor-and-search.md#mus-spec-07-559d) | When re-reading the file fails, the conflict banner stays, the error is shown and nothing is thrown unhandled. | [`a failed Discard and reload keeps the conflict banner and shows the error`](../../../packages/agent-app/tests/file-editor-safety-dom.tsx) |
| [MUS-SPEC-07-562A](07-files-editor-and-search.md#mus-spec-07-562a) | A valid UTF-8 file cut at the preview limit reports truncated, no encoding warning, and no replacement character. | [`a valid UTF-8 file cut at the preview limit is not reported as having an encoding problem`](../../../packages/agent-app/tests/main-ipc-files.test.ts) |
| [MUS-SPEC-07-562B](07-files-editor-and-search.md#mus-spec-07-562b) | After a save, a script that was mode 755 is still 755. | [`saving a file keeps its permissions, so a script stays executable`](../../../packages/agent-app/tests/main-ipc-files.test.ts) |
| [MUS-SPEC-07-562C](07-files-editor-and-search.md#mus-spec-07-562c) | A search finds a match in a sub folder and lists it as sub/a.txt, with no ./ in front. | [`content search returns folder-relative paths whether or not ripgrep is installed`](../../../packages/agent-app/tests/main-ipc-files.test.ts) |
| [MUS-SPEC-07-562D](07-files-editor-and-search.md#mus-spec-07-562d) | Resolving usr inside the filesystem root returns the root joined with usr instead of an escape error. | [`a folder registered at a filesystem root still resolves paths inside it`](../../../packages/agent-app/tests/main-ipc-files.test.ts) |
| [MUS-SPEC-07-563A](07-files-editor-and-search.md#mus-spec-07-563a) | Moving folder a to a/b is refused with a message that says the folder cannot be moved into itself. | [`a folder cannot be moved into itself and says so plainly`](../../../packages/agent-app/tests/file-operations.test.ts) |
| [MUS-SPEC-07-563B](07-files-editor-and-search.md#mus-spec-07-563b) | On a case-insensitive disk, Readme.md becomes README.md and Docs becomes docs, with the file's contents kept. | [`renaming a file or folder to a different capitalisation works on case-insensitive disks`](../../../packages/agent-app/tests/file-operations.test.ts) |
| [MUS-SPEC-07-563C](07-files-editor-and-search.md#mus-spec-07-563c) | Searching for ^(a+)+$ in a line of 34 letter a and a bang returns within 8 seconds with the result marked partial. | [`a catastrophic regular expression is cut off at the search deadline`](../../../packages/agent-app/tests/content-search-regex.test.ts) |
| [MUS-SPEC-07-565A](07-files-editor-and-search.md#mus-spec-07-565a) | A file created through the service after a first empty search shows up in the next Quick open search for it. | [`quick open finds a file created after its first search`](../../../packages/agent-app/tests/quick-open-fresh.test.ts) |
| [MUS-SPEC-07-565B](07-files-editor-and-search.md#mus-spec-07-565b) | Writing files into .next, .turbo and __pycache__ produces no change notice. | [`always-generated caches (.next, .turbo, __pycache__) never trigger refreshes`](../../../packages/agent-app/tests/workspace-watch.test.ts) |
| [MUS-SPEC-07-565C](07-files-editor-and-search.md#mus-spec-07-565c) | Twenty writes each into an ignored dist/ and target/debug/ send no notice, and a source file written next still does. | [`a git-ignored dist/ or target/ does not refresh; source files still do`](../../../packages/agent-app/tests/workspace-watch.test.ts) |
| [MUS-SPEC-07-565D](07-files-editor-and-search.md#mus-spec-07-565d) | After dist/ is added to .gitignore, edits inside it stop sending notices without re-opening the folder. | [`ignoring dist/ in .gitignore takes effect without re-watching the folder`](../../../packages/agent-app/tests/workspace-watch.test.ts) |
| [MUS-SPEC-07-572A](07-files-editor-and-search.md#mus-spec-07-572a) | Search prefixes named like object keys stay plain words in the all scope. | [`search scope prefixes named after Object.prototype keys are plain words`](../../../packages/agent-app/tests/protocol-bughunt.test.ts) |
| [MUS-SPEC-07-33A](07-files-editor-and-search.md#mus-spec-07-33a) | Case, literal and regular-expression modes, and a sub-folder scope, through the real rg binary. | [`ripgrep content search returns path, line and text, honouring case and literal or regex modes`](../../../packages/agent-app/tests/content-search-ripgrep.test.ts) |
| [MUS-SPEC-07-33B](07-files-editor-and-search.md#mus-spec-07-33b) | The 500-match cap, the partial flag and the 500-character line clip, through the real rg binary. | [`ripgrep content search stops at 500 matches, reports truncation and clips long lines`](../../../packages/agent-app/tests/content-search-ripgrep.test.ts) |
| [MUS-SPEC-07-33C](07-files-editor-and-search.md#mus-spec-07-33c) | Cancel by request id, the partial flag and reuse of the id, through the real rg binary. | [`cancelling a ripgrep content search ends it early as truncated and frees the request id`](../../../packages/agent-app/tests/content-search-ripgrep.test.ts) |
| [MUS-SPEC-07-33D](07-files-editor-and-search.md#mus-spec-07-33d) | The JavaScript walk used when rg is not installed: matches, case and regular-expression modes, invalid patterns, sub-folder scope. | [`content search without ripgrep walks the folder for matches, case modes and regular expressions`](../../../packages/agent-app/tests/content-search-fallback.test.ts) |
| [MUS-SPEC-07-33E](07-files-editor-and-search.md#mus-spec-07-33e) | The JavaScript walk leaves out node_modules, .git, dist, build, binary files and links that leave the folder, and refuses bad input. | [`content search skips build folders and binary files, and stays inside the folder`](../../../packages/agent-app/tests/content-search-fallback.test.ts) |
| [MUS-SPEC-07-33F](07-files-editor-and-search.md#mus-spec-07-33f) | The 500-match cap, the partial flag and the 500-character line clip in the JavaScript walk. | [`content search without ripgrep stops at 500 matches, reports truncation and clips long lines`](../../../packages/agent-app/tests/content-search-fallback.test.ts) |
| [MUS-SPEC-07-33G](07-files-editor-and-search.md#mus-spec-07-33g) | Cancel by request id in the JavaScript walk. | [`cancelling a content search without ripgrep stops the walk early as truncated and frees the request id`](../../../packages/agent-app/tests/content-search-fallback.test.ts) |
| [MUS-SPEC-07-33H](07-files-editor-and-search.md#mus-spec-07-33h) | The Find bar opens on Cmd+F in an open file, marks every match and counts them. | [`Cmd+F opens Find in the open file and typing shows the match count with every match marked`](../../../packages/agent-app/tests/file-find-dom.tsx) |
| [MUS-SPEC-07-33I](07-files-editor-and-search.md#mus-spec-07-33i) | Stepping through matches with wrap on and off, and a new search starting again at the first match. | [`Next, Previous and Enter step through the matches and wrap around, and Wrap around off stops at the ends`](../../../packages/agent-app/tests/file-find-dom.tsx) |
| [MUS-SPEC-07-33J](07-files-editor-and-search.md#mus-spec-07-33j) | Closing Find with Escape or the Close find button restores the source view and keeps the last search. | [`Escape and Close find close the Find bar and show the file as source again`](../../../packages/agent-app/tests/file-find-dom.tsx) |
| [MUS-SPEC-07-778A](07-files-editor-and-search.md#mus-spec-07-778a) | A TypeScript source of 200 KB and one of 512 KB both come back with colour tokens, one row per line. | [`a source past 96 KB, up to the 512 KB read limit, is coloured`](../../../packages/agent-app/tests/syntax-highlight-778.test.ts) |
| [MUS-SPEC-07-778B](07-files-editor-and-search.md#mus-spec-07-778b) | A big source is coloured block by block, only as far as asked, with the same tokens as one pass; unknown or closed documents are reported missing. | [`a big source is tokenised in blocks that match one pass, and blocks come only as far as they are asked for`](../../../packages/agent-app/tests/syntax-highlight-778.test.ts) |
| [MUS-SPEC-07-778C](07-files-editor-and-search.md#mus-spec-07-778c) | Find marks the matches inside the coloured rows, marks the current one, and no plain-text view replaces the source. | [`Find keeps the colours and marks the matches, in a windowed file and in a small one`](../../../packages/agent-app/tests/syntax-highlight-778-dom.tsx) |
| [MUS-SPEC-07-778D](07-files-editor-and-search.md#mus-spec-07-778d) | .cjs, .mjs, .cts and .mts map to JavaScript or TypeScript and every known extension maps to a loadable grammar. | [`.cjs, .mjs, .cts and .mts highlight as JavaScript or TypeScript and every known extension maps to a grammar`](../../../packages/agent-app/tests/syntax-highlight-778.test.ts) |
| [MUS-SPEC-07-778E](07-files-editor-and-search.md#mus-spec-07-778e) | A 340 KB file is coloured on the mounted rows, near the top and far down, within the windowed budget, and is never sent whole. | [`a file past the old 96 KB colour limit is coloured, and only the mounted rows are coloured and asked for`](../../../packages/agent-app/tests/syntax-highlight-778-dom.tsx) |
| [MUS-SPEC-07-778F](07-files-editor-and-search.md#mus-spec-07-778f) | The edited-file and blame views of a 340 KB file are windowed and coloured, and an added line keeps its marker. | [`the edited-file and blame views of a file over 256 KB colour their mounted rows`](../../../packages/agent-app/tests/syntax-highlight-778-dom.tsx) |
| [MUS-SPEC-07-837A](07-files-editor-and-search.md#mus-spec-07-837a) | Absolute and ~/ paths are found in inline code and prose with the ~ kept; inline code that is one absolute or ~/ path links whole with its spaces, prose stops at a space; .doc, .xls, .xlsm, .ppt, .odt, .ods, .odp and .rtf are found; URLs and e-mail addresses are not. | [`absolute, ~/ and spaced paths to office files are found in inline code and prose`](../../../packages/agent-app/tests/markdown-file-links.test.ts) |
| [MUS-SPEC-07-837B](07-files-editor-and-search.md#mus-spec-07-837b) | An absolute path inside the chat's folder, in inline code and in prose, renders as the file link, and clicking it opens that file, relative to the folder, in a tab. | [`an absolute path inside the chat's folder becomes the file link and opens the file`](../../../packages/agent-app/tests/reply-file-links-837-dom.tsx) |
| [MUS-SPEC-07-837C](07-files-editor-and-search.md#mus-spec-07-837c) | Existing files outside the chat's folders, named by an absolute path, a ~/ path or an absolute path with spaces, render as the outside-file link for that exact path; each path is checked once. | [`an existing file outside the chat's folders becomes the outside-file link`](../../../packages/agent-app/tests/reply-file-links-837-dom.tsx) |
| [MUS-SPEC-07-837D](07-files-editor-and-search.md#mus-spec-07-837d) | Absolute and ~/ paths that do not exist stay plain text with no link of either kind, and a relative file name still links through the folder as before. | [`a path that does not exist stays plain text, and a relative name still links in the folder`](../../../packages/agent-app/tests/reply-file-links-837-dom.tsx) |
| [MUS-SPEC-07-147A](07-files-editor-and-search.md#mus-spec-07-147a) | Adding `~/project` on a host makes an `ssh://` sidebar folder that is not missing; the file tree, read, full read, save (with the revision check), create, rename, trash, name search, quick open and content search all work on the host’s files, and every call after the first reuses one multiplexed connection. | [`a folder on an SSH host lists, reads, writes and searches its files through one connection`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-07-147B](07-files-editor-and-search.md#mus-spec-07-147b) | When the host goes away, the next file call fails within seconds with a sentence and the host’s state becomes `offline` (an event is sent); when it is back, the next call reconnects and works. | [`a dropped connection shows offline, fails fast and reconnects`](../../../packages/agent-app/tests/ssh-workspaces-147.test.ts) |
| [MUS-SPEC-07-1278A](07-files-editor-and-search.md#mus-spec-07-1278a) | Every line of the 64, 256, 512 and 513 KB files comes back with colour tokens, one row per line; the 1 MB-plus file returns no rows (the viewer then says so, see MUS-SPEC-07-1278D). | [`syntax colours: 64 KB, 256 KB, 512 KB and one line past the read limit are coloured on every line; only past 1 MB does the worker decline`](../../../packages/agent-app/tests/big-files-512-1278.test.ts) |
| [MUS-SPEC-07-1278B](07-files-editor-and-search.md#mus-spec-07-1278b) | Every planted match is found at each size, case is ignored, the matches are in order, and a word on every line stops at the 5,000-match limit and reports that it stopped. | [`Find finds every match at 64 KB, 256 KB, 512 KB and past it, ignores case, and says when it stopped counting at its limit`](../../../packages/agent-app/tests/big-files-512-1278.test.ts) |
| [MUS-SPEC-07-1278C](07-files-editor-and-search.md#mus-spec-07-1278c) | The file shows as source with no notice, the bar counts every planted match as 1/N with no plus, and the common word reads 1/5000+. | [`a 512 KB file: Find counts every match, and a word on every line reads "5000+" instead of a count that looks complete`](../../../packages/agent-app/tests/file-big-512-dom.tsx) |
| [MUS-SPEC-07-1278D](07-files-editor-and-search.md#mus-spec-07-1278d) | The over-1 MB file shows a notice that it is larger than 1 MB and that Find and selection still work; the smaller file and the text file show no notice; Find counts every planted match in the large file. | [`a file past 1 MB says its syntax colours are off, a smaller one and a plain-text file say nothing, and Find still counts the whole file`](../../../packages/agent-app/tests/file-big-512-dom.tsx) |
| [MUS-SPEC-07-1265A](07-files-editor-and-search.md#mus-spec-07-1265a) | The first chat result shows Ctrl+1 and no Mac glyphs. | [`on Linux the search result shortcut reads Ctrl+1`](../../../packages/agent-app/tests/existing-ui-1265-dom.tsx) |
| [MUS-SPEC-07-1265B](07-files-editor-and-search.md#mus-spec-07-1265b) | Document and reply snippets have no Markdown marks and keep the highlight. | [`search snippets read as plain words, without the Markdown marks of a reply or document`](../../../packages/agent-app/tests/existing-ui-1265.test.ts) |
| [MUS-SPEC-07-1231A](07-files-editor-and-search.md#mus-spec-07-1231a) | The comment on "4. Payment" is found again on "5. Payment … 45 days" after a Penalties clause is inserted above it and the wording changes, never on Penalties, and is detached when the clause is removed. | [`a contract comment stays on the Payment clause after the agent inserts a Penalties clause above it`](../../../packages/agent-app/tests/file-anchor-1231.test.ts) |
| [MUS-SPEC-07-1231B](07-files-editor-and-search.md#mus-spec-07-1231b) | All 9 cell comments stay on their rows after 3 rows are inserted; the Hardware comment reads "Budget!C10 (was C7)"; a new column moves it to D10; a deleted row gives no cell; a range keeps its size. | [`all 9 spreadsheet comments stay on their rows after the agent inserts 3 rows, and the label names the new cell`](../../../packages/agent-app/tests/file-anchor-1231.test.ts) |
| [MUS-SPEC-07-1231C](07-files-editor-and-search.md#mus-spec-07-1231c) | A comment saved before anchors loads with no anchor and keeps its text; a malformed anchor is dropped and the comment kept; what a work account receives has only surface, which, label, box, body and id, with no passage, cell value, heading, quote or revision. | [`comments saved before anchors still load, and a work account still receives no file text`](../../../packages/agent-app/tests/file-anchor-1231.test.ts) |
| [MUS-SPEC-07-1231D](07-files-editor-and-search.md#mus-spec-07-1231d) | The second of three identical passages is found again after text is added before them; a 2-character passage is not matched to a different value; extra whitespace in the quote does not matter; a passage on page 2 is found on page 3. | [`a repeated passage is told apart by the text around it, and a short one is never matched approximately`](../../../packages/agent-app/tests/file-anchor-1231.test.ts) |

### Large files

<a id="mus-spec-07-630a"></a>
#### MUS-SPEC-07-630A: A large file loads without freezing the page

- Precondition: A text file of 21,184 lines whose first read was cut short, so the tab offers "Load full file".
- Action: Click "Load full file", scroll by dragging far in one step, and scroll to the end.
- Expected result: The file shows in full, but only a small window of rows is on the page (fewer than 100 rows, fewer than 500 elements). Rows are as tall as in a small file. The table still reports all 21,184 rows to assistive tech. After a big scroll jump the rows under the viewport are drawn in that same frame. No browser task runs longer than 50ms during load, scroll, search and selection. The sideways scroll position does not change when the rows on screen change.
- Test: `packages/agent-app/tests/virtual-file-source.browser.tsx::a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`
- Environment: A real Chrome (headless), started by `tests/run-virtual-file-source.mjs`; `CHROME_PATH` sets the browser. Not part of `test:renderer`; run it by hand.
- Known gaps: One check holds the whole scenario, so 630A, 630B and 630C share one test and one result. The 50ms limit depends on the machine running it.
- Evidence: UNVERIFIED

<a id="mus-spec-07-630b"></a>
#### MUS-SPEC-07-630B: Copy and "Add to chat" still get the real text of a large file

- Precondition: The full 21,184-line file is open and most rows are not on the page.
- Action: Select from near the top to the end; select backwards; end the selection on a gap between rows; use Select All; then use "Add to chat".
- Expected result: Copy returns the exact original text of the whole selected range, including lines that are not on the page, in every case, and Select All copies the entire file. "Add to chat" keeps the selected text (up to 8,000 characters) with the start and end line numbers 1 and 21,184.
- Test: `packages/agent-app/tests/virtual-file-source.browser.tsx::a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`
- Environment: A real Chrome (headless), started by `tests/run-virtual-file-source.mjs`.
- Known gaps: The copy event is sent by the test, not by the operating system's copy command. See 630A for the shared check.
- Evidence: UNVERIFIED

<a id="mus-spec-07-630c"></a>
#### MUS-SPEC-07-630C: Find works across the whole large file

- Precondition: The full 21,184-line file is open. The word "needle" appears on the first and last lines.
- Action: Press Ctrl+F, type "needle", then press Next twice and Previous once.
- Expected result: The count reads 1/2. Next goes to the match on the last line and scrolls it into view, down the file and sideways. The next one goes back to line 1, and Previous returns to the last line. The page stays under 100 rows throughout.
- Test: `packages/agent-app/tests/virtual-file-source.browser.tsx::a 21,184-line file loads in full with bounded rows, and selection, copy and find still work`
- Environment: A real Chrome (headless), started by `tests/run-virtual-file-source.mjs`.
- Known gaps: See 630A for the shared check.
- Evidence: UNVERIFIED

<a id="mus-spec-07-645a"></a>
#### MUS-SPEC-07-645A: The edited-file and blame views of a large file stay light

- Precondition: An 18,000-line file of about 2 MB that the chat's last turn edited in three places (one changed line, one changed line in the middle, one deleted line), with a baseline for that turn and blame data from two commits.
- Action: Open the file; click Undo on the first change, then Keep; press Previous change; select from line 3 to near the end and copy; press Ctrl+F and search; close search; turn on Blame and scroll to the second commit.
- Expected result: Both views draw fewer than 2,000 elements and fewer than 100 rows, and the table still reports every row. Added and removed lines carry their + and − markers. Undo and Keep act on the first change, and the count drops by one. Previous change brings a far-off change into view. Copy returns the exact source text, including rows that are not on the page. Find counts the match in the whole file. In Blame, the first line names its commit and scrolling to line 9,001 shows the second commit's note. The view for a latest-edit patch of a 2 MB file is bounded too, and a small file keeps the full table.
- Test: `packages/agent-app/tests/large-edited-file-dom.tsx::a 2 MB edited file and its blame view stay windowed`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`large-edited-file-dom`).
- Known gaps: linkedom does no layout, so row heights and scroll positions are simulated (21px rows, 600px viewport); the 50ms long-task limit is not measured here (run the headless Chrome check for that). Syntax colour in these two views is covered by MUS-SPEC-07-778F.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778a"></a>
#### MUS-SPEC-07-778A: A source up to the 512 KB read limit is syntax coloured

- Precondition: A TypeScript source of 200 KB, and another of 512 KB, both with block comments that run across many lines.
- Action: Ask the highlight worker to colour each source in one request.
- Expected result: Both come back with colour tokens and one row of tokens per line. A source over 96 KB used to come back with no tokens at all.
- Test: `packages/agent-app/tests/syntax-highlight-778.test.ts::a source past 96 KB, up to the 512 KB read limit, is coloured`
- Environment: Node, with the real worker module and the real grammars; no browser.
- Known gaps: The worker's message loop is driven directly, not through a browser Worker.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778b"></a>
#### MUS-SPEC-07-778B: A big source is coloured in blocks, only as far as a view asks, with the same colours

- Precondition: A TypeScript source of about 400 KB opened as a document in the worker.
- Action: Ask for the first block, then for blocks 40 and 41, then ask for a document the worker does not hold, then close the document and ask again.
- Expected result: The first request returns only the first block. The later window needs no source sent again. Every line has exactly the tokens one pass over the whole source gives, including lines after a block comment that began in an earlier block. An unknown or closed document is reported as missing.
- Test: `packages/agent-app/tests/syntax-highlight-778.test.ts::a big source is tokenised in blocks that match one pass, and blocks come only as far as they are asked for`
- Environment: Node, with the real worker module and the real grammars; no browser.
- Known gaps: Timing is not asserted here; the long-task budget is measured by the headless Chrome check in MUS-SPEC-07-630A.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778c"></a>
#### MUS-SPEC-07-778C: Find keeps the syntax colours and marks the matches

- Precondition: A 340 KB source file that opens windowed, and a small source file holding "beta" three times, each open in a file tab with Find.
- Action: Press Cmd+F in the large file and search for a word on a line far below the first screen; then do the same in the small file.
- Expected result: The matches are marked inside the source rows, the current match is marked as current, and the rows keep their colours. No plain-text view replaces the source. The large file stays under 100 rows. The text is unchanged.
- Test: `packages/agent-app/tests/syntax-highlight-778-dom.tsx::Find keeps the colours and marks the matches, in a windowed file and in a small one`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`syntax-highlight-778-dom`), with a stand-in highlight worker.
- Known gaps: The real colours come from the worker (MUS-SPEC-07-778A and MUS-SPEC-07-778B); here the stand-in gives every token one colour. The look of the marks is checked by the screenshots in the pull request, not by the test.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778d"></a>
#### MUS-SPEC-07-778D: .cjs, .mjs, .cts and .mts files are coloured, and every known extension maps to a grammar

- Precondition: The file extensions the app already treats as code or markup in its file icons and Markdown file links.
- Action: Resolve the language of a file with each extension, and compare it with the grammars the worker can load.
- Expected result: `.cjs` and `.mjs` are JavaScript, `.cts` and `.mts` are TypeScript, and every listed extension maps to a language other than plain text that the worker has a grammar for.
- Test: `packages/agent-app/tests/syntax-highlight-778.test.ts::.cjs, .mjs, .cts and .mts highlight as JavaScript or TypeScript and every known extension maps to a grammar`
- Environment: Node; no browser.
- Known gaps: The list of extensions is the one in the test; a new extension has to be added to it.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778e"></a>
#### MUS-SPEC-07-778E: A file over the old 96 KB limit is coloured in the file view, only on the rows that are mounted

- Precondition: A 340 KB source file, which opens as windowed rows.
- Action: Open the file, then scroll far down.
- Expected result: The mounted rows are coloured, and so are the rows far down once scrolled to. The page stays under 100 rows and 1,500 elements. The file is never sent to the worker as one source to colour in one pass; its source is sent once and later windows ask only for the blocks under them.
- Test: `packages/agent-app/tests/syntax-highlight-778-dom.tsx::a file past the old 96 KB colour limit is coloured, and only the mounted rows are coloured and asked for`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`syntax-highlight-778-dom`), with a stand-in highlight worker; the real-Chrome check in MUS-SPEC-07-630A covers timing.
- Known gaps: linkedom does no layout, so row heights and scroll are simulated.
- Evidence: UNVERIFIED

<a id="mus-spec-07-778f"></a>
#### MUS-SPEC-07-778F: The edited-file and blame views of a file over 256 KB are coloured

- Precondition: A 340 KB source file with a latest-edit patch, and the same file in the blame view.
- Action: Open each view.
- Expected result: Both views are windowed (under 100 rows, under 2,000 elements) and their mounted rows are coloured. An added line keeps its marker and its colour.
- Test: `packages/agent-app/tests/syntax-highlight-778-dom.tsx::the edited-file and blame views of a file over 256 KB colour their mounted rows`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`syntax-highlight-778-dom`), with a stand-in highlight worker.
- Known gaps: The cumulative review (turn baseline) view uses the same rows and window as the latest-edit view but is not opened here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-276a"></a>
#### MUS-SPEC-07-276A: A refreshed spreadsheet selects its first cell, however slow the paint

- Precondition: A spreadsheet preview is open with a cell selected on its second page. The machine is slow: the screen update after a refresh arrives later than a fixed 40 ms wait.
- Action: The file changes on disk, so the preview receives a new revision with a single short row.
- Expected result: Once the update lands, the preview shows page 1 and its first cell is the selected one. The check waits for that cell to appear; it does not pass or fail on a fixed delay.
- Test: `packages/agent-app/tests/renderer-lifecycle.tsx::refreshed sheet selects its first available cell`
- Environment: linkedom DOM suite run by `scripts/test-renderer.mjs`.
- Known gaps: A slow machine is simulated by making the refreshed rows costly to read. Real runner load is not reproduced.
- Evidence: UNVERIFIED

### Editing a file in the pane

<a id="mus-spec-07-559a"></a>
#### MUS-SPEC-07-559A: A file that is not valid UTF-8 is not offered for editing

- Precondition: A file holds bytes that are not valid UTF-8, so reading it replaced them with substitute characters.
- Action: Open the file in the editor.
- Expected result: The editor says it cannot edit the file and offers no text box and no Save button, so the original bytes cannot be overwritten.
- Test: `packages/agent-app/tests/file-editor-safety-dom.tsx::a file that is not valid UTF-8 is not offered for editing`
- Environment: Node and linkedom: a DOM suite with the real FileEditor and a fake bridge; no files on disk.
- Known gaps: The bridge is faked, so the real read that sets the warning is not run here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-559b"></a>
#### MUS-SPEC-07-559B: A file past the full-read limit is not offered for editing

- Precondition: A file is larger than the full-read limit, so only the start of it was read.
- Action: Open the file in the editor.
- Expected result: The editor says the file is too large to edit and offers no text box, so a save cannot cut the file short on disk.
- Test: `packages/agent-app/tests/file-editor-safety-dom.tsx::a file larger than the full-read limit is not offered for editing`
- Environment: Node and linkedom: a DOM suite with the real FileEditor and a fake bridge; no files on disk.
- Known gaps: The bridge is faked, so the real size limit is not run here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-559c"></a>
#### MUS-SPEC-07-559C: Text typed while a save finishes is kept

- Precondition: A file is open with an edit, and the user has clicked Save, but the write has not finished.
- Action: Type more text, then let the write finish.
- Expected result: The box still shows the newly typed text, the saved text becomes the baseline, and the editor shows Unsaved changes for the extra text.
- Test: `packages/agent-app/tests/file-editor-safety-dom.tsx::text typed while a save is in flight is kept`
- Environment: Node and linkedom: a DOM suite with the real FileEditor and a fake bridge whose write is finished by the test; no files on disk.
- Known gaps: The write is faked, so no real file is saved.
- Evidence: UNVERIFIED

<a id="mus-spec-07-559d"></a>
#### MUS-SPEC-07-559D: A failed Discard and reload keeps the conflict notice and shows the error

- Precondition: A save found the file changed on disk, so the conflict banner is showing, and the file can no longer be read.
- Action: Click Discard your edit and reload.
- Expected result: The conflict banner stays, the error is shown, and there is no unhandled rejection.
- Test: `packages/agent-app/tests/file-editor-safety-dom.tsx::a failed Discard and reload keeps the conflict banner and shows the error`
- Environment: Node and linkedom: a DOM suite with the real FileEditor and a fake bridge that fails the read; no files on disk.
- Known gaps: The read failure is faked with a plain error message.
- Evidence: UNVERIFIED

### Reading, saving and searching files

<a id="mus-spec-07-562a"></a>
#### MUS-SPEC-07-562A: A preview cut inside a character shows no false encoding warning

- Precondition: A text file made of 3-byte characters is longer than the preview limit, so the cut lands inside a character.
- Action: Read the file for a preview through the real file reader.
- Expected result: The preview is marked as cut short, shows no encoding warning and holds no replacement character at the end.
- Test: `packages/agent-app/tests/main-ipc-files.test.ts::a valid UTF-8 file cut at the preview limit is not reported as having an encoding problem`
- Environment: Node test runner; real files in a temp folder.
- Known gaps: Only the preview read is tested; the full read (used by the editor) has the same cut-off code but no test.
- Evidence: UNVERIFIED

<a id="mus-spec-07-562b"></a>
#### MUS-SPEC-07-562B: Saving a file keeps its permissions

- Precondition: A shell script in a temp folder has mode 755.
- Action: Read it, then save new text with the real file writer.
- Expected result: The save works with no conflict and the file is still mode 755.
- Test: `packages/agent-app/tests/main-ipc-files.test.ts::saving a file keeps its permissions, so a script stays executable`
- Environment: Node test runner; real files in a temp folder. Skipped on Windows, where modes do not apply.
- Known gaps: Does not run on Windows.
- Evidence: UNVERIFIED

<a id="mus-spec-07-562c"></a>
#### MUS-SPEC-07-562C: Content search lists paths relative to the folder

- Precondition: A folder holds sub/a.txt with the word needle in it, and ripgrep is installed.
- Action: Search the folder for needle.
- Expected result: The one result has the path sub/a.txt, the same path the file tree uses.
- Test: `packages/agent-app/tests/main-ipc-files.test.ts::content search returns folder-relative paths whether or not ripgrep is installed`
- Environment: Node test runner; real files in a temp folder; ripgrep on the PATH (the test is skipped without it).
- Known gaps: Only runs when ripgrep is installed; the built-in search is not covered by this test.
- Evidence: UNVERIFIED

<a id="mus-spec-07-562d"></a>
#### MUS-SPEC-07-562D: A folder at a drive root still resolves paths inside it

- Precondition: A folder is registered at the filesystem root, such as / or D:\.
- Action: Resolve the path usr inside that folder.
- Expected result: The path resolves to the root joined with usr. It is not refused as escaping the folder.
- Test: `packages/agent-app/tests/main-ipc-files.test.ts::a folder registered at a filesystem root still resolves paths inside it`
- Environment: Node test runner; reads the real filesystem root, no files are written.
- Known gaps: Calls the path resolver, not a list, read or search through the app.
- Evidence: UNVERIFIED

### Moving, renaming and searching with regular expressions

<a id="mus-spec-07-563a"></a>
#### MUS-SPEC-07-563A: Moving a folder into itself gives a plain error

- Precondition: A workspace has a folder named a.
- Action: Move a to a/b with the real file mover.
- Expected result: The move is refused with the message "A folder cannot be moved into itself.", not a raw system error.
- Test: `packages/agent-app/tests/file-operations.test.ts::a folder cannot be moved into itself and says so plainly`
- Environment: Node test runner; real files in a temp folder.
- Known gaps: Calls the file mover, not the Files pane that shows the message.
- Evidence: UNVERIFIED

<a id="mus-spec-07-563b"></a>
#### MUS-SPEC-07-563B: A rename that only changes capitals works

- Precondition: A workspace on a case-insensitive disk has a file Readme.md holding "keep" and a folder Docs.
- Action: Move Readme.md to README.md and Docs to docs.
- Expected result: Both moves work. The folder lists README.md and docs and no longer lists the old names, and the file still holds "keep".
- Test: `packages/agent-app/tests/file-operations.test.ts::renaming a file or folder to a different capitalisation works on case-insensitive disks`
- Environment: Node test runner; real files in a temp folder.
- Known gaps: On a case-sensitive disk the test checks the disk first and then does nothing, so it proves nothing there. On such a disk the two names are different items and a plain move already works.
- Evidence: UNVERIFIED

<a id="mus-spec-07-563c"></a>
#### MUS-SPEC-07-563C: A regular expression that backtracks without end is stopped at the search limit

- Precondition: A folder holds a file whose one line is 34 letter a followed by a bang, and ripgrep is not available, so the built-in search is used.
- Action: Search the folder contents with the regular expression ^(a+)+$.
- Expected result: The search returns in less than 8 seconds and the result is marked as partial, instead of freezing the app.
- Test: `packages/agent-app/tests/content-search-regex.test.ts::a catastrophic regular expression is cut off at the search deadline`
- Environment: Node test runner; real files in a temp folder; the PATH is emptied so the built-in search runs.
- Known gaps: Does not cover ripgrep, which has its own time limit. The test allows up to 8 seconds, so it is slow when it passes.
- Evidence: UNVERIFIED

### Quick open and file watching

<a id="mus-spec-07-565a"></a>
#### MUS-SPEC-07-565A: Quick open finds a file created after the first search

- Precondition: A folder is open and Quick open has already searched it once (result: none).
- Action: Create `fresh-notes.md` in the folder, then search Quick open for "fresh".
- Expected result: The search returns `fresh-notes.md`, not a list up to 30 seconds old.
- Test: `packages/agent-app/tests/quick-open-fresh.test.ts::quick open finds a file created after its first search`
- Environment: Node test runner; no network, no provider. Real agent service with a fake provider and a temp folder.
- Known gaps: Covers a file created through Muster. A file added by another app depends on the folder watcher, which is covered by the watcher cases.
- Evidence: UNVERIFIED

<a id="mus-spec-07-565b"></a>
#### MUS-SPEC-07-565B: Generated caches do not refresh the file tree

- Precondition: A watched folder holds `.next`, `.turbo` and `__pycache__` folders.
- Action: A build writes a file into each of them and the watcher waits past its quiet time.
- Expected result: No change notice is sent, so the Files pane and Changes list do not refresh.
- Test: `packages/agent-app/tests/workspace-watch.test.ts::always-generated caches (.next, .turbo, __pycache__) never trigger refreshes`
- Environment: Node test runner; no network, no provider. Real file watcher on a temp folder.
- Known gaps: Depends on the system file watcher; not run on Windows or Linux here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-565c"></a>
#### MUS-SPEC-07-565C: Git-ignored build output does not refresh the file tree

- Precondition: A git repository ignores `dist/` and `/target` and the folder is watched.
- Action: A build writes 20 files into each ignored folder, then a source file is written.
- Expected result: The build files send no change notice; the source file does.
- Test: `packages/agent-app/tests/workspace-watch.test.ts::a git-ignored dist/ or target/ does not refresh; source files still do`
- Environment: Node test runner; no network, no provider. Needs `git` installed; the test skips itself when it is missing. Real file watcher on a temp repository.
- Known gaps: The test skips itself when git is missing, so a green run without git proves nothing.
- Evidence: UNVERIFIED

<a id="mus-spec-07-565d"></a>
#### MUS-SPEC-07-565D: Ignoring a build folder in .gitignore takes effect at once

- Precondition: A watched repository has a `dist/` folder that is not ignored yet; a change in it sends a notice.
- Action: Add `dist/` to `.gitignore` (which itself sends one notice), then write another file into `dist/`.
- Expected result: The new file in `dist/` sends no notice.
- Test: `packages/agent-app/tests/workspace-watch.test.ts::ignoring dist/ in .gitignore takes effect without re-watching the folder`
- Environment: Node test runner; no network, no provider. Needs `git`; the test skips itself when it is missing. Real file watcher on a temp repository.
- Known gaps: The test skips itself when git is missing. The case that a committed dist/ keeps refreshing already passes on main, so it is not linked.
- Evidence: UNVERIFIED

<a id="mus-spec-07-572a"></a>
#### MUS-SPEC-07-572A: Search words named like object keys are plain text

- Precondition: No setup.
- Action: Parse the search text constructor:foo, toString:foo, __proto__:foo, hasOwnProperty:foo, valueOf:foo and the in: form of each.
- Expected result: Each stays in the all scope with its text unchanged.
- Test: `packages/agent-app/tests/protocol-bughunt.test.ts::search scope prefixes named after Object.prototype keys are plain words`
- Environment: Node test runner; no network.
- Known gaps: Tests the query parser. It does not type into the search box.
- Evidence: UNVERIFIED

### Content search and in-file find

<a id="mus-spec-07-33a"></a>
#### MUS-SPEC-07-33A: Ripgrep content search returns path, line and text for each hit

- Precondition: A folder with three text files holding "Needle", "needle", "NEEDLE" and a literal "ne+dle", and ripgrep installed.
- Action: Search for "needle" (case ignored), then with Match case on, then "ne+dle" as plain text and as a regular expression, then a search scoped to a sub-folder.
- Expected result: Each hit has its file, line number and line text. Match case keeps only the exact capitalisation. A plain search treats + as text; a regular expression treats it as a repeat. A search with no hit returns an empty, complete result. A sub-folder search reports paths relative to that sub-folder.
- Test: `packages/agent-app/tests/content-search-ripgrep.test.ts::ripgrep content search returns path, line and text, honouring case and literal or regex modes`
- Environment: Node test runner with real files in a temp folder and the real `rg` binary. The test is skipped, and says so, on a machine without ripgrep.
- Known gaps: Ripgrep reports paths as `./src/a.txt`; the test strips the leading `./` before comparing. Whether the UI shows that prefix is not checked here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33b"></a>
#### MUS-SPEC-07-33B: Ripgrep content search stops at 500 matches and says so

- Precondition: A folder whose files hold 900 matching lines, and another with one 900-character matching line, and ripgrep installed.
- Action: Search each folder.
- Expected result: The first returns exactly 500 matches and is marked partial. The second returns one match clipped to 500 characters and is not marked partial.
- Test: `packages/agent-app/tests/content-search-ripgrep.test.ts::ripgrep content search stops at 500 matches, reports truncation and clips long lines`
- Environment: Node test runner with real files in a temp folder and the real `rg` binary; skipped on a machine without ripgrep.
- Known gaps: The 5-second time limit is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33c"></a>
#### MUS-SPEC-07-33C: Cancelling a ripgrep search ends it early

- Precondition: A folder of 3000 files, 300 of them matching, and ripgrep installed.
- Action: Run a search with a request id and cancel that id while it runs, then cancel the finished id, then search again with the same id.
- Expected result: The cancelled search ends early with fewer than 300 matches and is marked partial. Cancelling an id that is over does nothing. The same id then returns all 300 matches, not partial.
- Test: `packages/agent-app/tests/content-search-ripgrep.test.ts::cancelling a ripgrep content search ends it early as truncated and frees the request id`
- Environment: Node test runner with real files in a temp folder and the real `rg` binary; skipped on a machine without ripgrep.
- Known gaps: The test cancels on every event-loop turn because the request registers itself at a moment the test cannot see. It shows that a cancel ends the search, not that one landing at an exact instant does.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33d"></a>
#### MUS-SPEC-07-33D: Content search works without ripgrep

- Precondition: The same three text files as case A, and no `rg` on the PATH.
- Action: Run the same searches as case A (Match case on a regular expression search), plus a regular expression that is not valid.
- Expected result: The hits match case A, with paths such as `src/a.txt`. An invalid regular expression is refused with "Invalid regular expression.".
- Test: `packages/agent-app/tests/content-search-fallback.test.ts::content search without ripgrep walks the folder for matches, case modes and regular expressions`
- Environment: Node test runner with real files in a temp folder; the test empties PATH so ripgrep cannot be found.
- Known gaps: Match case on a plain (non-regular-expression) search is not asserted: the walk ignores it today, which is reported as its own issue. Does not run the two engines on one folder to compare them; each has its own cases.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33e"></a>
#### MUS-SPEC-07-33E: Content search skips build folders and binaries and stays inside the folder

- Precondition: A folder with matching text in node_modules, .git, dist, build, a binary file, a link to a folder outside, and one ordinary file; no `rg` on the PATH.
- Action: Search for the text, then search with a path that leaves the folder, an empty query and a 513-character query.
- Expected result: Only the ordinary file is found. The escaping path is refused, and both bad queries are refused with "Enter a search of 1–512 characters.".
- Test: `packages/agent-app/tests/content-search-fallback.test.ts::content search skips build folders and binary files, and stays inside the folder`
- Environment: Node test runner with real files in a temp folder; no ripgrep.
- Known gaps: Ripgrep's own skipping (it applies its default ignore rules) is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33f"></a>
#### MUS-SPEC-07-33F: Content search without ripgrep stops at 500 matches and says so

- Precondition: The same two folders as case B; no `rg` on the PATH.
- Action: Search each folder.
- Expected result: The first returns exactly 500 matches and is marked partial. The second returns one match clipped to 500 characters and is not marked partial.
- Test: `packages/agent-app/tests/content-search-fallback.test.ts::content search without ripgrep stops at 500 matches, reports truncation and clips long lines`
- Environment: Node test runner with real files in a temp folder; no ripgrep.
- Known gaps: The 5-second limit and the 20,000-file limit are not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33g"></a>
#### MUS-SPEC-07-33G: Cancelling a search without ripgrep stops the walk early

- Precondition: A folder of 200 sub-folders, each holding one matching file; no `rg` on the PATH.
- Action: Run a search with a request id and cancel that id while it runs, then search again with the same id.
- Expected result: The cancelled search ends early with fewer than 200 matches and is marked partial. The same id then returns all 200 matches, not partial.
- Test: `packages/agent-app/tests/content-search-fallback.test.ts::cancelling a content search without ripgrep stops the walk early as truncated and frees the request id`
- Environment: Node test runner with real files in a temp folder; no ripgrep.
- Known gaps: Same as case C: the cancel is sent on every event-loop turn.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33h"></a>
#### MUS-SPEC-07-33H: Cmd+F opens Find and shows the match count

- Precondition: A source file tab is open and holds "beta" three times, in three capitalisations.
- Action: Press Cmd+F, type "beta", then type text that is not in the file.
- Expected result: The Find bar opens and the browser's own find does not. "beta" shows 1/3 with all three marked and the first current. Text that is not there shows 0/0, and Next and Previous are disabled.
- Test: `packages/agent-app/tests/file-find-dom.tsx::Cmd+F opens Find in the open file and typing shows the match count with every match marked`
- Environment: DOM suite (linkedom) with a stubbed bridge; no file system.
- Known gaps: Typing is done by calling the input's React change handler, because linkedom does not deliver input events. Scrolling to the current match is not checked.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33i"></a>
#### MUS-SPEC-07-33I: Next, Previous and Enter step through matches

- Precondition: Find is open on the file from case H with "beta" typed (1/3).
- Action: Click Next three times, click Previous, press Enter and Shift+Enter, switch Wrap around off and click Next, then edit the search.
- Expected result: The count steps 2/3, 3/3, then wraps to 1/3. Previous from the first goes to 3/3. Enter is Next and Shift+Enter is Previous. With wrap off, Next stays on the last match. Editing the search returns to the first match.
- Test: `packages/agent-app/tests/file-find-dom.tsx::Next, Previous and Enter step through the matches and wrap around, and Wrap around off stops at the ends`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-07-33j"></a>
#### MUS-SPEC-07-33J: Escape and Close find close the bar

- Precondition: Find is open on the file from case H with "beta" typed.
- Action: Press Escape, press Ctrl+F, then click Close find.
- Expected result: Escape closes the bar and the file shows as highlighted source again. Ctrl+F opens it with "beta" still in the box. Close find closes it again.
- Test: `packages/agent-app/tests/file-find-dom.tsx::Escape and Close find close the Find bar and show the file as source again`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Links to files named in a reply

<a id="mus-spec-07-837a"></a>
#### MUS-SPEC-07-837A: Absolute, ~/ and spaced paths to office files are found in a reply

- Precondition: Reply text that names files as inline code and in prose: absolute paths, `~/` paths, an absolute path under "Application Support", and files ending in .doc, .xls, .xlsm, .ppt, .odt, .ods, .odp and .rtf, next to a URL and an e-mail address.
- Action: Parse the inline code values and the prose with the reply's file-link finder.
- Expected result: Each path is found with its leading `/` or `~/` kept. Inline code that is entirely one absolute or `~/` path with a known extension is found whole, spaces included, with its line number. In prose a path stops at a space. Every listed office, OpenDocument and RTF extension is found. URLs and e-mail addresses are not found.
- Test: `packages/agent-app/tests/markdown-file-links.test.ts::absolute, ~/ and spaced paths to office files are found in inline code and prose`
- Environment: Node test runner; no DOM.
- Known gaps: This is the parser only; whether a found path becomes a link is MUS-SPEC-07-837B to 837D. A prose path with spaces is still cut at the first space, by design.
- Evidence: UNVERIFIED

<a id="mus-spec-07-837b"></a>
#### MUS-SPEC-07-837B: An absolute path inside the chat's folder opens the file in the pane

- Precondition: A chat whose folder is `/Users/me/work`, holding `out/report.pdf`.
- Action: Render a reply that names `/Users/me/work/out/report.pdf` in inline code and in prose, then click the link.
- Expected result: Both mentions render as the file link (the same link a relative mention gets). Clicking one opens a file tab for `out/report.pdf` in that folder.
- Test: `packages/agent-app/tests/reply-file-links-837-dom.tsx::an absolute path inside the chat's folder becomes the file link and opens the file`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`reply-file-links-837-dom`, split build), the real reply renderer and store, with a stubbed bridge that answers the file checks.
- Known gaps: The host's file check is stubbed; the real check is the `files.external.inspect` handler. The look of the link is unchanged and not checked here.
- Evidence: UNVERIFIED

<a id="mus-spec-07-837c"></a>
#### MUS-SPEC-07-837C: An existing file outside the chat's folders becomes the outside-file link

- Precondition: The same chat. Files exist at `~/.muster-work/x/muster-memory.xlsx` and `/Users/me/Library/Application Support/Muster Agent/out/deck.pptx`, outside its folder.
- Action: Render a reply that names the `~/` file in inline code and in prose, and the "Application Support" file in inline code.
- Expected result: Each renders as the outside-file link (the one whose menu offers View read-only, Reveal and Open with), labelled with the full path, spaces included, and a prose mention keeps its `~` in the text. Each distinct path is checked with the host once.
- Test: `packages/agent-app/tests/reply-file-links-837-dom.tsx::an existing file outside the chat's folders becomes the outside-file link`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`reply-file-links-837-dom`, split build), with a stubbed bridge.
- Known gaps: The menu's actions are covered by the existing outside-file link; this case checks only which link a mention becomes.
- Evidence: UNVERIFIED

<a id="mus-spec-07-837d"></a>
#### MUS-SPEC-07-837D: A path that does not exist stays plain text

- Precondition: The same chat. Nothing exists at `/Users/me/nowhere/ghost.docx` or `~/gone/old.xls`; `notes.md` exists in the folder.
- Action: Render a reply that names the two missing paths and the relative name `notes.md`.
- Expected result: The missing paths render as plain text with no file link and no outside-file link. `notes.md` renders as the file link, found through the folder as before.
- Test: `packages/agent-app/tests/reply-file-links-837-dom.tsx::a path that does not exist stays plain text, and a relative name still links in the folder`
- Environment: linkedom DOM suite in `scripts/test-renderer.mjs` (`reply-file-links-837-dom`, split build), with a stubbed bridge.
- Known gaps: An inline-code mention that resolves to nothing shows its file name, as before this change, not the full path.
- Evidence: UNVERIFIED

### Folders on an SSH host (#147)

<a id="mus-spec-07-147a"></a>
#### MUS-SPEC-07-147A: A folder on an SSH host lists, reads, writes and searches its files through one connection

- Precondition: A trusted, connected host with `~/project` holding README.md, src/app.ts and .git.
- Action: Add the folder, then list, read, save, save again with the old revision, create a file and a folder, rename, trash, search names, quick open and search content.
- Expected result: The folder path is `ssh://devbox/<real path>`; the listing has src before README.md and hides .git; the save lands on the host and a stale save reports a conflict; create, rename and trash change the host’s files (trash moves to the host’s Trash); searches find README.md and the `hello` line; the stand-in logged one new connection for all of it.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::a folder on an SSH host lists, reads, writes and searches its files through one connection`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: Live file watching is not offered for remote folders yet: the tree refreshes when asked.
- Evidence: UNVERIFIED

<a id="mus-spec-07-147b"></a>
#### MUS-SPEC-07-147B: A dropped connection shows offline, fails fast and reconnects

- Precondition: A remote folder on a connected host.
- Action: Drop the connection and make the host unreachable, list the folder, then bring the host back and list again.
- Expected result: The first list rejects in under 5 seconds with a "could not reach" sentence, a `remoteChanged` event carries `offline`; the second list succeeds and the state is `connected` again.
- Test: `packages/agent-app/tests/ssh-workspaces-147.test.ts::a dropped connection shows offline, fails fast and reconnects`
- Environment: Node test runner with the real agent service, a temp data folder and a temp HOME; a stand-in `ssh` and `ssh-keyscan` on PATH (`tests/fixtures/fake-ssh/`) that run the remote commands under /bin/sh on this machine. No network, no real host.
- Known gaps: The automatic retry timer is not waited for; reconnecting on the next call is what is checked.
- Evidence: UNVERIFIED

<a id="mus-spec-07-954a"></a>
#### MUS-SPEC-07-954A: a new workspace searches files and URLs and exposes Git before opening a tab

- Precondition: A chat in a repository with a modified source file and renamed documentation.
- Action: Open the resource pane, search, then inspect Git changes.
- Expected result: The address field resolves local file matches and URLs. Escape clears the query. Git opens the current folder directly in review and existing launches remain available.
- Test: `packages/agent-app/tests/resource-pane-components.tsx::a new workspace searches files and URLs and exposes Git before opening a tab`
- Environment: Renderer harness and separate local Electron walkthrough.
- Known gaps: No hosted repository mutation.
- Evidence: UNVERIFIED

<a id="mus-spec-07-959b"></a>
#### MUS-SPEC-07-959B: Clipboard feedback on a rendered file

- Precondition: A Markdown document in the workspace.
- Action: Copy the document once successfully, then with a clipboard failure.
- Expected result: The confirmation check appears only after a successful copy. Failure has a distinct accessible message and no success check.
- Test: `packages/agent-app/tests/file-viewer-parity.tsx::the document copy glyph confirms only a successful clipboard write`
- Environment: Renderer and a controlled clipboard bridge.
- Known gaps: No global clipboard changes.
- Evidence: UNVERIFIED

### Big files to 512 KB and past (1278)

<a id="mus-spec-07-1278a"></a>
#### MUS-SPEC-07-1278A: Syntax colours at 64 KB, 256 KB, 512 KB and just past the read limit; only past 1 MB does the worker decline

- Precondition: Files of 64 KB, 256 KB, 512 KB and 513 KB of TypeScript, and one of 1 MB plus a line, with the real highlighter worker (the shipped shiki grammars, bundled).
- Action: Ask the worker for the colour tokens of each file.
- Expected result: Every line of the 64, 256, 512 and 513 KB files comes back with colour tokens, one row per line; the 1 MB-plus file returns no rows (the viewer then says so, see MUS-SPEC-07-1278D).
- Test: `packages/agent-app/tests/big-files-512-1278.test.ts::syntax colours: 64 KB, 256 KB, 512 KB and one line past the read limit are coloured on every line; only past 1 MB does the worker decline`
- Environment: Node 24 on macOS, real worker and real pipeline, no mocked engine.
- Known gaps: Measured on a developer Mac (Node 24, one run, worker cold): 0.52 s at 64 KB, 0.93 s at 256 KB, 1.46 s at 512 KB and 1.60 s at 513 KB; earlier runs gave 0.26 s, 0.76 s, 1.4 to 1.8 s and 1.6 to 1.8 s, so treat the figures as a range. No mocked engine. Not a browser run; the mounted-row colouring is MUS-SPEC-07-778E.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/big-files-512-1278.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 291b33fc04487b48aafee2147238ea6d0d252840

<a id="mus-spec-07-1278b"></a>
#### MUS-SPEC-07-1278B: Find counts every match in a 64 KB to 512 KB-plus file, ignores case, and says when it stopped at its limit

- Precondition: The same four sizes of file with a word planted at known lines.
- Action: Run the Find matcher with a lower-case query.
- Expected result: Every planted match is found at each size, case is ignored, the matches are in order, and a word on every line stops at the 5,000-match limit and reports that it stopped.
- Test: `packages/agent-app/tests/big-files-512-1278.test.ts::Find finds every match at 64 KB, 256 KB, 512 KB and past it, ignores case, and says when it stopped counting at its limit`
- Environment: Node 24 on macOS, real worker and real pipeline, no mocked engine.
- Known gaps: Measured: 0 ms (under 1 ms) at 64, 256, 512 and 513 KB. This is the matcher, not the Find bar; the bar is MUS-SPEC-07-1278C.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/big-files-512-1278.test.ts; exit 0; 5 passed, 0 failed, 0 skipped; commit 291b33fc04487b48aafee2147238ea6d0d252840

<a id="mus-spec-07-1278c"></a>
#### MUS-SPEC-07-1278C: A 512 KB file: Find counts every match, and says "5000+" rather than a count that looks complete

- Precondition: A 512 KB TypeScript file open in the file viewer (real FileTab, jsdom DOM, the real file store).
- Action: Press Cmd+F, type a word planted a few times, then a word on every line.
- Expected result: The file shows as source with no notice, the bar counts every planted match as 1/N with no plus, and the common word reads 1/5000+.
- Test: `packages/agent-app/tests/file-big-512-dom.tsx::a 512 KB file: Find counts every match, and a word on every line reads "5000+" instead of a count that looks complete`
- Environment: jsdom with the real file viewer and store.
- Known gaps: jsdom, not a real browser: the virtual-row behaviour and scroll to a match in a real Chrome is covered by `node tests/run-virtual-file-source.mjs` (2,054,861 bytes, 21,184 lines, 118 DOM nodes after versus 63,554 before, no long task, 44 ms versus 318 ms), which is a separate run. Not a phone.
- Evidence: local; cd packages/agent-app && esbuild tests/file-big-512-dom.tsx (bundle, node, esm, packages external) to dist/tests/file-big-512-dom.mjs, then MUSTER_DEVICE_PLATFORM=darwin node dist/tests/file-big-512-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit 291b33fc04487b48aafee2147238ea6d0d252840

<a id="mus-spec-07-1278d"></a>
#### MUS-SPEC-07-1278D: A file past 1 MB says its syntax colours are off and Find still counts the whole file

- Precondition: A TypeScript file just over 1 MB, one under it, and a plain-text file, open in the file viewer.
- Action: Open each, then Find a planted word in the large one.
- Expected result: The over-1 MB file shows a notice that it is larger than 1 MB and that Find and selection still work; the smaller file and the text file show no notice; Find counts every planted match in the large file.
- Test: `packages/agent-app/tests/file-big-512-dom.tsx::a file past 1 MB says its syntax colours are off, a smaller one and a plain-text file say nothing, and Find still counts the whole file`
- Environment: jsdom with the real file viewer and store.
- Known gaps: jsdom, not a real browser. Colours past 1 MB stay off by design (MAX_HIGHLIGHT_SOURCE); the notice replaced a silent plain render.
- Evidence: local; cd packages/agent-app && esbuild tests/file-big-512-dom.tsx (bundle, node, esm, packages external) to dist/tests/file-big-512-dom.mjs, then MUSTER_DEVICE_PLATFORM=darwin node dist/tests/file-big-512-dom.mjs; exit 0; 2 passed, 0 failed, 0 skipped; commit 291b33fc04487b48aafee2147238ea6d0d252840

<a id="mus-spec-07-1265a"></a>
#### MUS-SPEC-07-1265A: On Windows and Linux the search result shortcut reads Ctrl+1

- Precondition: Search (⌘K) open on Linux with a chat that matches by message content.
- Action: Type "migration".
- Expected result: The chat row's shortcut reads "Ctrl+1", and no shortcut in the list shows ⌘, ⌥ or ⇧.
- Test: `packages/agent-app/tests/existing-ui-1265-dom.tsx::on Linux the search result shortcut reads Ctrl+1`
- Environment: Node script with a fake DOM (linkedom), the platform pinned to Linux and the clock to India (UTC+5:30); the real components and store; no Electron.
- Known gaps: Command rows use the same formatter; their Linux label is read in spotlight-palette-dom.
- Evidence: UNVERIFIED

<a id="mus-spec-07-1265b"></a>
#### MUS-SPEC-07-1265B: Search snippets read as plain words, without Markdown marks

- Precondition: A project task with a Markdown document and an agent reply in Markdown (heading, bold, list, link, code, quote).
- Action: Search the workspace for "cookie".
- Expected result: The document and comment snippets read "Plan Replace the session cookie before the redirect." and "Findings A stale cookie loops the redirect (trace). …" with no #, *, `, > or link targets; underscores inside a word stay; "cookie" is still highlighted.
- Test: `packages/agent-app/tests/existing-ui-1265.test.ts::search snippets read as plain words, without the Markdown marks of a reply or document`
- Environment: Node 24, the real runtime service with a fake provider (wave3 harness); no Electron.
- Known gaps: The palette rendering of the snippet is not driven here; the chat search uses the same snippet builder as the comment rows.
- Evidence: UNVERIFIED

<a id="mus-spec-07-1231a"></a>
#### MUS-SPEC-07-1231A: A file comment stays on its text after the file changes

- Precondition: A converted contract is open in the file viewer. A comment is made on the selected clause "4. Payment. Buyer pays each invoice within 30 days."
- Action: The agent inserts a "4. Penalties" clause above it, renumbers, and changes 30 to 45 days. Later the Payment clause is removed.
- Expected result: The comment is placed on "5. Payment. Buyer pays each invoice within 45 days.", never on Penalties, and is marked an approximate match. After the clause is removed no match is found, so the comment is not placed on other text; it stays in the comment list.
- Test: `packages/agent-app/tests/file-anchor-1231.test.ts::a contract comment stays on the Payment clause after the agent inserts a Penalties clause above it`
- Environment: Node test runner with the real anchoring code and synthetic contract and budget data.
- Known gaps: The anchoring is unit-tested; the file viewer wiring was checked by hand in the built app (screenshots in the PR). Comments synced to a work account still keep only their box, so they are not re-found after that account reloads them.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/file-anchor-1231.test.ts (Linux, uncommitted working tree); exit 0; 4 passed, 0 failed, 0 skipped; commit b6890a706eb884b9e041528bbff71fed44ac813b

<a id="mus-spec-07-1231b"></a>
#### MUS-SPEC-07-1231B: A spreadsheet comment follows its row when rows are inserted

- Precondition: A budget sheet with an Item, Owner and Amount column and 9 item rows. A comment is made on the Amount cell of every item row.
- Action: The agent inserts 3 rows after Software and changes the moved amounts. Then a column is inserted before Amount, a row is deleted, and a two-by-two range is checked.
- Expected result: All 9 comments are found on their own rows. The Hardware comment is labelled "Budget!C10 (was C7)". With the new column it moves to D10. With its row deleted it is not placed anywhere. A range keeps its size: "Budget!B10:C11 (was B7:C8)".
- Test: `packages/agent-app/tests/file-anchor-1231.test.ts::all 9 spreadsheet comments stay on their rows after the agent inserts 3 rows, and the label names the new cell`
- Environment: Node test runner with the real anchoring code and synthetic contract and budget data.
- Known gaps: The anchoring is unit-tested; the file viewer wiring was checked by hand in the built app (screenshots in the PR). Comments synced to a work account still keep only their box, so they are not re-found after that account reloads them.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/file-anchor-1231.test.ts (Linux, uncommitted working tree); exit 0; 4 passed, 0 failed, 0 skipped; commit b6890a706eb884b9e041528bbff71fed44ac813b

<a id="mus-spec-07-1231c"></a>
#### MUS-SPEC-07-1231C: Comments saved before anchors still work, and a work account gets no file text

- Precondition: A comment saved before anchors existed (box only), an anchored comment, and one with a malformed anchor.
- Action: Read them back, then prepare all of them for a work account.
- Expected result: The old comment loads with no anchor and is placed by its box as before. The malformed anchor is dropped and its comment kept. What a work account receives holds only surface, which, label, box, body and id: no passage, cell value, heading, quote, anchor or revision.
- Test: `packages/agent-app/tests/file-anchor-1231.test.ts::comments saved before anchors still load, and a work account still receives no file text`
- Environment: Node test runner with the real anchoring code and synthetic contract and budget data.
- Known gaps: The anchoring is unit-tested; the file viewer wiring was checked by hand in the built app (screenshots in the PR). Comments synced to a work account still keep only their box, so they are not re-found after that account reloads them.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/file-anchor-1231.test.ts (Linux, uncommitted working tree); exit 0; 4 passed, 0 failed, 0 skipped; commit b6890a706eb884b9e041528bbff71fed44ac813b

<a id="mus-spec-07-1231d"></a>
#### MUS-SPEC-07-1231D: A repeated or short passage is never placed on the wrong text

- Precondition: A text with "Net 30 days" three times, a comment on the second; a comment on the 2-character value "42"; a contract that moves to page 3.
- Action: Add text before the passages; change 42 to 43; search with extra whitespace in the quote; search a document where a page break moved the clause.
- Expected result: The comment is found on the second "Net 30 days", told apart by the text before it. The "42" comment is not placed on 43. Whitespace differences do not matter. The clause is found on page 3.
- Test: `packages/agent-app/tests/file-anchor-1231.test.ts::a repeated passage is told apart by the text around it, and a short one is never matched approximately`
- Environment: Node test runner with the real anchoring code and synthetic text.
- Known gaps: Approximate matching needs 8 or more characters and at least 70% of the passage unchanged.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/file-anchor-1231.test.ts (Linux, uncommitted working tree); exit 0; 4 passed, 0 failed, 0 skipped; commit b6890a706eb884b9e041528bbff71fed44ac813b

<a id="mus-spec-07-1275a"></a>
#### MUS-SPEC-07-1275A: An outside edit made after the agent read a file is not overwritten

- Precondition: An agent chat on a route that uses Muster's file tools (an HTTP route). The agent has read a file in the chat folder.
- Action: Append a line to the file from outside. Then the agent calls write_file on it. Then it reads the file again and writes again.
- Expected result: The first write is refused with a tool error that says the file changed on disk since it was last read and tells the model to read it again with read_file. The file still has the appended line. After the new read, the write succeeds.
- Test: `packages/agent-app/tests/live-benchmark-1275.test.ts::write_file refuses to overwrite a file that changed on disk after the agent read it, and the outside edit stays`
- Environment: Node test runner; the real tool executor on real files in a temp folder, with the native write helper built.
- Known gaps: CLI agents that bring their own file tools are not covered; this covers Muster's own tools (HTTP routes and the Messages lane). What was read is kept in memory, so after a restart the agent must read a file again before overwriting it. A change within the same file-system time stamp and size is not seen.
- Evidence: UNVERIFIED

<a id="mus-spec-07-1275b"></a>
#### MUS-SPEC-07-1275B: write_file does not overwrite an existing file the agent never read

- Precondition: An agent chat on an HTTP route. A file exists in the chat folder that the agent has not read.
- Action: The agent calls write_file on that file. Then it writes a new file twice. Then it reads the first file, and a second chat tries to write it.
- Expected result: The write over the unread file is refused with an "already exists and you have not read it" tool error, and the file is unchanged. The new file is created and rewritten. The second chat is refused; the first chat's write after its read succeeds.
- Test: `packages/agent-app/tests/live-benchmark-1275.test.ts::write_file refuses to overwrite an existing file the agent never read, but creates new files and rewrites its own`
- Environment: Node test runner; the real tool executor on real files in a temp folder.
- Known gaps: edit_file on a file the agent never read is still allowed: it changes only the matched text of the file as it is now.
- Evidence: UNVERIFIED

<a id="mus-spec-07-1275c"></a>
#### MUS-SPEC-07-1275C: edit_file is refused after an outside edit

- Precondition: An agent chat on an HTTP route. The agent has read a file.
- Action: Change the file from outside. The agent calls edit_file. Then it reads the file again and edits again.
- Expected result: The first edit is refused with the "changed on disk since you last read it" tool error and the file keeps the outside change. After the new read, the edit applies on top of the outside change.
- Test: `packages/agent-app/tests/live-benchmark-1275.test.ts::edit_file refuses when the file changed on disk after the agent read it`
- Environment: Node test runner; the real tool executor on real files in a temp folder.
- Known gaps: Same as MUS-SPEC-07-1275A.
- Evidence: UNVERIFIED
