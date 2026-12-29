# 13-1200 Personal project files (native)

<a id="mus-spec-13-1200s1"></a>
#### MUS-SPEC-13-1200S1: Files open beside the project and the layout goes back on close
- Precondition: A personal project page (`article.pp`) with `ProjectFileButton` in `.pp-head .pp-actions`.
- Action: Press **Note**, then **Close file**.
- Expected result: Note opens a blank text editor in one click, with no type menu. The file pane is portalled into `article.pp` as a sibling of `.pp-head`. The article becomes a two-column grid (`pf-open`), and the project content and discussion stay visible in column 1. Below 760px of container width, Project/file tabs switch between the two. Close removes the pane and puts the article's original class back.
- Test: `packages/agent-app/tests/personal-files-1200.test.ts::MUS-SPEC-13-1200S personal project files open beside the project, ask read-only, apply, version and comment`
- Environment: linkedom + React, mocked `window.muster.invoke`, bundled with esbuild, run with `node --test`.
- Known gaps: Grid sizes and narrow tabs are CSS container queries. They were checked by review, not in a real browser layout.

<a id="mus-spec-13-1200s2"></a>
#### MUS-SPEC-13-1200S2: New file types start blank, and a read-only answer is applied only after review
- Precondition: As in S1.
- Action: Open **New file** and choose **Excel workbook**. Ask "Make a budget".
- Expected result: The menu lists exactly Word document, Excel workbook and PowerPoint deck. Each starts blank. Asking calls `chat.create` with `{projectId}` once per file, which gives a dedicated project-bound chat. It then calls `chat.update` with `{mode:'ask'}` and no model override, so the configured model is used. Next it calls `chat.send` and polls `chat.timeline` for a new assistant item with `status:'completed'`. Answers are validated with `sheetJson`/`deckJson` and shown through `BuildPreview` + `useReveal` with the preview cursor. The editor changes only after **Apply**. No write or work commands are called. Download uses `downloadDeck`, `workbook` (draft-math) or `docx`.
- Test: as in S1.
- Environment: as in S1.
- Known gaps: The tests do not cover downloads or Word/PowerPoint answers. There is no live-model run. Polling stops after about 6 minutes.

<a id="mus-spec-13-1200s3"></a>
#### MUS-SPEC-13-1200S3: Edits, version restore as a new version, comments and private local persistence
- Precondition: An applied workbook.
- Action: Edit a cell, **Save version**, **Restore version 2**, add a comment.
- Expected result: Each save, apply and restore adds a version. A restore never removes history. Comments are listed with times. Files are stored only in the renderer's `localStorage` under `muster.personalFiles.local.{projectId}`. They are not sent to any managed site.
- Test: as in S1.
- Environment: as in S1.
- Known gaps: The key is per project in this local profile, with no separate local user id, because the renderer has no local-user API. It uses localStorage, not IndexedDB.
- Evidence: Red: `Could not resolve "../src/project-studio/ProjectFileButton"` (`ℹ pass 0 ℹ fail 1`). Green: `personal-files-1200 ok`, `ℹ pass 1 ℹ fail 0`.
