# Third-party notices

This repository is MIT-licensed (see [LICENSE](LICENSE)). It includes or builds on the following
third-party work, each under its own license:

| Component | Where | License |
|---|---|---|
| Muster core (Codex app-server client, memory and Hindsight stores, local Docker sandbox) | `packages/agent-app/vendor/muster-core`, bundled runtime | MIT, Copyright (c) 2026 Muster contributors |
| QM (scoped-computer contract, adapted) | `packages/agent-app` runtime | MIT, Copyright (c) 2026 QM contributors |
| T3 Code (incremental Markdown parser, table interaction and styling, HTML render and preview, maths in replies and copy-as-source) | `packages/agent-app/src/renderer`, `packages/agent-app/src/shared/markdown-math.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| micromark-extension-llm-math, mdast-util-math, micromark-extension-gfm-table (patched maths tokenizer) | `packages/agent-app/patched-packages` | MIT, Copyright (c) Titus Wormer |
| KaTeX and its fonts | bundled in Muster Agent | MIT, Copyright (c) Khan Academy and other contributors |
| T3 Code (incremental Markdown parser, table interaction and styling, HTML render and preview, notebook and Mermaid file previews) | `packages/agent-app/src/renderer`, `packages/agent-app/src/shared` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| Mozilla PDF.js, SheetJS SSF | bundled in Muster Agent | Apache-2.0 |
| three.js and its 3D model loaders and decoders (Draco, meshopt) | bundled in Muster Agent, loaded when a model opens | MIT (three.js), Apache-2.0 (Draco), MIT (meshoptimizer) |
| T3 Code (pull request detail panel: header, primary control, inline confirm, actions and check-out menus, checks popover, failure toasts) | `packages/agent-app/src/renderer/components/pulls` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (pull request timeline, comment and review composer, reviewer and label pickers, shared candidate picker, activity and candidates reads) | `packages/agent-app/src/renderer/components/pulls`, `packages/agent-app/src/renderer/components/pickers`, `packages/agent-app/src/runtime/github-pr-activity.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (device streaming and device-model conversion approach) | `packages/agent-app/src/main/devices`, `packages/agent-app/src/renderer/devices` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (pull request list screen: list components, status-word priority, grouping, filters, sort, saved views, ghosts and empty states, intent prefetch, search query and row fields). Ported from upstream commit `62a7f1bc`; full text below. | `packages/agent-app/src/renderer/components/pulls`, `packages/agent-app/src/runtime/github.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (chat ↔ pull request and issue links: Linked items, link dialog, link-to-chat palette, linked-chats chip, sidebar badges) | `packages/agent-app/src/renderer/components/links`, `packages/agent-app/src/shared/chat-links.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (round 2 polish: the chat header's scroll fade curve, the timeline minimap's strip, fisheye and preview design, the user bubble metrics, the sidebar icon row and the file-type family table). Adapted from upstream commit `62a7f1bc`. | `packages/agent-app/src/renderer/app-shell.css`, `packages/agent-app/src/renderer/muster-black.css`, `packages/agent-app/src/renderer/components/TimelineNavigation.tsx`, `packages/agent-app/src/renderer/components/timeline-navigation.css`, `packages/agent-app/src/renderer/components/filePresentation.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (issues screen and issue detail: tracker groups, issue row and state glyphs, filters, sort, saved views, detail panel, label and assignee pickers, comment box, ghost, event sentences, issue search query, detail query and state writes). Ported from upstream commit `62a7f1bc`; full text below. | `packages/agent-app/src/renderer/components/issues`, `packages/agent-app/src/runtime/github-issues.ts`, `packages/agent-app/src/runtime/issue-search.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| T3 Code (pull request Code tab: commit scope picker, files-viewed rules and marks, pending review comments and their one-review submission, review outcome form) | `packages/agent-app/src/renderer/components/pulls`, `packages/agent-app/src/runtime/github-pr-code.ts`, `packages/agent-app/src/runtime/pull-request-review-store.ts` | MIT, Copyright (c) 2026 T3 Tools Inc. |
| Expo Device Hub (with serve-sim and serve-emu), scrcpy-server | installed on the user's computer at runtime by Devices, not bundled | MIT; Apache-2.0 |
| Code-OSS (Visual Studio Code open source) | Muster Code builds assembled by `scripts/assemble.sh` | MIT, Copyright (c) Microsoft Corporation |
| Microsoft Agensh (receipt journal, recovery order, monotonic retry backoff and cursor-based history reads in the worker; evidence checks in the task verifier). Adapted from `core/mini-router/src/delivery_receipts.ts`, `state.ts`, `dispatcher.ts` and `core/board-service/verifier.py` at microsoft/Agensh `b1b4a11e67d5dae759240b56c2babbbbf1344f73`; written in TypeScript against this server, not copied. Not every Agensh subsystem is present (no mini-router channels, no board service). | `packages/server/src/worker/`, `packages/agent-app/src/runtime/task-evidence.ts` | MIT, Copyright (c) Microsoft Corporation (text in `packages/agent-app/licenses/microsoft-agensh-MIT.txt`) |
| npm packages bundled into Muster Agent | `dist/renderer/THIRD-PARTY-LICENSES.txt` | per package (MIT, ISC, Apache-2.0, BSD, Zlib, Unlicense, EPL-2.0, MPL-2.0 OR Apache-2.0) |

Details, attribution and full license texts:

- [`packages/agent-app/THIRD-PARTY-NOTICES.md`](packages/agent-app/THIRD-PARTY-NOTICES.md)
- [`packages/agent-app/licenses/`](packages/agent-app/licenses/): `muster-core-MIT.txt`, `qm-MIT.txt`,
  `t3code-MIT.txt`, `microsoft-agensh-MIT.txt`, and the generated `THIRD-PARTY-LICENSES.txt` covering every bundled npm package
  (regenerate with `scripts/dependency-report.mjs`). The same file ships inside the app under
  Help > Third-Party Notices.

Where a dependency offers a choice of licenses (for example jszip, "MIT OR GPL-3.0-or-later"), Muster
uses it under the MIT license. DOMPurify ("MPL-2.0 OR Apache-2.0") is used under Apache-2.0. elkjs (EPL-2.0, the
diagram layout engine Mermaid loads) is bundled unmodified; its source is the published npm package.

## T3 Code

Portions of Muster are ported from T3 Code (https://github.com/pingdotgg/t3code), used under the MIT License:

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
