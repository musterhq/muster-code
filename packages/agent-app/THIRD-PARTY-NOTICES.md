# Third-party notices

## PDF.js
Mozilla PDF.js (https://github.com/mozilla/pdf.js), Apache License 2.0. PDF text layer metric CSS adapted from pdfjs-dist/web/pdf_viewer.css. Full license is distributed in dist/renderer/pdfjs-LICENSE.txt.

## ExcelJS
ExcelJS (https://github.com/exceljs/exceljs), MIT license. Used for local read-only XLSX parsing; not loaded by the renderer. See node_modules/exceljs/LICENSE.

## SSF
SheetJS SSF (https://github.com/SheetJS/SSF), Apache License 2.0. Used for bounded spreadsheet number and date display formatting. See node_modules/ssf/LICENSE.

## T3 Code incremental Markdown parser
T3 Code (https://github.com/pingdotgg/t3code), MIT license. `src/renderer/markdown-incremental.ts` is copied from `apps/web/src/markdown-incremental.ts` at commit `56a9bf2bd7d3dcdae722a5de84578909dc11aeda`; full license text is distributed in `licenses/t3code-MIT.txt`.

## Scoped local computer runtime
Muster core local Docker sandbox and scoped runtime, MIT Copyright (c) 2026 Muster contributors. The scoped-computer contract is adapted from QM, MIT Copyright (c) 2026 QM contributors. Full license texts are included in `licenses/muster-core-MIT.txt` and `licenses/qm-MIT.txt` and distributed alongside the renderer.

## T3 Code table interaction and styling
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. The table scroll/wrap/copy workflow and table styling reference `apps/web/src/components/ChatMarkdown.tsx` and `apps/web/src/index.css` at commit `56a9bf2bd7d3dcdae722a5de84578909dc11aeda`. The full license text is in `licenses/t3code-MIT.txt`.

## T3 Code HTML render and preview
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. Adapted (rewritten for Muster, no assets copied) from commit `13aa882c22d584de5388dfce3b3ca413387ba059`: the theme-variable contract, page bootstrap (theme fragment, live theme message, link hand-off), agent layout guidance, file-name rules and frame-message readers of `packages/shared/src/htmlRender.ts` (in `src/shared/html-render.ts` and `src/shared/report-html.ts`); the inline frame and full-screen zoom of `apps/web/src/components/chat/HtmlRenderFrame.tsx` and `HtmlRenderDialog.tsx` (in `src/renderer/components/rich/HtmlRenderCard.tsx` and `rich/pageTools.tsx`); the unreachable page and error wording of `apps/web/src/components/preview/PreviewUnreachable.tsx` and `previewConstants.ts` (in `src/renderer/components/PreviewUnreachable.tsx` and `src/shared/preview.ts`); the web-server probe of `apps/server/src/preview/PortScanner.ts` (in `src/runtime/listening-ports.ts`); and the local server cards of `apps/web/src/components/preview/PreviewLocalServerCard.tsx` (in `src/renderer/components/LocalServerCards.tsx`). The full license text is in `licenses/t3code-MIT.txt`. Brought up to commit `9bf4e55bd7f03c805e43b791a77ba9beb1723c7e` for #1249 (rewritten for Muster, no assets copied): the frame height limits, measured widths, the frame's height for a width (`htmlRenderFrameHeight`, `htmlRenderFitHeight`, `readMeasuredHeights`), the height follower (`htmlRenderHeightFollower`), the full theme token set with the contrast-lifted accent (`graphicColorOn`) and the theme and layout guidance of `packages/shared/src/htmlRender.ts` (in `src/shared/html-render.ts`); the base page sheet of `packages/shared/src/htmlRender/base.css` and the size report of `packages/shared/src/htmlRender/bootstrap.js` (in `src/shared/report-html.ts`); the viewport-height check, measure step and preview of `apps/server/src/htmlRender/HtmlRender.ts` and the settle, measure, capture and console limits of `apps/server/src/htmlRender/headlessChrome.ts` (in `src/shared/html-render.ts` and `src/main/report-origin.ts`); the html_preview and html_render tool wording of `apps/server/src/mcp/toolkits/html/tools.ts` and `handlers.ts` (in `src/main/agent-tools/browser-tools.ts` and `browser-bridge.ts`); the frame of `apps/web/src/components/chat/HtmlRenderFrame.tsx`, `apps/web/src/hooks/useHtmlRenderReveal.ts` and the glass button of `apps/web/src/components/ui/button.tsx` (in `src/renderer/components/rich/HtmlRenderCard.tsx` and `rich-block.css`); and the remembered heights of `apps/web/src/components/chat/htmlRenderHeights.ts` (in `src/renderer/htmlRenderHeights.ts`).

## T3 Code maths in replies
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. Ported from commit `fa4f3a2925822201e6fe4f11db45c8649383e420`: `packages/shared/src/markdownMath.ts` (in `src/shared/markdown-math.ts`) and its tests `packages/shared/src/markdownMath.test.ts` (in `tests/markdown-math.test.ts`); `apps/web/src/components/chat/MarkdownMath.tsx` and `MathTypeset.tsx` (in `src/renderer/components/MarkdownMath.tsx` and `MathTypeset.tsx`); and `apps/web/src/markdown-clipboard.ts` (in `src/renderer/markdown-clipboard.ts`). The patches in `patched-packages/patches/` (`micromark-extension-llm-math@3.1.0.patch`, `mdast-util-math@3.0.0.patch`, `micromark-extension-gfm-table@2.1.1.patch`) are T3 Code's `patches/` files from the same commit. The full license text is in `licenses/t3code-MIT.txt`.

## Patched maths tokenizer packages
`patched-packages/` holds three MIT-licensed npm packages with the patches above applied, installed in place of the published ones (see `patched-packages/README.md`): micromark-extension-llm-math 3.1.0 (https://github.com/ofk/micromark-extension-llm-math, a fork of micromark-extension-math, Copyright (c) Titus Wormer), installed as `micromark-extension-math` under remark-math; mdast-util-math 3.0.0 (https://github.com/syntax-tree/mdast-util-math, Copyright (c) Titus Wormer); and micromark-extension-gfm-table 2.1.1 (https://github.com/micromark/micromark-extension-gfm-table, Copyright (c) Titus Wormer). Each keeps its own `license` file. KaTeX (https://github.com/KaTeX/KaTeX, MIT, Copyright (c) 2013-2020 Khan Academy and other contributors) typesets the formulas; its woff2 fonts, from the published katex npm package, are bundled in `dist/renderer`.
## T3 Code notebook and Mermaid file previews
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. Adapted (rewritten for Muster, no assets copied) from commit `fa4f3a2925822201e6fe4f11db45c8649383e420`: the notebook reader of `apps/web/src/components/files/extendedDocumentPreview.ts` (`openNotebook`, in `src/shared/notebook.ts`); the notebook view and its bounded, viewport-driven mounting of HTML output frames of `apps/web/src/components/files/NotebookPreview.tsx` (in `src/renderer/components/NotebookPreview.tsx`); and the pre-render refusal of resource, markup and configuration syntax in `apps/web/src/components/files/MermaidViewer.tsx` and `MermaidFilePreview.tsx` (in `src/shared/mermaid-file.ts` and `src/renderer/components/MermaidFilePreview.tsx`). The full license text is in `licenses/t3code-MIT.txt`.

## T3 Code device streaming and device models
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. Adapted at commit `13aa882c22d584de5388dfce3b3ca413387ba059`; each adapted file carries a header comment. The full license text is in `licenses/t3code-MIT.txt`.
- `src/main/devices/frames.ts` (`AvccDemuxer`, the AVCC envelope format) and the iOS H.264 flow in `src/main/devices/link.ts` (reopen the AVCC subscription to get a fresh keyframe instead of queueing) adapt `packages/client-runtime/src/device/stream.ts`.
- `src/renderer/devices/deviceFeed.ts` (WebCodecs configured from the avcC description after `isConfigSupported`, MJPEG fallback when the simulator's profile cannot be decoded) adapts the same file and `apps/web/src/components/device/DeviceStreamView.tsx`.
- `src/main/devices/models.ts` uses the model source URLs, SHA-256 values and node names listed in `apps/web/src/components/device/models/sources.json`, and `src/renderer/devices/appleModels.ts` follows the conversion documented there. No model file from that project is used; the models are downloaded by the user's own copy of Muster from apple.com, carry no open-source or redistribution license, and are never committed or bundled.
- The device helper security model (helper on loopback only, read-only routes, never the exec channel, typed device actions run by Muster itself) follows `docs/internals/devices.md`.

## Device helpers installed at runtime
Devices installs, on the user's computer and only after they turn it on, Expo Device Hub 0.15.3 (https://github.com/expo/expo-device-hub, MIT), which vendors serve-sim and serve-emu (Apache-2.0), and scrcpy-server v4.0 (https://github.com/Genymobile/scrcpy, Apache-2.0). None of them is bundled with Muster. Device frames are read at runtime from the user's own Xcode (DeviceKit chrome, through the helper) and Android SDK (emulator skins, Apache-2.0); none of those files is copied into Muster.

## Bundled npm packages
`dist/renderer/THIRD-PARTY-LICENSES.txt` (generated by `scripts/dependency-report.mjs`, shipped in the app and opened from Help > Third-Party Notices) has the full license text of every bundled package.

## Paperclip teams catalog and Agent Companies format
Paperclip (https://github.com/paperclipai/paperclip), MIT license, Copyright (c) 2025 Paperclip AI. `src/runtime/catalogs/teams-catalog.json` holds the bundled and optional team packages of `packages/teams-catalog` (agents, projects and starter tasks as `agentcompanies/v1` markdown), edited to name Muster's task protocol instead of Paperclip's skill. The organization export and import follow the `agentcompanies/v1` package format described in `docs/companies/companies-spec.md`.

## three.js and 3D model decoders
three.js (https://github.com/mrdoob/three.js), MIT license, Copyright (c) 2010-2026 three.js authors. It powers the shared `src/renderer/three-engine` module (3D model preview, and the 3D device frame built on it) and loads only when a model is opened. The bundled glTF, OBJ, MTL, STL, PLY and FBX loaders and the meshopt decoder come from the same package (the meshopt decoder is MIT, Copyright (c) 2016-2026 Arseny Kapoulkine). The Draco mesh decoder glue `src/renderer/three-engine/model/vendor/draco_wasm_wrapper.cjs` and `draco_decoder.wasm` are Google Draco (https://github.com/google/draco), Apache License 2.0, copied from three@0.186.1 `examples/jsm/libs/draco`. Full license texts for the npm packages are in `dist/renderer/THIRD-PARTY-LICENSES.txt`.

## 3D test models
Every model under `tests/fixtures/model-fixtures.ts` and `tests/fixtures/compressed-models.ts` is generated by code in this repository (a cube, a sphere, a point-cloud spiral, a terrain grid, and their compressed variants) and is released under CC0 1.0. No third-party model, texture or scan is included. The Draco and meshopt encoders used to build the compressed fixtures (`draco3d` Apache-2.0, `meshoptimizer` MIT) are development dependencies only and are not shipped.

## Diagrams, charts and HTML sanitizing
Mermaid (https://github.com/mermaid-js/mermaid, MIT) draws diagram fences and loads only when one is shown; its layout engines include elkjs (https://github.com/kieler/elkjs, Eclipse Public License 2.0, bundled unmodified, source in the published npm package). Vega, Vega-Lite and vega-interpreter (https://github.com/vega, BSD-3-Clause) draw chart fences and load only when one is shown. DOMPurify (https://github.com/cure53/DOMPurify, "MPL-2.0 OR Apache-2.0", used under Apache-2.0) sanitizes diagram SVG. Full license texts are in `dist/renderer/THIRD-PARTY-LICENSES.txt`.

## QR Code generator library (Project Nayuki)

`src/renderer/vendor/qrcodegen.ts` draws the phone pairing QR code in Settings › Integrations › Phone (#326). Copyright (c) Project Nayuki, MIT License, from https://github.com/nayuki/QR-Code-generator. The copyright and permission notice are kept at the top of the file.

## T3 Code client workflows (v0.1.17)
T3 Code (https://github.com/pingdotgg/t3code), MIT license, Copyright (c) 2026 T3 Tools Inc. Adapted at commit `7d83e0ca`; full license text is in `licenses/t3code-MIT.txt`.
- Recent chat visits, switching, and environment selection in `src/renderer/components/RecentChats.tsx` and corresponding `tests/sidebar-navigation.tsx` workflows adapt `apps/web/src/components/recentThreads/` and `apps/web/src/components/sidebar/SidebarEnvironmentFilter.tsx`.
- Screen-sharing masking in `src/renderer/sharingMask.ts`, `sharingMask.css` and the settings workflow adapts `apps/web/src/hooks/useBroadcastMode.ts`, `broadcast.css` and `useBroadcastMode.browser.test.ts`.
- Terminal browser routing in `src/renderer/store.ts` adapts `apps/web/src/components/preview/openTerminalLinkInPreview.ts`.
- Escape handling, fork navigation guard, slash command ranking, voice and multi-key review flows, isolated pending-question answers and related renderer tests adapt `apps/web/src/pendingUserInput.ts`, `apps/web/src/components/chat/{useChatShortcuts,composerSlashCommandSearch,useComposerMenuItems,ChatComposer,VoiceInputSetup,PastedSecretChips}` and `apps/mobile/src/features/threads/threadForkNavigation.ts`.

## Microsoft Agensh evidence checks
The placeholder checks in `src/runtime/task-evidence.ts` adapt `core/board-service/verifier.py` at microsoft/Agensh b1b4a11. The negation checks adapt the approach in [upstream change 55](https://github.com/microsoft/Agensh/pull/55). See [the MIT license](licenses/microsoft-agensh-MIT.txt).
