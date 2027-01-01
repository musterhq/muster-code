# MUS-SPEC-21: Visuals and artifacts

Replies can hold more than text: diagrams, charts, device frames, 3D models, canvases and artifacts the agent builds.

What the user can do:
- see diagrams and charts drawn from a reply, and code blocks with syntax colouring;
- open artifacts and canvases in a tab, and share or export them;
- see app previews inside device frames.

Boundaries:
- A visual that fails to render shows its source and a plain error, never a blank space.
- Device models and frames are downloaded at run time, never bundled.
- LibreOffice for rendering office documents is never bundled: a copy the user installed is used, otherwise a pinned, checksummed official build is downloaded on first use into Muster's own data folder. Another app's home or cache is never read.

## Acceptance cases

A PR that changes this area adds its cases here first: one row in this table, then the case block below it (see [acceptance-cases.md](../acceptance-cases.md)).

| Case | What the assertions check | Test |
|---|---|---|
| [MUS-SPEC-21-964A](21-visuals-and-artifacts.md#mus-spec-21-964a) | Charts and tables share the reading column. | [`chart data stays inline and table controls clear the headings`](../../../packages/agent-app/tests/reading.browser.tsx) |
| [MUS-SPEC-21-1249A](21-visuals-and-artifacts.md#mus-spec-21-1249a) | preview_html draws a page off-screen at 728 px (240-1600) in the theme asked for and answers with a PNG (at most 4000 px tall), the content height and at most 20 console messages; network only in a Full access chat; a check row, never a browser step. | [`preview_html draws the page off-screen at a width and theme and answers with a PNG, its content height and console output`](../../../packages/agent-app/tests/inline-pages-1249.test.ts) |
| [MUS-SPEC-21-1249B](21-visuals-and-artifacts.md#mus-spec-21-1249b) | render_html measures the page at 320-1144 px (fresh load per width, three at a time, 728 last, 6 s budget) and stores the heights; the frame opens at the nearest measured width, then the page's own height up to 20000 px; the agent height is 80-2000. | [`a shown page is measured at every reference width and the frame opens at the height for its own width`](../../../packages/agent-app/tests/inline-pages-1249.test.ts) |
| [MUS-SPEC-21-1249C](21-visuals-and-artifacts.md#mus-spec-21-1249c) | A page that keeps flipping between heights is held at the taller one until its width changes; steady growth is paused. | [`a page that chases its own height is held instead of growing without end`](../../../packages/agent-app/tests/inline-pages-1249.test.ts) |
| [MUS-SPEC-21-1249D](21-visuals-and-artifacts.md#mus-spec-21-1249d) | render_html and preview_html refuse viewport-height units (vh, vb, vmax and s/l/d forms) in styles, style attributes and scripts, and height:100% on html or body, with a message that says why; vmin, comments, strings, data: URLs and class names are not flagged; the answer to a shown page says not to describe it. | [`render_html and preview_html refuse a page whose height follows the frame, and store nothing`](../../../packages/agent-app/tests/inline-pages-1249.test.ts) |
| [MUS-SPEC-21-1249E](21-visuals-and-artifacts.md#mus-spec-21-1249e) | The stock Light and Dark variables hold every reference token (popover, secondary, input, primary, -surface and -foreground variants, info, code-background) in Muster's colours, --background is the thread background, the base sheet has the 8px gutter; render_html and preview_html carry the reference wording; the visualize skill has the check step and the chart rules. | [`pages get the reference token set in Muster colours on the thread background, and agents get the reference guidance`](../../../packages/agent-app/tests/inline-pages-1249.test.ts) |
| [MUS-SPEC-21-1249F](21-visuals-and-artifacts.md#mus-spec-21-1249f) | Before the page reports, the card opens at the height measured for its frame width (728, then 375 when the frame narrows to 390 px), then the page's own height; that height is saved per page and width; Full screen stays. | [`an agent page opens at the height measured for its frame width, then follows the page and remembers it`](../../../packages/agent-app/tests/html-preview-components.tsx) |
| [MUS-SPEC-21-956A](21-visuals-and-artifacts.md#mus-spec-21-956a) | Simple comparisons render in the reply without a surrounding card. | [`bar values read directly in the reply and keep exact proportions after resizing`](../../../packages/agent-app/tests/reading.browser.tsx) |
| [MUS-SPEC-21-947A](21-visuals-and-artifacts.md#mus-spec-21-947a) | Short workflows reflow as labeled icons and preserve the original graph. | [`a short workflow reflows in a split without losing a step or its original`](../../../packages/agent-app/tests/reading.browser.tsx) |
| [MUS-SPEC-21-946B](21-visuals-and-artifacts.md#mus-spec-21-946b) | A branching workflow fits the reading column. | [`the complete order workflow fits inline with readable labels`](../../../packages/agent-app/tests/reading.browser.tsx) |
| [MUS-SPEC-21-930A](21-visuals-and-artifacts.md#mus-spec-21-930a) | The original drawing scrolls inside the card. Fit shows every node. Restoring size leaves source and expansion available. | [`Wide diagrams stay readable in a split chat`](../../../packages/agent-app/tests/reading.browser.tsx) |
| [MUS-SPEC-21-43A](21-visuals-and-artifacts.md#mus-spec-21-43a) | "Back to chat" on a side chat opens its parent conversation and keeps the side chat tab open. | [`Back to chat opens the parent conversation and keeps the side chat tab`](../../../packages/agent-app/tests/side-chat-back-dom.tsx) |
| [MUS-SPEC-21-43B](21-visuals-and-artifacts.md#mus-spec-21-43b) | A side chat with no parent, or whose parent chat is gone, shows no "Back to chat" control. | [`No Back to chat control without a parent conversation`](../../../packages/agent-app/tests/side-chat-back-dom.tsx) |
| [MUS-SPEC-21-789A](21-visuals-and-artifacts.md#mus-spec-21-789a) | A LibreOffice the user installed (standard location or on PATH) is used, even when Muster also downloaded one, and ensuring the runtime makes no request. | [`a LibreOffice the user installed is used and nothing is downloaded`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789B](21-visuals-and-artifacts.md#mus-spec-21-789b) | With no LibreOffice, the pinned build downloads into Muster's data folder with downloading, verifying and installing progress; concurrent calls share one download. | [`the pinned LibreOffice downloads into Muster's data folder with progress`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789C](21-visuals-and-artifacts.md#mus-spec-21-789c) | An interrupted download keeps its bytes and the next attempt asks only for the rest; a server that ignores ranges restarts the file. | [`an interrupted download resumes from the partial file`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789D](21-visuals-and-artifacts.md#mus-spec-21-789d) | A download whose SHA-256 does not match the pin is rejected, deleted and never unpacked. | [`a download that fails its checksum is rejected and deleted`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789E](21-visuals-and-artifacts.md#mus-spec-21-789e) | A failed or empty unpack leaves no staging or install folder; a good unpack appears in one rename with its manifest. | [`a failed unpack leaves no half-installed runtime`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789F](21-visuals-and-artifacts.md#mus-spec-21-789f) | Remove deletes Muster's downloaded copy and any partial download, reports the bytes freed, and never touches the user's own LibreOffice. | [`remove deletes only Muster's downloaded copy`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789G](21-visuals-and-artifacts.md#mus-spec-21-789g) | Every path the runtime probes is a standard install location, a PATH entry or inside Muster's own folder; no candidate is a hidden folder in the home folder. | [`another app's runtime folders are never probed`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789H](21-visuals-and-artifacts.md#mus-spec-21-789h) | The document preview gets soffice from the office runtime, and without one it reports LibreOffice missing with a pointer to Settings and does not download by itself. | [`the document preview finds soffice through the office runtime`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789I](21-visuals-and-artifacts.md#mus-spec-21-789i) | An office file renders to a PDF and real PNG page images in the output folder; the source is unchanged and the temp folder is removed; a PDF is rasterized directly and the page cap is honoured. | [`rendering an office file gives page images and cleans its temp folder`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789J](21-visuals-and-artifacts.md#mus-spec-21-789j) | A render that runs past its timeout rejects, tells the conversion to stop, removes its temp folder and writes nothing to the output folder; a failed conversion cleans up the same way. | [`a render that runs past its timeout stops and leaves no temp files`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789K](21-visuals-and-artifacts.md#mus-spec-21-789k) | The Settings commands report source, version and size; download returns at once and sends progress events; remove returns to none. | [`Settings commands report the runtime and download it in the background`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-789L](21-visuals-and-artifacts.md#mus-spec-21-789l) | macOS, Linux and Windows on Intel and ARM each have a pinned official LibreOffice build with an https documentfoundation.org URL, a SHA-256 and a plausible size; other platforms have none. | [`every pinned LibreOffice build is an official https download with a SHA-256`](../../../packages/agent-app/tests/office-runtime-789.test.ts) |
| [MUS-SPEC-21-772A](21-visuals-and-artifacts.md#mus-spec-21-772a) | With no other app installed, an agent turn follows the documents skill: the .docx has headings, lists, a table and an image, and office_render returns page PNGs and inline images. | [`an agent makes a .docx with Muster's documents skill and sees its pages, with no other app installed`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-773A](21-visuals-and-artifacts.md#mus-spec-21-773a) | The .xlsx keeps live formulas (also across sheets), number formats and recalculate-on-open, has a native chart reading the Revenue cells, renders to page images, and an edit keeps them. | [`an agent makes an .xlsx with live formulas using Muster's spreadsheets skill and sees its pages`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-773B](21-visuals-and-artifacts.md#mus-spec-21-773b) | An agent script adds a native chart of each kind (column, bar, stacked, percent, line, pie, doughnut, scatter, area) with Muster's chart writer; the package stays well-formed, exceljs still opens it, and existing pictures are kept. | [`an agent script adds a native chart of each kind to an .xlsx with Muster's chart writer, and the package stays valid`](../../../packages/agent-app/tests/xlsx-charts-773.test.ts) |
| [MUS-SPEC-21-773C](21-visuals-and-artifacts.md#mus-spec-21-773c) | Each series references its sheet range (name, categories, values) with saved values matching the cells, so an edited cell is what the chart reads. | [`a chart series points at its sheet range, so editing a cell changes the data the chart shows`](../../../packages/agent-app/tests/xlsx-charts-773.test.ts) |
| [MUS-SPEC-21-773D](21-visuals-and-artifacts.md#mus-spec-21-773d) | With a real LibreOffice, every chart kind renders from its native part, and a cell edited only in the sheet redraws the column chart. | [`with LibreOffice present, a render draws every native chart kind, and an edited cell redraws the chart`](../../../packages/agent-app/tests/xlsx-charts-773.test.ts) |
| [MUS-SPEC-21-773E](21-visuals-and-artifacts.md#mus-spec-21-773e) | office_setup copies Muster's chart writer into the libraries' node_modules, an app update replaces the copy, and scripts import it by name. | [`office setup copies Muster's chart writer beside the libraries, and an app update replaces the old copy`](../../../packages/agent-app/tests/xlsx-charts-773.test.ts) |
| [MUS-SPEC-21-774A](21-visuals-and-artifacts.md#mus-spec-21-774a) | The deck has five slides (title, bullets, chart, table, picture) on slide layouts, the chart is a native chart part and the picture is embedded. | [`an agent makes a .pptx with Muster's presentations skill and sees each slide`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-775A](21-visuals-and-artifacts.md#mus-spec-21-775a) | The PDF has the approver.name and approver.approved fields; filling them reads back. | [`an agent makes a PDF with a form using Muster's pdf skill, reads its text, fills the form and sees its pages`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-772Q](21-visuals-and-artifacts.md#mus-spec-21-772q) | PDF and .xlsx preview with nothing else installed; .docx and .pptx convert through Muster's own office runtime. | [`each office type previews in Muster with no other app installed`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-789M](21-visuals-and-artifacts.md#mus-spec-21-789m) | The service sends officeToolProgress events for that chat with "Downloading LibreOffice…" while the tool waits, then one with no message. | [`the first render shows LibreOffice download progress on the chat's tool row`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-789N](21-visuals-and-artifacts.md#mus-spec-21-789n) | The pinned library tarballs download once with progress, keep the lockfile layout, are refused on a bad integrity or non-registry URL, and can be removed. | [`a packaged app downloads the pinned office libraries once, checks each against its integrity and installs them atomically`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-1228A](21-visuals-and-artifacts.md#mus-spec-21-1228a) | A formula cell saved without its cached value fails the check, names Budget!C13, and the result lists the cell diff (Budget!C7: 700 → 4200) and says not to call the work done. | [`an xlsx saved without cached values fails, naming C13`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-1228B](21-visuals-and-artifacts.md#mus-spec-21-1228b) | Cached values pass; the result lists Budget!C7 and Budget!C13 (formula and value) as the 2 changed cells; without a pre-edit copy the checks run and the diff is skipped. | [`an xlsx whose formulas keep their cached values passes and lists the changed cells`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-1228C](21-visuals-and-artifacts.md#mus-spec-21-1228c) | Lost w:ins and w:del text and a lost comment fail the check, each named, and the paragraph diff shows the tracked text that disappeared. | [`a docx whose tracked changes and comments are dropped fails, naming the lost text`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-1228D](21-visuals-and-artifacts.md#mus-spec-21-1228d) | Tracked changes kept means a pass; the result counts 2 tracked changes before and after and lists the changed and the added paragraph. | [`a docx edited around its tracked changes passes and reports the paragraph diff`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-1228E](21-visuals-and-artifacts.md#mus-spec-21-1228e) | A cut-short zip, malformed XML inside a valid zip and a missing file each fail; a .pptx or a call without a path is refused. | [`a saved file that does not open fails, and only docx and xlsx are checked`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-1228F](21-visuals-and-artifacts.md#mus-spec-21-1228f) | office_verify is a muster_office tool in the stdio server, the turn note names it, and the documents and spreadsheets skills require it before saying done and say to tell the person about flagged items. | [`the muster_office server offers office_verify and the note and skills require it before saying done`](../../../packages/agent-app/tests/office-verify-772.test.ts) |
| [MUS-SPEC-21-789Q](21-visuals-and-artifacts.md#mus-spec-21-789q) | A tarball that fails its checksum while others are still unpacking: the install waits for them, reports the checksum error (never a cleanup error) and leaves no staging folder. | [`a tarball that fails its checksum while other downloads are still running reports the checksum and leaves nothing behind`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-789O](21-visuals-and-artifacts.md#mus-spec-21-789o) | docx, exceljs, pptxgenjs, pdf-lib, jszip and pdfjs-dist are pinned to their lockfile versions, every entry is an npm registry tarball with a sha512 integrity, no @types package is included, and every runtime dependency of a pinned package is pinned too. | [`the build pins every office library and its dependencies from the lockfile`](../../../packages/agent-app/tests/office-skills-772.test.ts) |
| [MUS-SPEC-21-789P](21-visuals-and-artifacts.md#mus-spec-21-789p) | Only this chat's message shows, as a live status line, and it goes away when cleared. | [`A running office tool row shows the first download progress and clears it when done`](../../../packages/agent-app/tests/office-tool-progress-789-dom.tsx) |
| [MUS-SPEC-21-771A](21-visuals-and-artifacts.md#mus-spec-21-771a) | An agent page is shown in a scripts-only sandboxed frame (no same-origin, no permissions, no referrer) on its own `muster-report://` origin, gets the app theme for its first paint and a theme message on every light or dark switch without reloading. | [`an agent page frame is scripts-only sandboxed and follows a light and dark theme switch without reloading`](../../../packages/agent-app/tests/html-preview-components.tsx) |
| [MUS-SPEC-21-771B](21-visuals-and-artifacts.md#mus-spec-21-771b) | An agent page has no network unless the person (or a Full access chat) allowed it, and then https only: never http, file:, frames, workers, forms or eval. | [`no network by default; an allowed page gets https only, never http, file:, frames, workers, forms or eval`](../../../packages/agent-app/tests/html-preview.test.ts) |
| [MUS-SPEC-21-771C](21-visuals-and-artifacts.md#mus-spec-21-771c) | A closed mermaid fence in a reply draws as a diagram (the case MUS-SPEC-21-361A checks). | [`a closed mermaid fence in a reply draws as a diagram; while streaming it stays code`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-771D](21-visuals-and-artifacts.md#mus-spec-21-771d) | A mermaid fence that does not parse shows the parse error and its source (the case MUS-SPEC-21-361B checks). | [`an invalid mermaid fence shows the error card with the parse error and its source`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-771E](21-visuals-and-artifacts.md#mus-spec-21-771e) | render_html with image: true still shows the page inline and also saves a real PNG of it with the chat, answers with its path and the Markdown to attach it, and that Markdown is a reply image the chat can load. | [`an agent renders its page to a PNG saved with the chat and attaches it to the reply`](../../../packages/agent-app/tests/visualize-771.test.ts) |
| [MUS-SPEC-21-771F](21-visuals-and-artifacts.md#mus-spec-21-771f) | The picture is drawn in a hidden window from the page's own sandboxed origin with the theme, sized to the page's height (bounded), with network only when the page has it, and the window is closed after success, failure or a timeout. | [`the page is drawn to a PNG in a hidden window sized to its content, with network only when granted, and the window always closes`](../../../packages/agent-app/tests/visualize-771.test.ts) |
| [MUS-SPEC-21-771G](21-visuals-and-artifacts.md#mus-spec-21-771g) | By default Muster's coding-client home does not link another app's visualize plugin (in any marketplace) or visualize skill, keeps the person's other plugins and skills, and installs Muster's own visualize skill; choosing an installed version in Skills & plugins links only that one and leaves Muster's skill out, Off loads neither, and choosing Muster's again copies its skill back. | [`Muster's home leaves out another app's visualize plugin and installs Muster's own visualize skill`](../../../packages/agent-app/tests/visualize-771.test.ts) |
| [MUS-SPEC-21-771H](21-visuals-and-artifacts.md#mus-spec-21-771h) | With no other app's plugin cache, an agent chat gets Muster's visualize skill and turn notes that name only Muster's own visual tools (render_html with its image option, diagram and chart blocks), never another app's visualize plugin. | [`with no other app's plugin cache, an agent chat is told to visualize with Muster's own tools`](../../../packages/agent-app/tests/visualize-771.test.ts) |
| [MUS-SPEC-21-771I](21-visuals-and-artifacts.md#mus-spec-21-771i) | A page the agent showed with render_html is its own row between the tool groups before and after it, in the saved and the live chat view. | [`a shown page is its own row between the tool groups before and after it`](../../../packages/agent-app/tests/visual-rows-stay-open-771.test.ts) |
| [MUS-SPEC-21-771J](21-visuals-and-artifacts.md#mus-spec-21-771j) | A finished turn folds its tool activity but never the page it showed. | [`a finished turn folds its tool activity but never the page it showed`](../../../packages/agent-app/tests/visual-rows-stay-open-771.test.ts) |
| [MUS-SPEC-21-771K](21-visuals-and-artifacts.md#mus-spec-21-771k) | A render_html that failed or drew nothing folds with its tools like any tool row. | [`a page that failed or is still drawing folds with its tools like any tool row`](../../../packages/agent-app/tests/visual-rows-stay-open-771.test.ts) |
| [MUS-SPEC-21-788A](21-visuals-and-artifacts.md#mus-spec-21-788a) | Right-click on the gallery hero, a gallery thumbnail, a gallery file link, a tool-row thumbnail, an inline reply image and the open image viewer each asks for the image menu, with that image's chat and path. | [`Right-click on every chat image surface asks for the image menu with its path`](../../../packages/agent-app/tests/image-context-menu-788-dom.tsx) |
| [MUS-SPEC-21-788B](21-visuals-and-artifacts.md#mus-spec-21-788b) | Cmd+C in the open image viewer asks the app to copy the shown image to the clipboard. | [`Cmd+C in the image viewer copies the image`](../../../packages/agent-app/tests/image-context-menu-788-dom.tsx) |
| [MUS-SPEC-21-788C](21-visuals-and-artifacts.md#mus-spec-21-788c) | The ContextMenu key and Shift+F10 on a focused image ask for the image menu, placed at the image. | [`ContextMenu key and Shift+F10 open the image menu on a focused image`](../../../packages/agent-app/tests/image-context-menu-788-dom.tsx) |
| [MUS-SPEC-21-788D](21-visuals-and-artifacts.md#mus-spec-21-788d) | When the file is gone, choosing Copy image copies the picture already shown in the chat. | [`A missing file copies the image from its loaded pixels`](../../../packages/agent-app/tests/image-context-menu-788-dom.tsx) |
| [MUS-SPEC-21-788E](21-visuals-and-artifacts.md#mus-spec-21-788e) | The native image menu has Copy image, Copy path, Reveal in Finder, an Open with submenu of the apps for images, Save as and Open in Canvas, all enabled for a file on disk. | [`The image menu lists Copy image, Copy path, Reveal, Open with, Save as and Open in Canvas`](../../../packages/agent-app/tests/image-context-menu-788.test.ts) |
| [MUS-SPEC-21-788F](21-visuals-and-artifacts.md#mus-spec-21-788f) | Copy image writes the picture itself to the clipboard; Copy path writes the absolute path the runtime resolved. | [`Copy image puts the picture on the clipboard and Copy path the absolute path`](../../../packages/agent-app/tests/image-context-menu-788.test.ts) |
| [MUS-SPEC-21-788G](21-visuals-and-artifacts.md#mus-spec-21-788g) | When the file is gone, Reveal, Open with, Save as and Open in Canvas are disabled, the menu says why, and Copy image and Copy path stay enabled. | [`A missing file disables file actions with a reason and keeps Copy image`](../../../packages/agent-app/tests/image-context-menu-788.test.ts) |
| [MUS-SPEC-21-788H](21-visuals-and-artifacts.md#mus-spec-21-788h) | Reveal and Open with act on the absolute path the runtime resolved, and an image path outside its folder or not named by the chat is refused before any action. | [`Reveal and Open with use the path the runtime checked, never the renderer's`](../../../packages/agent-app/tests/image-context-menu-788.test.ts) |
| [MUS-SPEC-21-788I](21-visuals-and-artifacts.md#mus-spec-21-788i) | Save as asks where to save, named after the image, and copies the file there; cancelling writes nothing. | [`Save as copies the file to the place the user picks`](../../../packages/agent-app/tests/image-context-menu-788.test.ts) |
| [MUS-SPEC-21-361A](21-visuals-and-artifacts.md#mus-spec-21-361a) | A closed mermaid fence in a reply draws as a diagram block with its title; while the reply is still streaming the fence stays a code block. | [`a closed mermaid fence in a reply draws as a diagram; while streaming it stays code`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-361B](21-visuals-and-artifacts.md#mus-spec-21-361b) | A mermaid fence that does not parse shows the "Couldn’t render this diagram" card with the parse error and a Show source control that reveals the source. | [`an invalid mermaid fence shows the error card with the parse error and its source`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-361C](21-visuals-and-artifacts.md#mus-spec-21-361c) | A chart fence in the short form draws a Vega chart with its title and kind, offers a Table view of the data, and disposes the chart view when it is switched away or unmounted. | [`a chart fence draws a Vega chart with its title, a table view and disposal on unmount`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-361D](21-visuals-and-artifacts.md#mus-spec-21-361d) | An html-report frame is sandboxed to scripts only (no same-origin, popups, forms or top navigation), sends no referrer, grants no permissions, and is served from its own muster-report origin; a page that must not run gets an empty sandbox. | [`a report frame is scripts-only: no same-origin, served from its own muster-report origin`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-361E](21-visuals-and-artifacts.md#mus-spec-21-361e) | The report origin serves every report with a content security policy that allows no network and no way out of the sandbox. | [`the CSP allows no network at all and no way out of the sandbox`](../../../packages/agent-app/tests/report-origin.test.ts) |
| [MUS-SPEC-21-361F](21-visuals-and-artifacts.md#mus-spec-21-361f) | A chart whose category axis has no sort keeps the rows in the order the reply wrote them (Jan to Jun stays Jan to Jun); an explicit sort and quantitative or temporal channels are left as written. | [`charts: categories keep the data order unless the spec sorts them (months are not alphabetised)`](../../../packages/agent-app/tests/rich-block.test.ts) |
| [MUS-SPEC-21-361G](21-visuals-and-artifacts.md#mus-spec-21-361g) | A report's title decodes HTML entities once (`&amp;lt;` stays `&lt;`) and keeps no tag, even one split to survive a single strip. | [`reports: a title decodes entities once and never keeps a tag`](../../../packages/agent-app/tests/rich-block.test.ts) |
| [MUS-SPEC-21-787A](21-visuals-and-artifacts.md#mus-spec-21-787a) | A mermaid fence still streaming is shown as code, and the highlighter colours it with the Mermaid grammar (keyword and node text in different colours, tokens spelling the source exactly). | [`a streaming mermaid fence is shown as code coloured by the Mermaid grammar`](../../../packages/agent-app/tests/mermaid-787.test.ts) |
| [MUS-SPEC-21-787B](21-visuals-and-artifacts.md#mus-spec-21-787b) | A drawn diagram’s header starts with a Show code switch; pressing it swaps the drawing for the whole source and the button becomes Show diagram; the source stays in the DOM, visually hidden, while the drawing shows. | [`a diagram header switches between Show code and Show diagram; the source stays in the DOM for Find`](../../../packages/agent-app/tests/mermaid-787-dom.tsx) |
| [MUS-SPEC-21-787C](21-visuals-and-artifacts.md#mus-spec-21-787c) | A click on a diagram opens it full size, where Copy image puts a PNG on the clipboard through the shell and the Download menu saves an SVG carrying the theme background and a PNG. | [`clicking a diagram opens it full size with Copy image and Save as PNG and SVG, the theme background baked in`](../../../packages/agent-app/tests/mermaid-787-dom.tsx) |
| [MUS-SPEC-21-787D](21-visuals-and-artifacts.md#mus-spec-21-787d) | A diagram that does not parse shows the error card with the parse error, and Show source reveals the source (the existing test for MUS-SPEC-21-361B). | [`an invalid mermaid fence shows the error card with the parse error and its source`](../../../packages/agent-app/tests/rich-block-components.tsx) |
| [MUS-SPEC-21-787E](21-visuals-and-artifacts.md#mus-spec-21-787e) | When the diagram block’s chunk or the Mermaid library fails to load, the block says it couldn’t load the renderer and its Retry imports the chunk again and draws the diagram. | [`a renderer chunk that fails to load shows Retry, and Retry loads it again`](../../../packages/agent-app/tests/mermaid-787-dom.tsx) |
| [MUS-SPEC-21-787F](21-visuals-and-artifacts.md#mus-spec-21-787f) | A mermaid fence stored in an older reply as plain Markdown draws with the Show code switch and its source, with no migration. | [`a mermaid fence saved in an older chat draws with the switch, with no migration`](../../../packages/agent-app/tests/mermaid-787-dom.tsx) |
| [MUS-SPEC-21-578A](21-visuals-and-artifacts.md#mus-spec-21-578a) | A render_html page draws inline in the chat as a "Page" block: mounted when it nears the viewport, scripts-only sandbox, the app theme in the frame URL, a network opt-in note, the standard chrome, and full screen with zoom. | [`a render_html page draws inline in the chat: themed, scripts-only sandbox, mounted near the viewport, full screen with zoom`](../../../packages/agent-app/tests/html-preview-components.tsx) |
| [MUS-SPEC-21-578B](21-visuals-and-artifacts.md#mus-spec-21-578b) | preview_open with a URL opens the agent's browser tab, shows the live mini player (or the right pane when asked), refuses non-web URLs, and reports plainly when the server is not running. | [`preview_open(url) opens the agent tab, shows the mini player (or the pane) and reports an unreachable server`](../../../packages/agent-app/tests/html-preview.test.ts) |
| [MUS-SPEC-21-786A](21-visuals-and-artifacts.md#mus-spec-21-786a) | A notebook is read as Markdown, code and raw cells; each saved output shows as an image, else HTML, else text (stream, plain text or a traceback without colour codes); blank and malformed outputs are dropped. | [`a notebook is read as cells with their saved outputs: image over HTML over text, nothing executed`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786B](21-visuals-and-artifacts.md#mus-spec-21-786b) | A notebook that is not JSON, not nbformat 4, or over the cell, output or text limits is refused with a plain sentence instead of a broken preview. | [`a notebook that cannot be shown says why in a sentence`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786C](21-visuals-and-artifacts.md#mus-spec-21-786c) | A Mermaid file holding a URL, a %%{ }%% block, front matter other than a title, raw HTML, node metadata, an img:/image: key or url()/@import is refused before rendering; ordinary diagrams, a title, class annotations and <br> are accepted. | [`a Mermaid file with URLs, configuration, raw HTML or image keys is refused before it reaches Mermaid`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786D](21-visuals-and-artifacts.md#mus-spec-21-786d) | .ipynb files open in the notebook preview and .mmd/.mermaid files in the diagram preview; .json is unchanged. | [`.ipynb opens as a notebook and .mmd or .mermaid as a diagram, not as JSON or plain text`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786E](21-visuals-and-artifacts.md#mus-spec-21-786e) | A measure-only page is served with a CSP whose only script source is the SHA-256 hash of Muster's height reporter, which is injected before the page; without measure, or for a page that runs, nothing changes. | [`a measure-only report runs Muster's height reporter and no script of its own`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786F](21-visuals-and-artifacts.md#mus-spec-21-786f) | A saved HTML output's document carries the active theme's colour scheme, background, text and border colours, holds the output unchanged, and strips characters that could close its style. | [`a saved HTML output is framed in the app colours for light and dark, and the theme cannot break out of its style`](../../../packages/agent-app/tests/notebook-mermaid-786.test.ts) |
| [MUS-SPEC-21-786G](21-visuals-and-artifacts.md#mus-spec-21-786g) | In a real browser a notebook HTML output, served measure-only in the app's sandbox frame, reports its own content height (the frame takes it, and grows for taller content) while its inline script, event handlers, data: script and nested frame never run. | [`a notebook HTML output fits its frame to its content while none of its own scripts run`](../../../packages/agent-app/tests/html-sandbox-security.suite.ts) |
| [MUS-SPEC-21-786H](21-visuals-and-artifacts.md#mus-spec-21-786h) | Opening an .ipynb file tab shows its cells: Markdown through the chat renderer, code syntax-coloured, stream text as pre, images inline, the HTML output in a measure-only muster-report frame; View source and View notebook switch views; nothing asks to run code. | [`a notebook opens as cells: Markdown rendered, code highlighted, saved outputs shown and nothing run`](../../../packages/agent-app/tests/notebook-mermaid-786-dom.tsx) |
| [MUS-SPEC-21-786I](21-visuals-and-artifacts.md#mus-spec-21-786i) | A notebook with 2000 HTML outputs mounts frames only for outputs near the viewport, at most 16 in document order; each frame takes the height its page reports; one that leaves is unmounted and keeps its last height as a placeholder; scrolling back frames it again. | [`only HTML outputs near the viewport get frames, at most 16, each sized to its content and kept as a placeholder when it leaves`](../../../packages/agent-app/tests/notebook-mermaid-786-dom.tsx) |
| [MUS-SPEC-21-786J](21-visuals-and-artifacts.md#mus-spec-21-786j) | Opening a .mmd file tab draws the diagram with its type and title, zoom controls and Expand; Expand opens a full-size dialog with the drawing and Close returns; View source and View diagram switch views; no error appears. | [`a Mermaid file draws as a diagram, toggles to its source and back, and Expand opens it full size and closes`](../../../packages/agent-app/tests/notebook-mermaid-786-dom.tsx) |
| [MUS-SPEC-21-786K](21-visuals-and-artifacts.md#mus-spec-21-786k) | A Mermaid file that does not parse shows "Unable to render diagram: <message>" with its source and Retry; a file with a URL or a %%{ }%% block shows why it is not drawn, with its source, and never reaches Mermaid. | [`an invalid Mermaid file shows the error with its source; a file with a URL or configuration is never handed to Mermaid`](../../../packages/agent-app/tests/notebook-mermaid-786-dom.tsx) |
| [MUS-SPEC-21-786L](21-visuals-and-artifacts.md#mus-spec-21-786l) | Switching the app between dark and light re-serves a notebook HTML output in the new colour scheme and redraws a Mermaid file in the new theme. | [`both previews follow the app theme: HTML outputs are framed in the active colours and diagrams redraw in light and dark`](../../../packages/agent-app/tests/notebook-mermaid-786-dom.tsx) |
| [MUS-SPEC-21-366A](21-visuals-and-artifacts.md#mus-spec-21-366a) | A GLB file opens as an interactive 3D preview: canvas, camera views, model info, wireframe, full screen, and all graphics and worker resources released on close. | [`a GLB model opens as an interactive 3D preview: canvas, views, info, wireframe, full screen, released on close`](../../../packages/agent-app/tests/model-viewer-dom.tsx) |
| [MUS-SPEC-21-363A](21-visuals-and-artifacts.md#mus-spec-21-363a) | Devices start off. Agent access is a separate switch that turns off with devices, and settings are saved 0600. | [`manager: off by default; agent access is a separate opt-in that never outlives devices; settings persist 0600`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363B](21-visuals-and-artifacts.md#mus-spec-21-363b) | The helper installs from the shipped lockfile with scripts off. The install is atomic and a failed one leaves nothing behind. | [`helper install: npm ci of the shipped lockfile with scripts off, atomic, sentinel last; failures leave nothing`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363C](21-visuals-and-artifacts.md#mus-spec-21-363c) | The helper starts on loopback with a per-launch token, a private TMPDIR and an allowlisted environment. | [`helper: banner parsing, loopback-only args with a token, isolated TMPDIR, env scrubbed`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363D](21-visuals-and-artifacts.md#mus-spec-21-363d) | WebCodecs is set up from the AVCC description and decodes queued frames. An unsupported profile asks for MJPEG. | [`iOS H.264 decodes with WebCodecs and falls back to MJPEG when the profile cannot be decoded`](../../../packages/agent-app/tests/devices-components.tsx) |
| [MUS-SPEC-21-363E](21-visuals-and-artifacts.md#mus-spec-21-363e) | AVCC envelopes demux in order however they are split. A backlog reopens for a keyframe, and MJPEG works on request. | [`iOS H.264: AVCC envelopes demuxed however they arrive; seed, description and frames forwarded in order; a backlog reopens for a fresh keyframe; MJPEG on request`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363F](21-visuals-and-artifacts.md#mus-spec-21-363f) | Android frames stay in order. A backlog skips to the next keyframe and asks for a new one. | [`Android link: H.264 forwarded in order, a backlog skips to the next keyframe and asks for one`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363G](21-visuals-and-artifacts.md#mus-spec-21-363g) | Each device family gets its own frame. The rail uses that OS's names and leaves out what the device lacks. | [`each device wears its own frame and the rail uses its own OS terms`](../../../packages/agent-app/tests/devices-components.tsx) |
| [MUS-SPEC-21-363H](21-visuals-and-artifacts.md#mus-spec-21-363h) | Consent is checked per call. Read-only chats only look, user control blocks input, and taps are scaled from the screenshot. | [`agent tools: consent re-checked per call, read-only chats look only, user control stops input, taps scaled from the screenshot`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363I](21-visuals-and-artifacts.md#mus-spec-21-363i) | MCP routes get the device server and note; routes with no MCP have both removed. | [`routes without MCP never hear about the device tools; MCP routes get the server and the note`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363J](21-visuals-and-artifacts.md#mus-spec-21-363j) | A checksum mismatch is refused. A match is cached with its source and licence noted, and offline keeps Muster's own body. | [`realistic models: SHA-256 mismatch refused, cache hit, offline fallback, metadata records source and no licence`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363K](21-visuals-and-artifacts.md#mus-spec-21-363k) | The DeviceKit descriptor is read and checked through the read-only route, and sliced chromes fall back to Muster's frame. | [`real frames, iOS: the helper's DeviceKit descriptor is read and validated; images come from its read-only route; sliced chromes fall back`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363L](21-visuals-and-artifacts.md#mus-spec-21-363l) | Discovery lists both platforms. A failed boot gives a plain-English reason and resets the state. | [`manager: discovery lists devices; a failed boot says why in plain English and resets the state`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363M](21-visuals-and-artifacts.md#mus-spec-21-363m) | USB Android phones are listed from adb devices -l by model with a generic frame; an unauthorized one is listed with a fix line. | [`physical Android: adb devices -l lists USB phones by model with a generic frame, and an unauthorized one with a fix`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363N](21-visuals-and-artifacts.md#mus-spec-21-363n) | Without an Android SDK, adb from PATH or Homebrew lists USB phones and goes on the helper's PATH; the emulator is never run. | [`physical Android: without an SDK, adb from PATH or Homebrew serves USB phones and the emulator is never run`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363O](21-visuals-and-artifacts.md#mus-spec-21-363o) | A USB phone opens through the helper's stream without a boot, shut down and rotate are refused, and Install APK runs adb install -r on a chosen .apk only. | [`physical Android: opens without booting, streams through the helper, refuses shutdown, and Install APK runs adb install -r`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-363P](21-visuals-and-artifacts.md#mus-spec-21-363p) | device_list leaves the USB phone out and says why; device_open, device_screenshot, device_tap and device_type on it are refused with that reason and nothing reaches the phone; the emulator still works. | [`agent tools never list, open, watch or drive a phone connected over USB`](../../../packages/agent-app/tests/devices.test.ts) |
| [MUS-SPEC-21-785A](21-visuals-and-artifacts.md#mus-spec-21-785a) | Inline and display formulas typeset with their labels; display maths scrolls sideways; prices, shell variables, code and links stay as written. | [`a reply typesets inline and display maths, labelled, with display maths scrolling sideways`](../../../packages/agent-app/tests/markdown-math-dom.tsx) |
| [MUS-SPEC-21-785B](21-visuals-and-artifacts.md#mus-spec-21-785b) | Prices and shell variables stay plain text; code spans, code blocks and links are untouched. | [`maths parsing: prices, shell variables, code, escapes and links stay text`](../../../packages/agent-app/tests/markdown-math.test.ts) |
| [MUS-SPEC-21-785C](21-visuals-and-artifacts.md#mus-spec-21-785c) | The four delimiters typeset as inline or display formulas. | [`maths parsing: the four delimiters, display blocks and source offsets`](../../../packages/agent-app/tests/markdown-math.test.ts) |
| [MUS-SPEC-21-785D](21-visuals-and-artifacts.md#mus-spec-21-785d) | While a reply streams, an unfinished formula shows as its source. | [`maths parsing: an unfinished formula stays text at every point of a streaming reply`](../../../packages/agent-app/tests/markdown-math.test.ts) |
| [MUS-SPEC-21-785E](21-visuals-and-artifacts.md#mus-spec-21-785e) | TeX pipes inside a table cell do not break the table; a display equation's `=` line is not read as a heading. | [`maths parsing: TeX pipes stay in their table cell and a display = line is not a heading`](../../../packages/agent-app/tests/markdown-math.test.ts) |
| [MUS-SPEC-21-785F](21-visuals-and-artifacts.md#mus-spec-21-785f) | While a reply streams an unfinished formula shows as its source; invalid TeX shows its source. | [`a streaming formula shows its source until it closes, and invalid TeX shows its source`](../../../packages/agent-app/tests/markdown-math-dom.tsx) |
| [MUS-SPEC-21-785G](21-visuals-and-artifacts.md#mus-spec-21-785g) | Copying a selection that includes a formula copies the whole TeX source with its delimiters; the same for Mermaid diagrams. | [`copying a selection with maths or a diagram gives back the TeX and the fenced source`](../../../packages/agent-app/tests/markdown-math-dom.tsx) |
| [MUS-SPEC-21-785H](21-visuals-and-artifacts.md#mus-spec-21-785h) | Replies render formulas, on by default. | [`maths is on by default and the Chat setting turns it off`](../../../packages/agent-app/tests/markdown-math-dom.tsx) |
| [MUS-SPEC-21-829A](21-visuals-and-artifacts.md#mus-spec-21-829a) | A diagram header offers Edit; Edit shows the source beside a preview that redraws about 250 ms after typing stops; source that does not parse shows its parse error and keeps the last good drawing. | [`editing a diagram redraws the preview as you type and keeps the last good drawing on a parse error`](../../../packages/agent-app/tests/visual-edit-829-dom.tsx) |
| [MUS-SPEC-21-829B](21-visuals-and-artifacts.md#mus-spec-21-829b) | Cancel closes the editor, the block draws the original source again and nothing is saved. | [`cancel closes the editor, draws the original and saves nothing`](../../../packages/agent-app/tests/visual-edit-829-dom.tsx) |
| [MUS-SPEC-21-829C](21-visuals-and-artifacts.md#mus-spec-21-829c) | Save stores a Canvas linked to the chat and the visual with the original as version 1 and the edit as version 2; the block draws the edit with an Original/Edited switch; a fresh mount (restart) still draws the edit. | [`saving keeps the edit as version 2 of a linked canvas, the original stays one click away, and a reload draws the edit`](../../../packages/agent-app/tests/visual-edit-829-dom.tsx) |
| [MUS-SPEC-21-829D](21-visuals-and-artifacts.md#mus-spec-21-829d) | A chart's Edit shows its JSON; invalid JSON shows the parse error and keeps the last good chart; a report's Edit re-registers the draft in its sandbox after the debounce; Save links the canvas to the chart or report. | [`charts and html reports edit with a live preview and save as linked canvases`](../../../packages/agent-app/tests/visual-edit-829-dom.tsx) |
| [MUS-SPEC-21-829E](21-visuals-and-artifacts.md#mus-spec-21-829e) | A render_html card's Edit shows the stored page's HTML; Save links an html canvas to that page; the card then shows the edit in the scripts-only, themed sandbox. | [`a render_html page edits with a live preview and the card shows the saved edit in its sandbox`](../../../packages/agent-app/tests/visual-edit-829-dom.tsx) |
| [MUS-SPEC-21-829F](21-visuals-and-artifacts.md#mus-spec-21-829f) | artifacts.canvas.create with a visual link keeps the link, the original as version 1 and the edit as version 2; a second edit canvas for the same visual or one with no chat is refused; the link and both versions survive a service restart; an older canvases table gains the link column. | [`a saved visual edit is a canvas linked to its chat and visual, and it survives a restart`](../../../packages/agent-app/tests/visual-edit-829.test.ts) |
| [MUS-SPEC-21-829G](21-visuals-and-artifacts.md#mus-spec-21-829g) | The next turn in the chat carries a visual-edits context block with the edited source in a fence of its kind; a visual with no edit and another chat's edits are left out. | [`the next turn carries the edited source of a visual, and only in its own chat`](../../../packages/agent-app/tests/visual-edit-829.test.ts) |
| [MUS-SPEC-21-829H](21-visuals-and-artifacts.md#mus-spec-21-829h) | render_html with `replaces` naming an earlier page of the chat stores the new page and appends it as the next version of the canvas linked to the original page (version 1 the original, author agent); the answer marks an update, which no tool row draws as a second card; a later update through either reference reaches the same canvas, and a user edit in between keeps its place in the sequence. | [`the agent updates a page in place: one canvas holds every version, the user's edits included`](../../../packages/agent-app/tests/visual-update-829.test.ts) |
| [MUS-SPEC-21-829I](21-visuals-and-artifacts.md#mus-spec-21-829i) | render_html with `replaces` naming another chat's page, an unknown page or a malformed reference is refused with a tool error that says what to do; nothing is stored and no canvas changes. | [`updating a page from another chat, or one that does not exist, is refused`](../../../packages/agent-app/tests/visual-update-829.test.ts) |
| [MUS-SPEC-21-829J](21-visuals-and-artifacts.md#mus-spec-21-829j) | A completed update row reads "Updated <title>" (running: "Updating"), has no page of its own and groups with the tool activity around it, while the original page stays its own visual row. | [`an update reads as a compact Updated row and the page is not drawn twice`](../../../packages/agent-app/tests/visual-update-829.test.ts) |
| [MUS-SPEC-21-829K](21-visuals-and-artifacts.md#mus-spec-21-829k) | A page card with versions shows "vN of N" with previous and next in its header, draws the newest version, steps back through a user edit (drawn from its text) to version 1 (the stored page), and jumps to the newest when the agent adds a version. | [`the page card keeps earlier versions behind a v2-of-3 switch and follows the agent's update`](../../../packages/agent-app/tests/visual-update-829-dom.tsx) |
| [MUS-SPEC-21-829L](21-visuals-and-artifacts.md#mus-spec-21-829l) | The render_html tool description and Muster's visualize skill each mention `replaces`; the next turn does not send the agent its own update back as a user edit, but does carry a user edit made after it. | [`agents are told about replaces, and the next turn carries only the user's edits`](../../../packages/agent-app/tests/visual-update-829.test.ts) |
| [MUS-SPEC-21-829M](21-visuals-and-artifacts.md#mus-spec-21-829m) | A watched office file refreshes once about 1 s after the last change; other files in its folder and writes that leave its content unchanged never refresh it; refreshes of one file never overlap (a change during one gives exactly one more); one watch per file, closed when its last preview leaves. | [`a file change settles into one refresh, one at a time, and an unchanged file never refreshes`](../../../packages/agent-app/tests/office-live-829.test.ts) |
| [MUS-SPEC-21-829N](21-visuals-and-artifacts.md#mus-spec-21-829n) | office.live.watch on an office_render result re-renders the changed file with the LibreOffice already there into new page images; a failed render keeps the last pages and reports the error; with no LibreOffice it fails and downloads nothing; a file preview only reports the change. | [`an office_render preview re-renders a changed file with the installed LibreOffice and keeps the last pages when a render fails`](../../../packages/agent-app/tests/office-live-829.test.ts) |
| [MUS-SPEC-21-829O](21-visuals-and-artifacts.md#mus-spec-21-829o) | An office_render tool row on screen watches its file, swaps in the new pages and says Updated just now; a failed refresh keeps the pages and shows the error; off screen or unmounted it stops watching. | [`an office_render row redraws its pages when the file changes, only while it is on screen`](../../../packages/agent-app/tests/office-live-829-dom.tsx) |
| [MUS-SPEC-21-829P](21-visuals-and-artifacts.md#mus-spec-21-829p) | The file viewer's office preview re-reads a changed file in place and says Updated just now; a failed re-read keeps the last preview and shows the error; closing it stops watching. | [`the file viewer's office preview redraws in place when the file changes and keeps the last preview on a failure`](../../../packages/agent-app/tests/office-live-829-dom.tsx) |
| [MUS-SPEC-21-844A](21-visuals-and-artifacts.md#mus-spec-21-844a) | The app row of a tool that declares a UI resource is its own row and its HTML is read from that same server. | [`a tool that declares a ui:// resource gets its app row, read from its own server`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844B](21-visuals-and-artifacts.md#mus-spec-21-844b) | Ui/initialize is answered with the 2026-01-26 host info; tool-input then tool-result are sent only after initialized. | [`the bridge answers ui/initialize, then sends the tool input and result only after the app says it is initialized`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844C](21-visuals-and-artifacts.md#mus-spec-21-844c) | A read-only tool runs on the app's own server; another server's, an app-hidden or an unknown tool is refused. | [`the app calls a read-only tool on its own server through the host, never another server's or an app-hidden tool`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844D](21-visuals-and-artifacts.md#mus-spec-21-844d) | In a read-only chat the app's mutating call is refused and never reaches the server. | [`a read-only chat refuses the app's mutating tool call and the server never runs it`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844E](21-visuals-and-artifacts.md#mus-spec-21-844e) | A Workspace chat asks on the approval card for the app's mutating call (approve runs it, decline refuses it); Full access runs it without a card. | [`the app's mutating tool call waits on the same approval card, and full access runs it without one`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844F](21-visuals-and-artifacts.md#mus-spec-21-844f) | Ui/open-link needs a click and an http(s) URL; ui/message fills the composer and never sends. | [`ui/open-link opens the in-app browser only after a click, and ui/message fills the composer without sending`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844G](21-visuals-and-artifacts.md#mus-spec-21-844g) | No network by default; after Allow only the declared https domains, never http, frames, workers or forms. | [`an app has no network until the person allows it, and then only its declared https domains`](../../../packages/agent-app/tests/mcp-apps-844.test.ts) |
| [MUS-SPEC-21-844H](21-visuals-and-artifacts.md#mus-spec-21-844h) | An app that cannot load shows the tool's text result, no frame. | [`an MCP app that cannot load shows the tool's text result instead`](../../../packages/agent-app/tests/mcp-apps-844-dom.tsx) |
| [MUS-SPEC-21-844I](21-visuals-and-artifacts.md#mus-spec-21-844i) | The app frame is scripts-only on its own origin; its bridge answers only that frame and routes tools/call to the host. | [`an MCP app row draws in the scripts-only sandbox and answers the app over the bridge`](../../../packages/agent-app/tests/mcp-apps-844-dom.tsx) |

### Side chats

<a id="mus-spec-21-43a"></a>
#### MUS-SPEC-21-43A: Back to chat returns to the parent conversation

- Precondition: A side chat was opened from a main chat. Its tab fills the maximized right pane, so the main conversation is covered.
- Action: Click "Back to chat" in the side chat's header.
- Expected result: The main chat the side chat was opened from is the active conversation, the pane is restored so the conversation shows beside it, the conversation's message box has focus, and the side chat stays open with its messages.
- Test: `packages/agent-app/tests/side-chat-back-dom.tsx::Back to chat opens the parent conversation and keeps the side chat tab`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: The pane's maximize state is held by a small stand-in with the same toggle contract as the real resource pane. The test does not show which chat is recorded as the parent when the side chat is created (the runtime stores `parentChatId`); it supplies it.
- Evidence: UNVERIFIED

<a id="mus-spec-21-43b"></a>
#### MUS-SPEC-21-43B: No Back to chat without a parent

- Precondition: A side chat that was created with no main chat open, and one whose parent chat has since been deleted.
- Action: Show each side chat's tab.
- Expected result: The header has no "Back to chat" control for either, and still has Open the resource, Promote and Discard.
- Test: `packages/agent-app/tests/side-chat-back-dom.tsx::No Back to chat control without a parent conversation`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Office runtime (#789)

<a id="mus-spec-21-789a"></a>
#### MUS-SPEC-21-789A: A LibreOffice the user installed is used

- Precondition: LibreOffice is in a standard install location or on PATH. Muster's own copy may also be downloaded.
- Action: Ask the runtime for soffice, ensure it, and read its status.
- Expected result: The user's soffice is returned, no download request is made, and the status says the source is installed.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::a LibreOffice the user installed is used and nothing is downloaded`
- Environment: Install locations and PATH are temp folders; the network is a fake.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789b"></a>
#### MUS-SPEC-21-789B: First use downloads the pinned LibreOffice with progress

- Precondition: No LibreOffice is installed and Muster has not downloaded one.
- Action: Ensure the runtime twice at the same time, then again.
- Expected result: One download of the pinned build is made from its first URL, progress goes from 0 to the full size and then through verifying and installing, soffice is inside Muster's data folder, the status says downloaded with the pinned version and its size, and the archive is deleted after install.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::the pinned LibreOffice downloads into Muster's data folder with progress`
- Environment: Fake download server and fake unpacker; a temp data folder. Nothing is downloaded for real.
- Known gaps: The real hdiutil, tar and msiexec unpack and the real network are not exercised; a manual smoke covers macOS.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789c"></a>
#### MUS-SPEC-21-789C: An interrupted download resumes

- Precondition: A download dropped its connection part way through.
- Action: Ensure the runtime again.
- Expected result: The kept bytes are reported as a partial download, the next request asks for `bytes=<kept>-`, progress starts from the kept bytes, and the install completes. A server that answers the range with the whole file gets a fresh file, not an appended copy.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::an interrupted download resumes from the partial file`
- Environment: Fake download server that drops the connection once; no network.
- Known gaps: The real hdiutil, tar and msiexec unpack and the real network are not exercised; a manual smoke covers macOS.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789d"></a>
#### MUS-SPEC-21-789D: A download that fails its checksum is deleted

- Precondition: The server sends bytes that differ from the pinned build.
- Action: Ensure the runtime, then try again.
- Expected result: The attempt fails with a checksum error, nothing is unpacked, the file is deleted, the status shows the error and no partial bytes, and the next attempt starts from zero.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::a download that fails its checksum is rejected and deleted`
- Environment: Fake download server; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789e"></a>
#### MUS-SPEC-21-789E: Install is atomic

- Precondition: The download is complete and correct.
- Action: Unpack fails part way, then unpacks nothing, then unpacks correctly.
- Expected result: After each failure the data folder holds no staging or install folder and the status says none. After the good unpack exactly one install folder for the pinned version exists, with its manifest, and no staging folder is left.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::a failed unpack leaves no half-installed runtime`
- Environment: Fake unpacker; temp data folder.
- Known gaps: The real hdiutil, tar and msiexec unpack and the real network are not exercised; a manual smoke covers macOS.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789f"></a>
#### MUS-SPEC-21-789F: Remove deletes only Muster's copy

- Precondition: Muster downloaded LibreOffice; separately, only the user's own install exists; separately, a download was interrupted.
- Action: Remove the runtime.
- Expected result: Muster's install folder is gone and the status says none; with only the user's install nothing is removed and their soffice is still there; a partial download is deleted.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::remove deletes only Muster's downloaded copy`
- Environment: Fake download server and unpacker; temp folders.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789g"></a>
#### MUS-SPEC-21-789G: Another app's runtime folders are never probed

- Precondition: No LibreOffice is installed and no other app's runtime is present.
- Action: Read the status, ensure the runtime and read the status again, recording every path probed. List the install locations for macOS, Linux and Windows and the document preview's list.
- Expected result: No probed path is outside the allowed set, no candidate is in a hidden folder of the home folder, and Muster's own soffice is available.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::another app's runtime folders are never probed`
- Environment: Recording probe; fake download server and unpacker.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789h"></a>
#### MUS-SPEC-21-789H: The document preview uses the office runtime

- Precondition: The office runtime is set for the preview and has no copy yet.
- Action: Look up soffice for a preview, download the runtime, and look it up again.
- Expected result: The first lookup fails with the LibreOffice-missing message that names Settings and makes no request; after the download the lookup returns Muster's soffice.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::the document preview finds soffice through the office runtime`
- Environment: Fake download server and unpacker.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789i"></a>
#### MUS-SPEC-21-789I: Rendering gives page images

- Precondition: A .docx file and a PDF.
- Action: Render each.
- Expected result: soffice runs headless with an isolated profile to convert to PDF, pdf.js draws page-1.png and page-2.png (real PNG bytes), the PDF is written next to them, the temp folder is empty and the source is unchanged. The PDF needs no LibreOffice and maxPages limits the images.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::rendering an office file gives page images and cleans its temp folder`
- Environment: soffice is a fake that writes a fixture PDF; pdf.js and its canvas run for real in Node.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789j"></a>
#### MUS-SPEC-21-789J: A render past its timeout stops and cleans up

- Precondition: A conversion that never finishes, and one that fails.
- Action: Render with a short timeout.
- Expected result: The render rejects with a timed-out message well before the test limit, the conversion is aborted, the temp folder is empty and the output folder has no files. A failed conversion leaves the temp folder empty too.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::a render that runs past its timeout stops and leaves no temp files`
- Environment: Fake conversion that waits for its abort signal.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789k"></a>
#### MUS-SPEC-21-789K: Settings shows and downloads the runtime

- Precondition: The office domain runs with no LibreOffice.
- Action: Read the status, start the download, wait for it, then remove.
- Expected result: The first status says none with the pinned version and size, download returns while downloading, progress events with received bytes arrive, the last event is idle with source downloaded under Muster's data folder, and remove reports none.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::Settings commands report the runtime and download it in the background`
- Environment: Office domain with fake download server and unpacker; no network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789l"></a>
#### MUS-SPEC-21-789L: Pinned builds are official and checksummed

- Precondition: The pinned build table in the office runtime.
- Action: Look up the build for each platform and processor.
- Expected result: Each has the pinned version, a 64-character SHA-256, a size between 100 MB and 500 MB and only download.documentfoundation.org or downloadarchive.documentfoundation.org URLs; an unknown platform has no build.
- Test: `packages/agent-app/tests/office-runtime-789.test.ts::every pinned LibreOffice build is an official https download with a SHA-256`
- Environment: None; reads constants.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Image context menu

<a id="mus-spec-21-788a"></a>
#### MUS-SPEC-21-788A: Right-click on any chat image opens the image menu

- Precondition: A chat shows images in a turn gallery (hero, thumbnail strip and file links), in a tool row's thumbnails, inline in a reply, and in the zoomed image viewer.
- Action: Right-click each image.
- Expected result: Each right-click asks the app for one image menu, sent with the chat, the path the chat named and, for a folder image, the folder and its folder-relative path. The browser's own context menu is suppressed.
- Test: `packages/agent-app/tests/image-context-menu-788-dom.tsx::Right-click on every chat image surface asks for the image menu with its path`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: The native menu itself is not drawn in this suite; its items are checked in MUS-SPEC-21-788E. Images from a connected server (attachment links) are not covered.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788b"></a>
#### MUS-SPEC-21-788B: Cmd+C in the image viewer copies the image

- Precondition: The zoomed image viewer is open on a chat image.
- Action: Press Cmd+C (Ctrl+C off macOS) with no text selected.
- Expected result: The app is asked to copy that image (by its chat and path) as a picture.
- Test: `packages/agent-app/tests/image-context-menu-788-dom.tsx::Cmd+C in the image viewer copies the image`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: The system clipboard itself is checked in MUS-SPEC-21-788F, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788c"></a>
#### MUS-SPEC-21-788C: The keyboard opens the image menu

- Precondition: A chat image has keyboard focus.
- Action: Press the ContextMenu key, then Shift+F10.
- Expected result: Each press asks for the image menu for that image, once, and the key does nothing else.
- Test: `packages/agent-app/tests/image-context-menu-788-dom.tsx::ContextMenu key and Shift+F10 open the image menu on a focused image`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: Keyboard movement inside the native menu is the operating system's and is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788d"></a>
#### MUS-SPEC-21-788D: Copy image falls back to the loaded picture when the file is gone

- Precondition: An image in an older chat was shown, and its file has since been deleted.
- Action: Right-click it and choose Copy image.
- Expected result: The app reports the file is missing and the chat sends the picture it already loaded, so Copy image still works.
- Test: `packages/agent-app/tests/image-context-menu-788-dom.tsx::A missing file copies the image from its loaded pixels`
- Environment: DOM suite (linkedom) with a stubbed bridge; no provider or network.
- Known gaps: The suite cannot decode real pixels, so it sends the loaded data URL as is; turning a scaled thumbnail into PNG runs only in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788e"></a>
#### MUS-SPEC-21-788E: The image menu lists every action

- Precondition: A chat image whose file exists, and an app that opens images is installed.
- Action: Open the image menu.
- Expected result: The menu holds the six actions in order, Open with lists the installed image apps, and every action is enabled.
- Test: `packages/agent-app/tests/image-context-menu-788.test.ts::The image menu lists Copy image, Copy path, Reveal, Open with, Save as and Open in Canvas`
- Environment: Node test with a fake runtime, menu, clipboard and dialog; no Electron.
- Known gaps: The real native menu drawing is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788f"></a>
#### MUS-SPEC-21-788F: Copy image and Copy path use the system clipboard

- Precondition: A chat image whose file exists.
- Action: Choose Copy image, then Copy path.
- Expected result: The clipboard gets an image made from the file on disk, then the absolute path as text.
- Test: `packages/agent-app/tests/image-context-menu-788.test.ts::Copy image puts the picture on the clipboard and Copy path the absolute path`
- Environment: Node test with a fake runtime, menu, clipboard and dialog; no Electron.
- Known gaps: Pasting into another app is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788g"></a>
#### MUS-SPEC-21-788G: A missing file disables file actions with a reason

- Precondition: A chat image whose file has been deleted.
- Action: Open the image menu.
- Expected result: File actions are disabled, a disabled line says the file is no longer on disk, Copy image stays enabled and asks the chat for its loaded picture.
- Test: `packages/agent-app/tests/image-context-menu-788.test.ts::A missing file disables file actions with a reason and keeps Copy image`
- Environment: Node test with a fake runtime, menu, clipboard and dialog; no Electron.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788h"></a>
#### MUS-SPEC-21-788H: File actions use only paths the runtime checked

- Precondition: A chat image inside a folder, a path that escapes the folder with `..`, and an absolute path the chat never named.
- Action: Choose Reveal and Open with on the first; ask for the menu on the other two.
- Expected result: Reveal shows the resolved file, Open with opens it in the chosen app, and the other two are refused with no menu and no file action.
- Test: `packages/agent-app/tests/image-context-menu-788.test.ts::Reveal and Open with use the path the runtime checked, never the renderer's`
- Environment: Node test with a fake runtime, menu, clipboard and dialog, and the runtime files domain over a temporary folder; no Electron.
- Known gaps: Finder itself is not opened.
- Evidence: UNVERIFIED

<a id="mus-spec-21-788i"></a>
#### MUS-SPEC-21-788I: Save as writes a copy where the user picks

- Precondition: A chat image whose file exists.
- Action: Choose Save as, pick a place; then choose Save as again and cancel.
- Expected result: The file is copied to the chosen place once; the cancelled save writes nothing.
- Test: `packages/agent-app/tests/image-context-menu-788.test.ts::Save as copies the file to the place the user picks`
- Environment: Node test with a fake runtime, menu, clipboard and dialog; no Electron.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Rich replies: diagrams, charts and reports

<a id="mus-spec-21-361a"></a>
#### MUS-SPEC-21-361A: Mermaid diagram renders

- Precondition: An assistant reply holds a mermaid fence (`flowchart LR`), first still open while streaming, then with its closing marker.
- Action: Show the reply while the fence is open, then once the closing fence arrives, then remount it.
- Expected result: While open the fence is an ordinary code block and the diagram renderer is not called. Once closed it becomes a ready "diagram" block titled "Flowchart" with the drawn SVG in its stage, the prose before it kept. Remounting the same source is served from the cache without rendering again.
- Test: `packages/agent-app/tests/rich-block-components.tsx::a closed mermaid fence in a reply draws as a diagram; while streaming it stays code`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that returns an SVG.
- Known gaps: The real mermaid library is not loaded in this suite: the stub stands in for it, so layout and theming of the real SVG are not asserted.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361b"></a>
#### MUS-SPEC-21-361B: Invalid Mermaid shows its source and the error

- Precondition: An assistant reply holds a closed mermaid fence whose source does not parse.
- Action: Show the reply, then click "Show source" on the error card.
- Expected result: The block is in its error state with "Couldn’t render this diagram" and the parse error text, never a blank block; "Show source" reveals the original source.
- Test: `packages/agent-app/tests/rich-block-components.tsx::an invalid mermaid fence shows the error card with the parse error and its source`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that throws the parse error.
- Known gaps: The parse error comes from the stub, not from the real mermaid parser.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361c"></a>
#### MUS-SPEC-21-361C: Vega chart renders

- Precondition: An assistant reply holds a closed chart fence: `{"type":"bar","title":"Users","data":[…],"x":"w","y":"u"}`.
- Action: Show the reply, switch to Table, back to Chart, then unmount the reply.
- Expected result: A ready "chart" block titled "Users" of kind "Bar chart" mounts one chart view, with the actions Show, Chart, Table, Copy source, Download, Open in tab, Full screen in that order. Table shows the columns w and u and two rows and disposes the chart view; Chart draws it again; unmounting disposes it.
- Test: `packages/agent-app/tests/rich-block-components.tsx::a chart fence draws a Vega chart with its title, a table view and disposal on unmount`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Vega mount is a stub that records mounts and disposals.
- Known gaps: The real vega and vega-lite libraries are not loaded in this suite; the spec expansion to Vega-Lite is covered separately by tests/rich-block.test.ts.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361d"></a>
#### MUS-SPEC-21-361D: HTML report runs without same-origin access

- Precondition: A report HTML document is shown through the shared sandboxed frame, once with scripts allowed and once without.
- Action: Render the frame each way.
- Expected result: With scripts the iframe sandbox is exactly "allow-scripts", referrer policy "no-referrer", allow "", and its src is a `muster-report://<32 hex>/index.html?v=1` URL registered through `reports.open`. Without scripts the sandbox attribute is empty.
- Test: `packages/agent-app/tests/rich-block-components.tsx::a report frame is scripts-only: no same-origin, served from its own muster-report origin`
- Environment: DOM suite (linkedom) with a stubbed bridge that answers `reports.open`.
- Known gaps: linkedom does not enforce the sandbox; tests/run-html-sandbox-security.mjs checks enforcement in headless Chrome when Chrome is present.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361e"></a>
#### MUS-SPEC-21-361E: HTML report content security policy

- Precondition: The report origin builds its content security policy for a report.
- Action: Build the policy for a report with scripts and for one without.
- Expected result: With scripts the policy sets default, connect, frame, child, worker, object, form-action, base-uri and manifest sources to 'none', images to data: and blob: only, fonts to data: only and scripts to inline only; it holds no http(s) source, wildcard, eval or own-origin source. A page that must not run gets `script-src 'none'`.
- Test: `packages/agent-app/tests/report-origin.test.ts::the CSP allows no network at all and no way out of the sandbox`
- Environment: Node test of the report registry; no Electron window.
- Known gaps: Header delivery through the real `muster-report://` protocol handler is covered by the wiring test in the same file, not by this one.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361f"></a>
#### MUS-SPEC-21-361F: Chart categories keep the data order

- Precondition: An assistant reply holds a closed chart fence whose bar chart has months Jan to Jun on a nominal x axis with no `sort`.
- Action: Parse the fence for drawing; repeat with the bars inside a layer, with an explicit `sort: "-y"`, and in the short form.
- Expected result: The nominal and ordinal channels get `sort: null`, so the axis reads Jan, Feb, Mar, Apr, May, Jun as written, not alphabetically; the layered spec gets the same; an explicit sort stays `-y`; the quantitative y channel gets no sort.
- Test: `packages/agent-app/tests/rich-block.test.ts::charts: categories keep the data order unless the spec sorts them (months are not alphabetised)`
- Environment: Node test of the pure chart model; no renderer.
- Known gaps: The drawn axis order was checked by hand in an isolated app instance, not by an automated render.
- Evidence: UNVERIFIED

<a id="mus-spec-21-361g"></a>
#### MUS-SPEC-21-361G: Report titles decode once and keep no tags

- Precondition: An html-report whose `<title>` is `A &amp;lt;b&amp;gt; C`, another with `Q&amp;A &lt;3`, and an `<h1>` holding a split tag `a<<b>script>b`.
- Action: Read each report's title for its block header and tab.
- Expected result: The titles are `A &lt;b&gt; C` (decoded once, not twice), `Q&A <3`, and a title with no `<tag`.
- Test: `packages/agent-app/tests/rich-block.test.ts::reports: a title decodes entities once and never keeps a tag`
- Environment: Node test of the pure report model; no renderer.
- Known gaps: Titles are rendered as text, so this guards correctness, not injection.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787a"></a>
#### MUS-SPEC-21-787A: A streaming diagram shows coloured source

- Precondition: An assistant reply is streaming a mermaid fence whose closing marker has not arrived; MessageBody keeps it as a code block (MUS-SPEC-21-361A).
- Action: Ask the highlight worker to colour the fence's source as `mermaid`.
- Expected result: The worker knows the Mermaid grammar: it returns one row of tokens per line, at least two different colours, and tokens that spell the source exactly.
- Test: `packages/agent-app/tests/mermaid-787.test.ts::a streaming mermaid fence is shown as code coloured by the Mermaid grammar`
- Environment: Node test that drives the real highlight worker with the real grammars; no renderer.
- Known gaps: That the open fence stays code and renders once it closes is asserted by MUS-SPEC-21-361A, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787b"></a>
#### MUS-SPEC-21-787B: Show code and Show diagram

- Precondition: A reply holds a closed mermaid fence that draws.
- Action: Click Show code in the block header, then Show diagram.
- Expected result: The header reads Show code, Copy source, Download, Open in tab, Full screen. While the drawing shows, the full source is in the DOM, visually hidden, not `hidden` and not `aria-hidden`. Show code (pressed) replaces the drawing with the visible source and the button becomes Show diagram; Show diagram draws it again.
- Test: `packages/agent-app/tests/mermaid-787-dom.tsx::a diagram header switches between Show code and Show diagram; the source stays in the DOM for Find`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that returns an SVG.
- Known gaps: Find in chat counts matches from the message text and paints them over the DOM; a match inside the hidden source is counted and has a range, but Find does not switch the block to Show code to make it visible.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787c"></a>
#### MUS-SPEC-21-787C: Full size with Copy image and Save

- Precondition: A diagram block has drawn.
- Action: Click the drawing, then Copy image, then Download SVG and Download PNG from the Download menu.
- Expected result: The full-size view opens with the drawing. Copy image sends a `data:image/png;base64,` URL through `clipboard.writeImage` and the button reads Image copied. The SVG is saved as `Flowchart.svg`, starts with an XML header and its root has a `background-color` style; the PNG is saved as `Flowchart.png` with type `image/png`.
- Test: `packages/agent-app/tests/mermaid-787-dom.tsx::clicking a diagram opens it full size with Copy image and Save as PNG and SVG, the theme background baked in`
- Environment: DOM suite (linkedom) with a stubbed bridge; Image and the canvas are stubs, and downloads are captured at the link.
- Known gaps: The main-process side of `clipboard.writeImage` (PNG check, Electron clipboard write) is not exercised; the rasterized pixels are not compared.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787d"></a>
#### MUS-SPEC-21-787D: A diagram that does not parse shows the error and its source

- Precondition: A reply holds a closed mermaid fence whose source does not parse.
- Action: Show the reply, then click Show source.
- Expected result: The error card says "Couldn’t render this diagram" with the parse error; Show source shows the source. The wording is the app's shared error card, not "Unable to render diagram".
- Test: `packages/agent-app/tests/rich-block-components.tsx::an invalid mermaid fence shows the error card with the parse error and its source`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that throws the parse error.
- Known gaps: Same test as MUS-SPEC-21-361B. The source is one click away (Show source), not shown at once.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787e"></a>
#### MUS-SPEC-21-787E: A renderer that fails to load can be retried

- Precondition: The diagram block's chunk fails to load once with "Failed to fetch dynamically imported module"; separately, the Mermaid library fails to load once.
- Action: Show a mermaid fence, click Retry on the error card; repeat for the library failure.
- Expected result: The card says "Couldn’t load the diagram renderer" with the loader's message. Retry imports the chunk a second time (two loads, not a replayed failure) and the diagram draws; for the library, Retry renders again and the diagram draws.
- Test: `packages/agent-app/tests/mermaid-787-dom.tsx::a renderer chunk that fails to load shows Retry, and Retry loads it again`
- Environment: DOM suite (linkedom) with a stubbed bridge; the chunk loader is swapped through `setRichBodyLoaders` and the renderer is a stub.
- Known gaps: Whether the browser re-fetches a module whose fetch failed is up to its module map; this test shows the app asks again.
- Evidence: UNVERIFIED

<a id="mus-spec-21-787f"></a>
#### MUS-SPEC-21-787F: Older chats draw with no migration

- Precondition: A reply saved before this change: plain Markdown holding a sequenceDiagram fence, with no flags or metadata.
- Action: Show the stored text.
- Expected result: The diagram draws with the Show code switch, its source is in the DOM, and the prose after the block is kept.
- Test: `packages/agent-app/tests/mermaid-787-dom.tsx::a mermaid fence saved in an older chat draws with the switch, with no migration`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Agent pages and previews

<a id="mus-spec-21-578a"></a>
#### MUS-SPEC-21-578A: render_html shows an agent page inline with the theme

- Precondition: An agent called render_html; the tool row holds the stored page id "Revenue dashboard", which asked for network.
- Action: Show the card, scroll it near the viewport, allow network for the page, open full screen and zoom in.
- Expected result: No frame mounts until the card nears the viewport; then the "Revenue dashboard" Page block opens the page through `htmlRenders.open`, with sandbox "allow-scripts" and a `muster-report://` src carrying the `#muster-theme=` fragment. The network note says https only; allowing it calls `htmlRenders.allowNetwork` and reloads the page. The actions are Copy source, Download, Open in tab, Full screen; full screen has zoom (125% after one Zoom in).
- Test: `packages/agent-app/tests/html-preview-components.tsx::a render_html page draws inline in the chat: themed, scripts-only sandbox, mounted near the viewport, full screen with zoom`
- Environment: DOM suite (linkedom) with a stubbed bridge and a fake IntersectionObserver.
- Known gaps: Live theme switches reaching an open page are asserted by the agent-page frame block of the same suite, not by this check.
- Evidence: UNVERIFIED

<a id="mus-spec-21-578b"></a>
#### MUS-SPEC-21-578B: preview_open shows a running dev server

- Precondition: A chat whose agent calls preview_open with a URL, against a fake browser host; once for a reachable server and once for one that refuses the connection.
- Action: Call preview_open with `0.0.0.0:5173`, then with panel: true, then with refused URL schemes (file:, javascript:, muster-report:, ftp:, empty), then against the stopped server on port 3000.
- Expected result: The agent tab opens localhost port 5173, the renderer gets a previewShown event for the chat's agent tab with panel false, and the answer mentions the mini player; panel: true sends panel true. Every refused scheme is an error. Against the stopped server the answer is an error naming "Connection refused (-102)" and the dev server, and the person still sees the preview with its unreachable page.
- Test: `packages/agent-app/tests/html-preview.test.ts::preview_open(url) opens the agent tab, shows the mini player (or the pane) and reports an unreachable server`
- Environment: Node test of the browser bridge with a fake browser host; no Electron window or real server.
- Known gaps: The mini player's streamed frames are not asserted here.
- Evidence: UNVERIFIED

### Notebook and Mermaid file previews

<a id="mus-spec-21-786a"></a>
#### MUS-SPEC-21-786A: Notebook cells and outputs are read as saved

- Precondition: An nbformat 4 notebook with a Markdown cell, a code cell whose outputs are stream text, an HTML table with a plain-text fallback, a PNG with HTML and text fallbacks, a traceback with colour codes and a blank stream, and a raw cell.
- Action: Parse the notebook for preview; also parse one with only a kernelspec language and one whose image is not base64.
- Expected result: Language "python"; cells markdown, code, raw with their line arrays joined as written; outputs in order: "loaded 12 rows", the table HTML (not its plain text), the PNG as a data URL with whitespace removed (not its HTML), and "ValueError: bad / line 2" with no escape codes; the blank stream is dropped. A kernelspec language "R" gives "r"; a malformed image is not shown.
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::a notebook is read as cells with their saved outputs: image over HTML over text, nothing executed`
- Environment: Node test of the pure parser (src/shared/notebook.ts); no renderer.
- Known gaps: Output kinds beyond PNG, JPEG, GIF, WebP, HTML and text (SVG, LaTeX, widgets, JavaScript) fall back to their text form.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786b"></a>
#### MUS-SPEC-21-786B: An unreadable notebook says why

- Precondition: Notebook texts that are cut-off JSON, nbformat 3, 2001 cells, a cell with 201 outputs, and a cell over 512,000 characters.
- Action: Parse each for preview.
- Expected result: Each throws a sentence: "not valid JSON", "version 4 notebooks", "up to 2000 cells", "too many outputs", "too large". The preview shows it in its error card and the View source toggle still shows the file.
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::a notebook that cannot be shown says why in a sentence`
- Environment: Node test of the pure parser; no renderer.
- Known gaps: The error card itself is not asserted in the DOM suite.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786c"></a>
#### MUS-SPEC-21-786C: Unsafe Mermaid files are refused before rendering

- Precondition: Five ordinary diagrams (a flowchart, a titled sequence diagram, a class with <<interface>>, labels with <br>, a commented pie) and thirteen hostile ones.
- Action: Check each text with the file preview's pre-render check.
- Expected result: The ordinary ones pass. Each hostile one is refused with its reason: a URL (https, protocol-relative, data:), a configuration block (with and without spaces), front matter with config, raw HTML (img, script, a comment), node metadata, an img: key, url().
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::a Mermaid file with URLs, configuration, raw HTML or image keys is refused before it reaches Mermaid`
- Environment: Node test of the pure check (src/shared/mermaid-file.ts); no renderer.
- Known gaps: The check is lexical: it may refuse an unusual but harmless diagram (a label that reads like a URL).
- Evidence: UNVERIFIED

<a id="mus-spec-21-786d"></a>
#### MUS-SPEC-21-786D: Notebook and Mermaid files get their own previews

- Precondition: File names analysis/observations.ipynb, docs/flow.mmd, docs/FLOW.MERMAID and data.json.
- Action: Ask which preview each opens in.
- Expected result: notebook, mermaid, mermaid (any case), json.
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::.ipynb opens as a notebook and .mmd or .mermaid as a diagram, not as JSON or plain text`
- Environment: Node test of the file-type dispatch; the DOM suite opens real tabs.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786e"></a>
#### MUS-SPEC-21-786E: Measure-only pages allow only the height reporter

- Precondition: A report registry and a page holding an inline script.
- Action: Register it with scripts off and measure on, with scripts off only, with scripts on and measure on, and re-register a measured key without measure.
- Expected result: Measure-only: script-src is exactly the reporter's hash (no unsafe-inline, unsafe-hashes or https:), connect-src 'none' even with network, and the reporter is injected before the page. Scripts off only: script-src 'none', no reporter. Scripts on: unchanged ('unsafe-inline'). Re-registering without measure drops it.
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::a measure-only report runs Muster's height reporter and no script of its own`
- Environment: Node test of the report origin (src/main/report-origin.ts) and page preparation; no browser.
- Known gaps: That the browser enforces the CSP is MUS-SPEC-21-786G.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786f"></a>
#### MUS-SPEC-21-786F: HTML outputs are framed in the app colours

- Precondition: A table output and the dark theme's colours; a paragraph and the light theme's; a theme value holding `}</style><script>`.
- Action: Build the output document for each.
- Expected result: Dark: color-scheme:dark, background #1b1c1f, text #e6e7ea, borders #33363b, the table unchanged at the end. Light: color-scheme:light with its colours. The hostile value cannot close the style element.
- Test: `packages/agent-app/tests/notebook-mermaid-786.test.ts::a saved HTML output is framed in the app colours for light and dark, and the theme cannot break out of its style`
- Environment: Node test of the pure document builder; the DOM suite checks a live theme switch.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786g"></a>
#### MUS-SPEC-21-786G: HTML outputs fit their content and never run, in a real browser

- Precondition: Headless Chrome; a page holding a table, a 300px (then 640px) block, an inline script, an img onerror, an svg onload, a data: script and an srcdoc frame, each of which would post a message to the parent if it ran. Served by the real report registry measure-only, in a 600px-wide `sandbox="allow-scripts"` frame whose parent applies each reported height.
- Action: Load the frame with the 300px block, then with the 640px block.
- Expected result: The reported height is the content plus padding (between 320 and 380px, then between 660 and 720px), the frame is exactly that tall, the taller content reports at least 300px more, and none of the five probes ran. With scripts on instead (checked once by hand) the inline script, onerror and svg onload all run, so the probes are live.
- Test: `packages/agent-app/tests/html-sandbox-security.suite.ts::a notebook HTML output fits its frame to its content while none of its own scripts run`
- Environment: Headless Chrome over CDP (tests/run-html-sandbox-security.mjs); skipped when Chrome is not installed.
- Known gaps: The served page and frame match the app's, but the frame is in a plain page, not inside Electron with the muster-report:// protocol handler.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786h"></a>
#### MUS-SPEC-21-786H: A notebook opens as a document

- Precondition: A workspace holds analysis.ipynb: a Markdown cell ("# Quarterly results", bold "12%") and a Python cell with stream text, an HTML table holding a script, and a PNG.
- Action: Open the file, let the HTML output come near the viewport, then View source and View notebook.
- Expected result: The tab shows the notebook preview "2 cells · python" with "Saved outputs only. Code is never executed."; the heading and bold text are rendered Markdown; the code is coloured; outputs show as pre, a frame and an inline data-URL image. The frame mounts only once near the viewport, with sandbox "allow-scripts" (never same-origin) and a muster-report:// src; it was opened with scripts false and measure true. No command asks to run anything. View source shows the JSON source; View notebook returns.
- Test: `packages/agent-app/tests/notebook-mermaid-786-dom.tsx::a notebook opens as cells: Markdown rendered, code highlighted, saved outputs shown and nothing run`
- Environment: DOM suite (linkedom) through the real FileTab and store, with a stubbed bridge, a stand-in highlighter worker and a fake IntersectionObserver.
- Known gaps: Maths in Markdown cells comes with the chat renderer's maths support (#785), not asserted here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786i"></a>
#### MUS-SPEC-21-786I: At most 16 output frames, mounted near the viewport

- Precondition: A notebook of 20 cells with 100 HTML outputs each ("saved 0-0" to "saved 19-99").
- Action: Bring the first 40 outputs near the viewport; send the first frame heights 137 then 212 (and 999 from another window); scroll to the last outputs; scroll back to the top.
- Expected result: All 2000 outputs are in the page and observed, with no frame until the observer reports. Near the top: exactly 16 frames, the first "saved 0-0" and the 16th "saved 0-15". The first frame is 137px, then 212px; the foreign message is ignored. At the end: a frame for "saved 19-99", still at most 16, the first frame unmounted and its place 212px tall. Back at the top, "saved 0-0" is framed again with no placeholder height.
- Test: `packages/agent-app/tests/notebook-mermaid-786-dom.tsx::only HTML outputs near the viewport get frames, at most 16, each sized to its content and kept as a placeholder when it leaves`
- Environment: DOM suite (linkedom) with a fake IntersectionObserver standing in for scrolling and report-height messages standing in for the page.
- Known gaps: Real scrolling and layout are not exercised here; MUS-SPEC-21-786G checks the real height in Chrome.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786j"></a>
#### MUS-SPEC-21-786J: A Mermaid file opens as a diagram

- Precondition: A workspace holds flow.mmd, a flowchart titled "Checkout flow" in front matter; Mermaid is a stand-in renderer.
- Action: Open the file, Expand, Close, View source, View diagram.
- Expected result: The diagram is drawn from the file text, labelled "Flowchart · Checkout flow" and "Flowchart: Checkout flow", with zoom controls. Expand opens "Checkout flow (full size)" holding the drawing; Close full size view closes it. View source shows the source table; View diagram draws it again. No alert at any point.
- Test: `packages/agent-app/tests/notebook-mermaid-786-dom.tsx::a Mermaid file draws as a diagram, toggles to its source and back, and Expand opens it full size and closes`
- Environment: DOM suite (linkedom) through the real FileTab, with a stand-in Mermaid renderer.
- Known gaps: Mermaid itself is not run; its strict security level and sanitizing are covered by the chat diagram cases.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786k"></a>
#### MUS-SPEC-21-786K: Invalid or unsafe Mermaid files show their source

- Precondition: broken.mmd (the renderer fails with "Parse error on line 2: Expecting a node"), tracker.mmd (a click with an https URL) and config.mermaid (a %%{init}%% block).
- Action: Open broken.mmd, then Retry once the renderer works; open the other two.
- Expected result: broken.mmd: "Unable to render diagram: Parse error on line 2: Expecting a node", the source below, a Retry that draws the diagram. tracker.mmd and config.mermaid: "This diagram contains a URL / a %%{ }%% configuration block, so Muster does not draw it. Its source is shown below.", the source, no Retry, and the renderer was never called.
- Test: `packages/agent-app/tests/notebook-mermaid-786-dom.tsx::an invalid Mermaid file shows the error with its source; a file with a URL or configuration is never handed to Mermaid`
- Environment: DOM suite (linkedom) through the real FileTab, with a stand-in Mermaid renderer.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-786l"></a>
#### MUS-SPEC-21-786L: Both previews follow the app theme

- Precondition: analysis.ipynb and flow.mmd open in turn, starting in the dark theme.
- Action: Frame the HTML output, switch to light; open the diagram, switch to dark.
- Expected result: The output document is color-scheme:dark, then re-served color-scheme:light; the diagram is drawn with the light theme, then redrawn with the dark one, and stays drawn.
- Test: `packages/agent-app/tests/notebook-mermaid-786-dom.tsx::both previews follow the app theme: HTML outputs are framed in the active colours and diagrams redraw in light and dark`
- Environment: DOM suite (linkedom); theme tokens are read from the data-theme attribute.
- Known gaps: Pixel colours are not compared; screenshots were not taken (the running app was not used).
- Evidence: UNVERIFIED

### 3D models

<a id="mus-spec-21-366a"></a>
#### MUS-SPEC-21-366A: 3D model preview

- Precondition: A workspace folder holds models/cube.glb (a 24-vertex, 12-triangle cube).
- Action: Open it in a tab, open Model info, turn on Wireframe, choose Front, enter and leave full screen, then close it.
- Expected result: The block goes loading then ready, labelled "3D model · GLB: cube.glb", with a keyboard-reachable canvas and a toolbar holding Reset view, Wireframe, Save image of this view, Model info and the Front, 3/4 view, Top, Right views. Info shows 24 vertices, 12 triangles, size 1.00 × 1.00 × 1.00 and GLB · 2 KiB; Wireframe toggles; a view choice renders a frame; full screen enters and exits; the file is read in one chunk. Closing disposes the engine, releases the GL context and terminates the parse worker.
- Test: `packages/agent-app/tests/model-viewer-dom.tsx::a GLB model opens as an interactive 3D preview: canvas, views, info, wireframe, full screen, released on close`
- Environment: DOM suite (linkedom) built by tests/run-model-viewer-dom.mjs, with a fake WebGL renderer and a stubbed `files.modelChunk` bridge.
- Known gaps: No real GPU draws the model; pixels are not compared.
- Evidence: UNVERIFIED

### Devices (#363)

<a id="mus-spec-21-363a"></a>
#### MUS-SPEC-21-363A: Devices are off until turned on, and agent access is a separate switch

- Precondition: A fresh data folder with no device settings.
- Action: Read the settings, turn agent access on while devices are off, turn devices on, turn agent access on, then turn devices off.
- Expected result: Devices start off and agent access cannot be turned on while devices are off. With devices on, agent access turns on separately; turning devices off also turns agent access off. Settings are saved with owner-only (0600) permissions.
- Test: `packages/agent-app/tests/devices.test.ts::manager: off by default; agent access is a separate opt-in that never outlives devices; settings persist 0600`
- Environment: Node test with fakes for simctl, adb and the helper; no simulator, emulator or network.
- Known gaps: The Settings screen is not clicked here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363b"></a>
#### MUS-SPEC-21-363B: The device helper is installed at run time from the pinned lockfile

- Precondition: Devices are on, and the helper has not been installed.
- Action: Install the helper, then repeat with an install that fails partway.
- Expected result: The helper is installed with npm ci from the lockfile shipped with Muster, with package scripts off, into a temporary folder that is moved into place, and the ready marker is written last. A failed install leaves no folder and no marker, and the error says why.
- Test: `packages/agent-app/tests/devices.test.ts::helper install: npm ci of the shipped lockfile with scripts off, atomic, sentinel last; failures leave nothing`
- Environment: Node test with a fake npm; no network.
- Known gaps: The real download from the npm registry is not made in this test.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363c"></a>
#### MUS-SPEC-21-363C: The helper listens on loopback only, behind a token

- Precondition: An installed helper.
- Action: Start the helper and read its startup banner.
- Expected result: The helper is started bound to 127.0.0.1 with a bearer token for this launch, a private TMPDIR, and an environment limited to an allowlist plus the SDK tools on PATH. Its banner is parsed for the port.
- Test: `packages/agent-app/tests/devices.test.ts::helper: banner parsing, loopback-only args with a token, isolated TMPDIR, env scrubbed`
- Environment: Node test with a fake helper process.
- Known gaps: No real helper binary is started.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363d"></a>
#### MUS-SPEC-21-363D: iOS video decodes with WebCodecs and falls back to MJPEG

- Precondition: A device tab for an iPhone whose feed sends an AVCC description and H.264 frames.
- Action: Deliver the description and frames, then deliver a description this window cannot decode.
- Expected result: The feed configures the WebCodecs decoder from the AVCC description and decodes the frames that follow, including those that arrived while it was being set up. A description that is not supported makes the app ask main for the MJPEG stream.
- Test: `packages/agent-app/tests/devices-components.tsx::iOS H.264 decodes with WebCodecs and falls back to MJPEG when the profile cannot be decoded`
- Environment: DOM suite (linkedom) with a fake VideoDecoder and the device bridge faked.
- Known gaps: A real decoder and GPU are not used; pixels are not compared.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363e"></a>
#### MUS-SPEC-21-363E: iOS H.264 frames reach the screen in order and a backlog gets a fresh keyframe

- Precondition: A booted iPhone and a helper that serves the AVCC stream.
- Action: Stream envelopes split at arbitrary byte boundaries, let the viewer fall behind, then ask for MJPEG.
- Expected result: Envelopes are demuxed however the bytes are split. The seed picture, the description and the frames go to the viewer in order. A viewer about a second behind makes main reopen the stream for a fresh keyframe instead of queueing. A request for MJPEG switches the stream.
- Test: `packages/agent-app/tests/devices.test.ts::iOS H.264: AVCC envelopes demuxed however they arrive; seed, description and frames forwarded in order; a backlog reopens for a fresh keyframe; MJPEG on request`
- Environment: Node test with fakes for simctl, adb and the helper; no simulator, emulator or network.
- Known gaps: A real simulator stream is covered only by the device smoke, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363f"></a>
#### MUS-SPEC-21-363F: Android H.264 frames stay in order and a backlog skips to a keyframe

- Precondition: A running emulator and a helper socket sending scrcpy H.264 frames.
- Action: Stream frames, then let the viewer fall behind.
- Expected result: Frames reach the viewer in order. A backlog drops frames up to the next keyframe and asks the device for a new one.
- Test: `packages/agent-app/tests/devices.test.ts::Android link: H.264 forwarded in order, a backlog skips to the next keyframe and asks for one`
- Environment: Node test with fakes for simctl, adb and the helper; no simulator, emulator or network.
- Known gaps: A real emulator stream is covered only by the device smoke, not here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363g"></a>
#### MUS-SPEC-21-363G: Each device has its own frame and its own controls

- Precondition: Device tabs for iPhones, iPads, Pixel phones, a foldable, a watch, a TV and a car display.
- Action: Open each one and read its frame and its control rail.
- Expected result: Each device gets the frame that matches what it reports (the simctl device type, the AVD config, or the picture's shape for a foldable's posture). The rail uses its own OS's terms: Home and App Switcher on iOS; Back, Home and Recents on Android. Watches, TVs and car displays have no Recents and no Rotate.
- Test: `packages/agent-app/tests/devices-components.tsx::each device wears its own frame and the rail uses its own OS terms`
- Environment: DOM suite (linkedom) with the device bridge faked.
- Known gaps: linkedom has no layout, so frame proportions are not measured; pixels are not compared.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363h"></a>
#### MUS-SPEC-21-363H: Agent device tools need consent and stop when the user takes control

- Precondition: Devices on, agent access on, and a chat with an open device session.
- Action: Call the tools from an agent chat, a read-only chat, after turning agent access off, and after the user takes control.
- Expected result: Consent is checked again on every call. A read-only chat can list and look but cannot tap or type. Under user control the agent's input is refused. Tap positions are scaled from the screenshot to the device.
- Test: `packages/agent-app/tests/devices.test.ts::agent tools: consent re-checked per call, read-only chats look only, user control stops input, taps scaled from the screenshot`
- Environment: Node test with fakes for simctl, adb and the helper; no simulator, emulator or network.
- Known gaps: Agents read the screen from screenshots only; the accessibility tree is not offered yet.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363i"></a>
#### MUS-SPEC-21-363I: Routes without MCP never hear about the device tools

- Precondition: Agent access on and the device tool launcher present.
- Action: Build the turn options for routes with native, none and MCP tool styles.
- Expected result: Routes that load MCP servers get the device server and its note. Routes that load none have both removed, so their instructions never name tools they cannot call.
- Test: `packages/agent-app/tests/devices.test.ts::routes without MCP never hear about the device tools; MCP routes get the server and the note`
- Environment: Node test of the provider routing; no provider runs.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363j"></a>
#### MUS-SPEC-21-363J: Realistic device models are downloaded, checked and cached, never bundled

- Precondition: Realistic models on and an empty model cache.
- Action: Fetch a model whose checksum does not match, one that matches, fetch it again, then fetch while offline.
- Expected result: A download whose SHA-256 does not match is refused and not cached. A matching one is cached with metadata that records its source and that it has no redistribution licence. A second request is served from the cache. Offline, the app keeps its own body.
- Test: `packages/agent-app/tests/devices.test.ts::realistic models: SHA-256 mismatch refused, cache hit, offline fallback, metadata records source and no licence`
- Environment: Node test with a fake fetch; no network.
- Known gaps: The real apple.com download and the visual quality of the converted model are not checked.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363k"></a>
#### MUS-SPEC-21-363K: Real iOS frames are read from the user's Xcode at run time

- Precondition: A helper that serves a DeviceKit chrome descriptor and its images.
- Action: Read the frame for a device, then for a device whose chrome is sliced.
- Expected result: The descriptor is read and checked, and the images come from the helper's read-only route. A sliced chrome falls back to Muster's own frame. Nothing is read from the repository or the build.
- Test: `packages/agent-app/tests/devices.test.ts::real frames, iOS: the helper's DeviceKit descriptor is read and validated; images come from its read-only route; sliced chromes fall back`
- Environment: Node test with synthetic fixtures made for the test.
- Known gaps: No real Xcode chrome is read here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363l"></a>
#### MUS-SPEC-21-363L: Device discovery lists devices and a failed boot says why

- Precondition: Devices on, with fake simctl and adb listings.
- Action: List devices, then boot one whose boot fails.
- Expected result: The list shows the simulators and emulators. A failed boot gives a plain-English reason and the device goes back to its earlier state.
- Test: `packages/agent-app/tests/devices.test.ts::manager: discovery lists devices; a failed boot says why in plain English and resets the state`
- Environment: Node test with fakes for simctl, adb and the helper; no simulator, emulator or network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363m"></a>
#### MUS-SPEC-21-363M: USB Android phones are listed, and an unauthorized one says how to fix it

- Precondition: The Android SDK is present; `adb devices -l` reports a running emulator, a Samsung phone connected over USB (state device, model SM_S921B), and a second phone that has not allowed USB debugging (state unauthorized).
- Action: List Android devices.
- Expected result: The emulator is listed under its AVD name as before. The Samsung is listed by its id with the name "Samsung SM-S921B", marked physical, running, with its Android version, a phone form factor and a generic Android frame. The unauthorized phone is listed with state unauthorized and a fix line telling the user to unlock the phone and accept the "Allow USB debugging?" prompt. No emulator console command (`emu`) is sent to a USB phone.
- Test: `packages/agent-app/tests/devices.test.ts::physical Android: adb devices -l lists USB phones by model with a generic frame, and an unauthorized one with a fix`
- Environment: Node test with fakes for adb, the helper process and its sockets; no phone, emulator or network.
- Known gaps: A real Samsung is checked by hand (PR notes); phones on Wi-Fi debugging are listed the same way but not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363n"></a>
#### MUS-SPEC-21-363N: Without the Android SDK, adb on PATH serves USB phones

- Precondition: No Android SDK folder; adb only at /opt/homebrew/bin/adb (Homebrew), and in a second run only in a folder on PATH.
- Action: Run the Android check, list Android devices and build the helper's environment.
- Expected result: The check is available and its detail names that adb and says emulators need the Android SDK. Listing calls that adb (with `devices -l`) and never runs the emulator. The helper's PATH starts with adb's folder. With no SDK and no adb anywhere, the check still says the Android SDK was not found.
- Test: `packages/agent-app/tests/devices.test.ts::physical Android: without an SDK, adb from PATH or Homebrew serves USB phones and the emulator is never run`
- Environment: Node test with fakes for adb, the helper process and its sockets; no phone, emulator or network.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363o"></a>
#### MUS-SPEC-21-363O: A USB phone streams through the helper, is never powered by Muster, and can install an APK

- Precondition: Devices on and the helper installed; a USB Samsung and an unauthorized phone listed.
- Action: Open the Samsung; try to shut it down and rotate it; open the unauthorized phone; install an APK on the Samsung from a chosen file, then from a file that is not an .apk, then from one adb refuses.
- Expected result: The Samsung opens without any boot request, and its stream and input go through the helper's serve-emu socket for its serial (the pinned scrcpy-server path). Shut down and rotate are refused with a reason and no adb command. The unauthorized phone is refused with the USB debugging fix. Install runs exactly `adb -s <serial> install -r <file>` and reports success. A file that is not an existing .apk is refused with no adb call, and adb's Failure line is reported.
- Test: `packages/agent-app/tests/devices.test.ts::physical Android: opens without booting, streams through the helper, refuses shutdown, and Install APK runs adb install -r`
- Environment: Node test with fakes for adb, the helper process and its sockets; no phone, emulator or network.
- Known gaps: Electron's file chooser and the Devices tab's Install APK button are not driven here; a real Samsung over USB is checked by hand.
- Evidence: UNVERIFIED

<a id="mus-spec-21-363p"></a>
#### MUS-SPEC-21-363P: Agents never use a phone connected over USB

- Precondition: "Let agents use devices" on; a Workspace chat; a running emulator and a USB phone listed, the phone with a live session the person opened.
- Action: The agent lists devices, then calls device_open, device_screenshot, device_tap and device_type on the phone, then device_open on the emulator.
- Expected result: The list shows the emulator and not the phone, with a line saying a phone connected over USB is the person's own and agents do not use it. Every call on the phone is refused with that reason, and no open, screenshot, tap or text reaches it. The emulator opens as before.
- Test: `packages/agent-app/tests/devices.test.ts::agent tools never list, open, watch or drive a phone connected over USB`
- Environment: Node test of the device tool runner with a fake device target; no phone, emulator or network.
- Known gaps: Whether agents may ever drive a real phone (an explicit opt-in) is a product decision not made here.
- Evidence: UNVERIFIED

### Maths in replies

<a id="mus-spec-21-785a"></a>
#### MUS-SPEC-21-785A: Inline and display maths typeset

- Precondition: An assistant reply holds `$x^2$`, `\(y_1\)` and a `$$…$$` display block, plus prices, a shell variable, a code span and a link.
- Action: Show the reply; then show one whose TeX uses `\href{javascript:…}` and `\htmlClass`.
- Expected result: The three formulas are typeset by KaTeX: inline ones are groups labelled "Inline equation", the display one is labelled "Display equation", is display style, sits in a horizontal scroller that takes keyboard focus, and carries MathML with its TeX annotation. Prices, `$HOME`, the code span and the link stay as written. TeX makes no `javascript:` link and no injected class.
- Test: `packages/agent-app/tests/markdown-math-dom.tsx::a reply typesets inline and display maths, labelled, with display maths scrolling sideways`
- Environment: DOM suite (linkedom) with a stubbed bridge and the real KaTeX.
- Known gaps: linkedom has no layout: that a long display formula actually scrolls, and the focus ring, are styling and are not measured.
- Evidence: local; cd packages/agent-app && npm run test:renderer (suite markdown-math-dom); exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785b"></a>
#### MUS-SPEC-21-785B: Prices, shell variables, code and links stay text

- Precondition: Prose with prices (`$5 and $10`, `$5-$10`, `$1,000,$2,000`), shell variables (`$HOME`, `${PATH}`, `$(pwd)`), code spans, indented code, links, autolinks, escaped dollars and citations like `\[1\]`.
- Action: Parse each with the parser replies use.
- Expected result: None of them becomes a formula and each keeps its text as written; a real formula later on the same line as a price still is one; a link or autolink keeps a `$` in its destination.
- Test: `packages/agent-app/tests/markdown-math.test.ts::maths parsing: prices, shell variables, code, escapes and links stay text`
- Environment: Node test of the remark pipeline (remark-parse, remark-gfm, remark-math on the patched tokenizer); no DOM.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/markdown-math.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785c"></a>
#### MUS-SPEC-21-785C: The four delimiters and display blocks

- Precondition: Text with `$…$`, `\(…\)`, `$$…$$` and `\[…\]`, display blocks on their own lines, formulas ending in a comma, TeX escapes and CRLF line ends.
- Action: Parse each.
- Expected result: Inline and display formulas come out in order with their TeX; Markdown block syntax inside a display block stays TeX; source offsets match the original text for every line ending.
- Test: `packages/agent-app/tests/markdown-math.test.ts::maths parsing: the four delimiters, display blocks and source offsets`
- Environment: Node test of the remark pipeline; no DOM.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/markdown-math.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785d"></a>
#### MUS-SPEC-21-785D: An unfinished formula stays text while streaming

- Precondition: A reply with an inline and a display formula, cut at every character as a stream would deliver it.
- Action: Parse every prefix.
- Expected result: No prefix throws; an unclosed `\(`, `$$` or `\[` stays text; once closed the formulas are read; a ```math fence counts only once closed.
- Test: `packages/agent-app/tests/markdown-math.test.ts::maths parsing: an unfinished formula stays text at every point of a streaming reply`
- Environment: Node test of the remark pipeline; no DOM.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/markdown-math.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785e"></a>
#### MUS-SPEC-21-785E: TeX pipes in tables and a display = line

- Precondition: Tables whose cells hold `$|x|$`, `\(\frac{1}{|x|}\)`, `\|x\|`, a formula opened in one row and closed in a later one, and literal dollars in links and code; a `\[ … \]` block whose middle line is a lone `=`.
- Action: Parse each.
- Expected result: Every row keeps its cell count; a pipe inside a formula stays in its cell; a formula split across rows is text; the display block is one formula, not a setext heading.
- Test: `packages/agent-app/tests/markdown-math.test.ts::maths parsing: TeX pipes stay in their table cell and a display = line is not a heading`
- Environment: Node test of the remark pipeline; no DOM.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --experimental-transform-types --test tests/markdown-math.test.ts; exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785f"></a>
#### MUS-SPEC-21-785F: Streaming and invalid formulas show their source

- Precondition: A reply streams `Energy \(E = mc`, then `… \(E = mc^2\) and $$\sum_i`, then the whole text; another reply holds invalid TeX (`$\frac{1}$`) beside a valid formula.
- Action: Show each stage, then the reply with invalid TeX.
- Expected result: An unfinished formula is never rendered: its source shows; the closed one typesets while the open display one stays as written; invalid TeX shows its source exactly as written, with no KaTeX error box.
- Test: `packages/agent-app/tests/markdown-math-dom.tsx::a streaming formula shows its source until it closes, and invalid TeX shows its source`
- Environment: DOM suite (linkedom) with a stubbed bridge and the real KaTeX.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && npm run test:renderer (suite markdown-math-dom); exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785g"></a>
#### MUS-SPEC-21-785G: Copy keeps the TeX and the diagram source

- Precondition: A reply with an inline formula, a display formula, a mermaid fence and prose, all rendered.
- Action: Copy a selection across the whole reply, part of one formula, a part inside the diagram, and plain prose only.
- Expected result: The whole-reply copy is the Markdown as written: TeX with its own delimiters and the diagram as its fenced source; the HTML flavour carries the TeX, not the glyphs or the SVG. Part of a formula copies the whole formula; a selection inside the diagram copies its fence; plain prose is left to the browser.
- Test: `packages/agent-app/tests/markdown-math-dom.tsx::copying a selection with maths or a diagram gives back the TeX and the fenced source`
- Environment: DOM suite (linkedom) with a stubbed bridge and a stub Mermaid renderer; the selection is a stand-in that clones the nodes a browser selection would.
- Known gaps: linkedom has no selection: the stand-in clones whole nodes, so a selection that starts mid-word is not exercised. Pasting into another app is not tested. Formulas inside Mermaid labels are drawn by Mermaid's own KaTeX and are not asserted here.
- Evidence: local; cd packages/agent-app && npm run test:renderer (suite markdown-math-dom); exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

<a id="mus-spec-21-785h"></a>
#### MUS-SPEC-21-785H: Maths is on by default and can be turned off

- Precondition: Fresh settings.
- Action: Read the default, turn off "Typeset maths in replies" (Settings › Chat), show a reply with maths, then turn it back on.
- Expected result: The setting is on by default; with it off the reply shows its TeX as written and nothing is typeset; turning it back on typesets the formulas.
- Test: `packages/agent-app/tests/markdown-math-dom.tsx::maths is on by default and the Chat setting turns it off`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: The Settings row itself is not clicked in this suite.
- Evidence: local; cd packages/agent-app && npm run test:renderer (suite markdown-math-dom); exit 0; 4 passed, 0 failed, 0 skipped; commit d39a4695fc03f8469a0bfcd36098da30320c734e

### Office files for agents (#772-#775, #789)

<a id="mus-spec-21-772a"></a>
#### MUS-SPEC-21-772A: An agent makes a .docx with Muster's documents skill and sees its pages

- Precondition: Another app's home is absent (HOME is an empty folder). LibreOffice is a stand-in soffice that writes a two-page PDF. A project folder holds a picture.
- Action: In an agent-mode chat, a fake coding client follows the note: it reads the documents skill the note names, calls office_setup, copies the skill's example script into the project, runs it with the command office_setup returned, then calls office_render on report.docx.
- Expected result: The note names Muster's shipped documents skill. The server lists office_setup, office_render and office_verify, and setup reports docx. report.docx has Heading 1 paragraphs, a table, a numbered list, the title text and the image in word/media. The render answer lists a PDF and two page PNGs and carries the first two pages as images. An edit with jszip (as the skill shows) keeps word/styles.xml byte for byte. Nothing is created in another app's home.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::an agent makes a .docx with Muster's documents skill and sees its pages, with no other app installed`
- Environment: Node test runner; the real service and office domain, a fake provider and a stand-in soffice; real docx, pdf.js and canvas; no network.
- Known gaps: A real LibreOffice conversion is not run in the test (checked by hand: the example renders to one clean page).
- Evidence: UNVERIFIED

<a id="mus-spec-21-773a"></a>
#### MUS-SPEC-21-773A: An agent makes an .xlsx with live formulas and sees its pages

- Precondition: As 772A.
- Action: The same agent turn with the spreadsheets skill and its example script, writing budget.xlsx.
- Expected result: The workbook has Sales and Summary sheets. Revenue, totals and a cross-sheet reference are formulas (B2*C2, SUM(D2:D4), Sales!D5), money and percent cells keep their number formats, and the workbook is set to recalculate on open. The skill names Muster's chart writer, and the workbook has one native column chart part whose series reads Sales!$D$2:$D$4. Page images come back as in 772A. Every formula cell carries its cached value, so office_verify passes (11 formula cells, all with cached values). Changing an input and saving keeps the formulas and formats.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::an agent makes an .xlsx with live formulas using Muster's spreadsheets skill and sees its pages`
- Environment: As 772A.
- Known gaps: Saving again with exceljs drops charts; the skill adds charts after the last save. Recalculated values were checked by hand with a real LibreOffice render.
- Evidence: UNVERIFIED

<a id="mus-spec-21-773b"></a>
#### MUS-SPEC-21-773B: An agent script adds a native chart of each kind with Muster's chart writer

- Precondition: Muster's office libraries are set up as office_setup prepares them (with Muster's own packages). A project folder whose name has a space holds a PNG.
- Action: An agent script writes a workbook with exceljs (a Sales sheet with a formula column and a picture, and a "Q1 Spend" sheet), then calls `addCharts` from `muster-xlsx-charts` for nine charts: column, stacked column, bar, percent bar, line, pie, doughnut, scatter (on Q1 Spend) and stacked area.
- Expected result: Every XML part is well-formed. exceljs reopens the file with both sheets and the formula intact. There are nine xl/charts/chartN.xml parts, each with its content type. Sales has one drawing that keeps exceljs's picture and holds eight charts; Q1 Spend has a drawing of its own with the scatter chart. Drawing object ids are unique. Each chart has its kind, grouping, legend position, number format, title and axis titles as asked; `legend: false` leaves the legend out.
- Test: `packages/agent-app/tests/xlsx-charts-773.test.ts::an agent script adds a native chart of each kind to an .xlsx with Muster's chart writer, and the package stays valid`
- Environment: Node test runner; real exceljs and jszip through Muster's script runner; no network.
- Known gaps: Opening in Excel itself is not automated.
- Evidence: UNVERIFIED

<a id="mus-spec-21-773c"></a>
#### MUS-SPEC-21-773C: A chart series points at its sheet range

- Precondition: The workbook from 773B.
- Action: Read the clustered column chart, then change Sales!B6 in the sheet XML only and reopen the file.
- Expected result: The first series takes its name from Sales!$B$1 (cached "North"), its categories from Sales!$A$2:$A$13 and its values from Sales!$B$2:$B$13; the saved values equal the cells. No chart references a column it was not asked for. After the edit the range the chart reads holds the new value.
- Test: `packages/agent-app/tests/xlsx-charts-773.test.ts::a chart series points at its sheet range, so editing a cell changes the data the chart shows`
- Environment: As 773B.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-21-773d"></a>
#### MUS-SPEC-21-773D: A real LibreOffice draws every native chart kind and redraws after a cell edit

- Precondition: A real LibreOffice (MUSTER_SOFFICE_PATH, a standard install or Muster's office runtime download). One chart per sheet and the data on the last sheet.
- Action: Render the workbook; change Data!B6 from 140 to 600 in the sheet XML only and render again.
- Expected result: Each chart page has the series colours drawn (bars, slices, lines, areas, or scatter markers). Before the edit the tallest column is under twice the shortest; after it, over four times: LibreOffice drew the chart from the range, not the saved values.
- Test: `packages/agent-app/tests/xlsx-charts-773.test.ts::with LibreOffice present, a render draws every native chart kind, and an edited cell redraws the chart`
- Environment: Node test runner with a real LibreOffice; skips when none is found.
- Known gaps: Skips on machines without LibreOffice (including CI unless one is provided).
- Evidence: UNVERIFIED

<a id="mus-spec-21-773e"></a>
#### MUS-SPEC-21-773E: office_setup installs Muster's chart writer and refreshes it after an app update

- Precondition: A folder of shipped packages holding a copy of muster-xlsx-charts.
- Action: Set up the office libraries; change the shipped package (as an app update would) and set up again; run a script that imports it by name.
- Expected result: node_modules holds the shipped package after the first setup and the changed one after the second, and the script imports the new export and `addCharts`.
- Test: `packages/agent-app/tests/xlsx-charts-773.test.ts::office setup copies Muster's chart writer beside the libraries, and an app update replaces the old copy`
- Environment: Node test runner; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-21-774a"></a>
#### MUS-SPEC-21-774A: An agent makes a .pptx and sees each slide

- Precondition: As 772A.
- Action: The same agent turn with the presentations skill and its example script, writing deck.pptx.
- Expected result: The deck has five slides (title, bullets, chart, table, picture) on slide layouts, the chart is a native chart part and the picture is embedded. Page images come back as in 772A.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::an agent makes a .pptx with Muster's presentations skill and sees each slide`
- Environment: As 772A.
- Known gaps: Editing an existing deck is by XML with jszip as the skill describes; the test does not edit a deck.
- Evidence: UNVERIFIED

<a id="mus-spec-21-775a"></a>
#### MUS-SPEC-21-775A: An agent makes a PDF with a form, reads it, fills it and sees its pages

- Precondition: As 772A.
- Action: The same agent turn with the pdf skill and its example script, writing report.pdf; then fill its form with pdf-lib and read its text with pdfjs-dist as the skill shows.
- Expected result: The PDF has the approver.name and approver.approved fields; filling them reads back. The text of page one includes the title and a table cell. The render answer lists one page and names the source PDF itself: a PDF renders without LibreOffice.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::an agent makes a PDF with a form using Muster's pdf skill, reads its text, fills the form and sees its pages`
- Environment: As 772A.
- Known gaps: Scanned PDFs have no text; the skill tells the agent to read the page images instead.
- Evidence: UNVERIFIED

<a id="mus-spec-21-772q"></a>
#### MUS-SPEC-21-772Q: Each office type previews with no other app installed

- Precondition: A project folder with the four example outputs. No MUSTER_SOFFICE_PATH. First no office runtime, then Muster's office runtime with a stand-in soffice.
- Action: Read the PDF and the Word and PowerPoint files through the document preview, and the workbook through the workbook preview.
- Expected result: The PDF is read directly (not converted). The workbook shows its two sheets, its header and the formula behind a total. The .docx and .pptx are converted to a PDF by Muster's own runtime.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::each office type previews in Muster with no other app installed`
- Environment: Node test runner; no network.
- Known gaps: Without any LibreOffice the viewer falls back to macOS Quick Look, and elsewhere to a note that points to Settings › Storage.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789m"></a>
#### MUS-SPEC-21-789M: The first render downloads LibreOffice with progress on the chat's tool row

- Precondition: No LibreOffice installed. The pinned build is served by a fake download server; the fake unpacker puts a stand-in soffice in place.
- Action: An agent turn calls office_render on a .docx.
- Expected result: The service sends officeToolProgress events for that chat with "Downloading LibreOffice…" while the tool waits, then one with no message. LibreOffice lands in Muster's data folder and the render succeeds through it.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::the first render shows LibreOffice download progress on the chat's tool row`
- Environment: Node test runner; fake network and unpacker.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789n"></a>
#### MUS-SPEC-21-789N: A packaged app downloads the pinned office libraries once

- Precondition: A manifest of npm-style tarballs (one nested under another, as in the lockfile) served by a fake registry.
- Action: Ensure the libraries twice at once, run a script, ensure again; then try a tampered integrity and a non-registry URL; then remove.
- Expected result: One download serves both callers with progress from 0 to all packages. The nested layout is kept, so a dependency resolves. A second ensure fetches nothing. A tarball that fails its sha512 integrity installs nothing and leaves no staging folder; a non-registry URL is refused before any fetch. Remove frees the bytes and the status is no longer ready.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::a packaged app downloads the pinned office libraries once, checks each against its integrity and installs them atomically`
- Environment: Node test runner; system tar; fake registry.
- Known gaps: Interrupted downloads restart the package set rather than resume each tarball.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789q"></a>
#### MUS-SPEC-21-789Q: A failed library download waits for the others and reports its checksum

- Precondition: A fake registry serving the office library tarballs; docx's integrity is wrong and answers last; the other packages unpack slowly, creating folders and files as tar does.
- Action: Ensure the libraries.
- Expected result: The ensure rejects with "docx 1.0.0 did not match its checksum", only after every running unpack has finished. No node_modules is installed and no staging folder is left or recreated.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::a tarball that fails its checksum while other downloads are still running reports the checksum and leaves nothing behind`
- Environment: Node test runner; fake registry and unpack; no network.
- Known gaps: None.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789o"></a>
#### MUS-SPEC-21-789O: The office libraries are pinned from the lockfile

- Precondition: The app's package-lock.json.
- Action: Build the office library manifest the way the build does.
- Expected result: docx, exceljs, pptxgenjs, pdf-lib, jszip and pdfjs-dist are pinned to their lockfile versions, every entry is an npm registry tarball with a sha512 integrity, no @types package is included, and every runtime dependency of a pinned package is pinned too.
- Test: `packages/agent-app/tests/office-skills-772.test.ts::the build pins every office library and its dependencies from the lockfile`
- Environment: Node test runner.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-789p"></a>
#### MUS-SPEC-21-789P: A running office tool row shows the download progress

- Precondition: A running muster_office tool row in a chat.
- Action: Send progress for another chat, for this chat, then clear it; then show a finished row and a row of another server.
- Expected result: Only this chat's message shows, as a live status line, and it goes away when cleared. A finished row and another server's row show nothing.
- Test: `packages/agent-app/tests/office-tool-progress-789-dom.tsx::A running office tool row shows the first download progress and clears it when done`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: None known.
- Evidence: UNVERIFIED

### Verifying saved office files (#1228)

<a id="mus-spec-21-1228a"></a>
#### MUS-SPEC-21-1228A: An xlsx saved without cached values fails, naming C13

- Precondition: A budget workbook: C2..C12 are inputs and C13 is =SUM(C2:C12) with its cached value. A copy of it is kept as the pre-edit copy.
- Action: The workbook is saved again with C7 changed and C13's formula written without a cached value, then office_verify runs on it with the copy as before.
- Expected result: The result is an error result headed FAILED. It names Budget!C13 as a formula cell with no cached value, lists Budget!C7: 700 → 4200 among the changes, and says not to say the work is done.
- Test: `packages/agent-app/tests/office-verify-772.test.ts::an xlsx saved without cached values fails, naming C13`
- Environment: Node test runner; real exceljs; office_verify called through runOfficeTool; no network.
- Known gaps: A cached value that is present but stale (an input changed, the result did not) is not detected: that needs a calculation engine.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

<a id="mus-spec-21-1228b"></a>
#### MUS-SPEC-21-1228B: An xlsx whose formulas keep their cached values passes and lists the changed cells

- Precondition: The same budget saved twice with cached values, the second with C7 changed.
- Action: office_verify runs with absolute paths and the first file as before, then again with no before.
- Expected result: The first result passes and lists Budget!C7: 700 → 4200 and Budget!C13: =SUM(C2:C12) (7700) → =SUM(C2:C12) (11200) under 2 cells changed. The second passes and says no pre-edit copy was given.
- Test: `packages/agent-app/tests/office-verify-772.test.ts::an xlsx whose formulas keep their cached values passes and lists the changed cells`
- Environment: As 1228A.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

<a id="mus-spec-21-1228c"></a>
#### MUS-SPEC-21-1228C: A docx whose tracked changes and comments are dropped fails, naming the lost text

- Precondition: A .docx with a paragraph holding a tracked insertion ("strong") and a tracked deletion ("flat") by Ana, and one comment, kept as the pre-edit copy.
- Action: The paragraph is rewritten from its plain text ("Growth was .") and the comments part dropped, as a script that rewrites paragraph text does; office_verify runs with the copy as before.
- Expected result: The result is an error result headed FAILED. It says 2 tracked changes are gone, naming inserted "strong" (Ana) and deleted "flat" (Ana), says 1 comment is gone, and lists ¶2: "Growth was [+strong+][-flat-]." → "Growth was .".
- Test: `packages/agent-app/tests/office-verify-772.test.ts::a docx whose tracked changes and comments are dropped fails, naming the lost text`
- Environment: Node test runner; .docx parts written with jszip; no network.
- Known gaps: Tracked changes are matched by type, author and text, so a change moved to another paragraph with the same text still counts as kept.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

<a id="mus-spec-21-1228d"></a>
#### MUS-SPEC-21-1228D: A docx edited around its tracked changes passes and reports the paragraph diff

- Precondition: As 1228C.
- Action: The first paragraph is changed and a new last paragraph added, keeping the tracked paragraph and the comment; office_verify runs with the copy as before.
- Expected result: The result passes, says Tracked changes: 2 in the pre-edit copy, 2 now, and lists ¶1: "Draft" → "Final" and + ¶3: "A new closing line.".
- Test: `packages/agent-app/tests/office-verify-772.test.ts::a docx edited around its tracked changes passes and reports the paragraph diff`
- Environment: As 1228C.
- Known gaps: None known.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

<a id="mus-spec-21-1228e"></a>
#### MUS-SPEC-21-1228E: A saved file that does not open fails, and only docx and xlsx are checked

- Precondition: A valid .xlsx, a copy cut to half its bytes, and a .docx whose document.xml has an unclosed element.
- Action: office_verify runs on the cut workbook, the broken document, a missing file, a .pptx and with no path.
- Expected result: Each is an error result: the cut workbook and the missing file say the file does not open, the broken document names word/document.xml, the .pptx answer says only .docx and .xlsx are checked, and a call without a path fails.
- Test: `packages/agent-app/tests/office-verify-772.test.ts::a saved file that does not open fails, and only docx and xlsx are checked`
- Environment: As 1228A.
- Known gaps: Opening is checked by reading the zip and the XML, not by launching an office app.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

<a id="mus-spec-21-1228f"></a>
#### MUS-SPEC-21-1228F: The muster_office server offers office_verify and the skills require it before saying done

- Precondition: The shipped muster_office server source, turn note and skills.
- Action: Read the tool names, the server source, the note and the documents and spreadsheets SKILL.md files.
- Expected result: office_verify is in the tool list and the server source, the note names it, and both skills name office_verify, say to call it before you say the work is done, and say to tell the person about anything flagged.
- Test: `packages/agent-app/tests/office-verify-772.test.ts::the muster_office server offers office_verify and the note and skills require it before saying done`
- Environment: Node test runner; no network.
- Known gaps: Whether a real model follows the skill is not tested here.
- Evidence: local; cd packages/agent-app && node --max-old-space-size=1536 --experimental-transform-types --import ./tests/pin-device-platform.mjs --test --test-concurrency=1 tests/office-verify-772.test.ts; exit 0; 6 passed, 0 failed, 0 skipped; commit 9a079b1d60145580603f1d49d0844d47780f4bec

### Muster's visualize plugin (#771)

<a id="mus-spec-21-771a"></a>
#### MUS-SPEC-21-771A: An agent page opens in a sandboxed frame that follows the theme

- Precondition: Muster Agent desktop shell; an agent called render_html for a page; the app is in dark theme.
- Action: Show the page frame, load it, switch the app to light theme.
- Expected result: The frame's sandbox is exactly "allow-scripts" (never allow-same-origin), with no referrer and no permissions; its src is a `muster-report://` URL carrying the `#muster-theme=` fragment with the dark appearance and the theme variables. On load it gets one theme message; switching to light sends a light theme message and the frame src is unchanged (no reload).
- Test: `packages/agent-app/tests/html-preview-components.tsx::an agent page frame is scripts-only sandboxed and follows a light and dark theme switch without reloading`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: linkedom does not run the page, so the page applying the variables is checked by the served-document tests in html-preview.test.ts.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771b"></a>
#### MUS-SPEC-21-771B: An agent page has no network unless allowed

- Precondition: A page registered for an agent page with and without a network grant.
- Action: Build the content security policy for each case and serve the page.
- Expected result: Without a grant connect-src, script, style, image, font and media sources allow no remote origin. With a grant they add https: only; http:, file:, custom schemes, frames, workers, forms and eval stay blocked.
- Test: `packages/agent-app/tests/html-preview.test.ts::no network by default; an allowed page gets https only, never http, file:, frames, workers, forms or eval`
- Environment: Node test runner; the report origin and policy builders, no Electron.
- Known gaps: The policy is checked as served; Chromium enforcing it is not exercised here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771c"></a>
#### MUS-SPEC-21-771C: A Mermaid block in a reply renders

- Precondition: An assistant reply holds a mermaid fence.
- Action: Show the reply while the fence is open, then closed.
- Expected result: The open fence stays code; once closed it draws as a diagram block. Same assertions as MUS-SPEC-21-361A.
- Test: `packages/agent-app/tests/rich-block-components.tsx::a closed mermaid fence in a reply draws as a diagram; while streaming it stays code`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that returns an SVG.
- Known gaps: The real mermaid library is not loaded in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771d"></a>
#### MUS-SPEC-21-771D: Invalid Mermaid shows its source and the error

- Precondition: An assistant reply holds a closed mermaid fence that does not parse.
- Action: Show the reply, then click Show source.
- Expected result: The error card shows the parse error, and Show source reveals the original source. Same assertions as MUS-SPEC-21-361B.
- Test: `packages/agent-app/tests/rich-block-components.tsx::an invalid mermaid fence shows the error card with the parse error and its source`
- Environment: DOM suite (linkedom) with a stubbed bridge; the Mermaid renderer is a stub that throws the parse error.
- Known gaps: The parse error comes from the stub, not the real mermaid parser.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771e"></a>
#### MUS-SPEC-21-771E: The agent renders its page to a PNG and attaches it to the reply

- Precondition: A Workspace-mode agent chat; the bridge's capture is a stand-in that draws a real 640x400 PNG with @napi-rs/canvas.
- Action: The agent calls render_html with a title, a page and image: true; then a call with image: true where capture fails; then one on a bridge with no capture.
- Expected result: The page is stored and shown inline as before. A PNG file is saved under the chat's own images folder (not the project folder), readable as a 640x400 chat image; the answer names its path and the `![title](path)` Markdown to attach it, and that Markdown reads as a local reply image (so the reply and the turn's gallery show it). A failed capture still shows the page and says the picture could not be made; without capture the answer says pictures are not available here. The capture got the stored page with its network grant.
- Test: `packages/agent-app/tests/visualize-771.test.ts::an agent renders its page to a PNG saved with the chat and attaches it to the reply`
- Environment: Node test runner; the real bridge and page store, a stand-in capture; no Electron.
- Known gaps: Chromium drawing the page is checked by MUS-SPEC-21-771F with a fake window, and by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771f"></a>
#### MUS-SPEC-21-771F: The PNG is drawn in a hidden, sandboxed window that always closes

- Precondition: A registered agent page, once without and once with a network grant; a fake hidden window that records what it is asked to do.
- Action: Capture the page; then a window whose capture throws; then one whose load never finishes.
- Expected result: The window is created with network matching the grant, loads the page's `muster-report://` URL with the `#muster-theme=` fragment, is resized to the page's measured height (clamped to 4000 px), captures and is destroyed. A failure and a timeout reject with a plain message and still destroy the window. The served page is themed and scripts-only, with the CSP its grant allows.
- Test: `packages/agent-app/tests/visualize-771.test.ts::the page is drawn to a PNG in a hidden window sized to its content, with network only when granted, and the window always closes`
- Environment: Node test runner; the report registry and capture logic with a fake window, no Electron.
- Known gaps: A real offscreen Electron window is not started in this suite.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771g"></a>
#### MUS-SPEC-21-771G: Another app's visualize plugin is not linked in; Muster's skill is

- Precondition: A person's coding-client home with another app's visualize plugin in two marketplaces, a visualize skill, a plugin of their own and a skill of their own; Muster's home previously linked the whole plugins folder.
- Action: Prepare Muster's home twice with no choice saved; then prepare a chat's home with Visualize set to the installed plugin in one marketplace, then Off, then Muster's.
- Expected result: By default the visualize plugin folders and the visualize skill are not linked in; the person's own plugin and skill are; Muster's visualize skill is a real copy of the shipped one; the person's home is untouched. With the installed plugin chosen, only that plugin loads (the other marketplace's plugin and the visualize skill stay out, and Muster's skill is removed). With Off neither loads and the person's own skill still does. With Muster's chosen again its skill is copied back and the installed plugin stays out.
- Test: `packages/agent-app/tests/visualize-771.test.ts::Muster's home leaves out another app's visualize plugin and installs Muster's own visualize skill`
- Environment: Node test runner on temp folders.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771h"></a>
#### MUS-SPEC-21-771H: Visuals work with no other app's plugin cache

- Precondition: HOME is an empty folder (no other app's plugin cache).
- Action: Prepare Muster's home from the empty source and build the turn options of an agent chat with and without Muster's computer use.
- Expected result: Muster's home holds the visualize skill, which names render_html, its image option, mermaid and chart blocks and names no other product. The notes name render_html and its image option and never another app's visualize plugin; the render_html tool takes image.
- Test: `packages/agent-app/tests/visualize-771.test.ts::with no other app's plugin cache, an agent chat is told to visualize with Muster's own tools`
- Environment: Node test runner on temp folders; no coding client is started.
- Known gaps: A live coding client loading the skill is checked by hand.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771i"></a>
#### MUS-SPEC-21-771I: A shown page is its own row

- Precondition: A chat turn with two commands, a completed render_html that drew a page, another command and a reply, then a second turn.
- Action: Build the transcript rows, once with the saved-history grouping and once with the live chat view's projection.
- Expected result: Both give the same rows: the two commands in one tool group, the page as its own row, the last command in a new tool group, then the reply and the second turn.
- Test: `packages/agent-app/tests/visual-rows-stay-open-771.test.ts::a shown page is its own row between the tool groups before and after it`
- Environment: Node test runner on the renderer's transcript model; no window is drawn.
- Known gaps: The drawn chat (the card under its tool row) is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771j"></a>
#### MUS-SPEC-21-771J: A shown page stays visible when its turn folds

- Precondition: The same turn, finished and not the latest.
- Action: Ask which of its rows a finished, folded turn hides.
- Expected result: Both tool groups fold with the turn; the page row and the reply never fold.
- Test: `packages/agent-app/tests/visual-rows-stay-open-771.test.ts::a finished turn folds its tool activity but never the page it showed`
- Environment: Node test runner on the renderer's transcript model; no window is drawn.
- Known gaps: The drawn chat (the card under its tool row) is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-771k"></a>
#### MUS-SPEC-21-771K: A page that failed folds with its tools

- Precondition: A turn whose render_html failed between two commands.
- Action: Build the transcript rows.
- Expected result: The failed render_html stays inside the one tool group with the commands; nothing is drawn, so nothing is kept open.
- Test: `packages/agent-app/tests/visual-rows-stay-open-771.test.ts::a page that failed or is still drawing folds with its tools like any tool row`
- Environment: Node test runner on the renderer's transcript model; no window is drawn.
- Known gaps: The drawn chat (the card under its tool row) is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829a"></a>
#### MUS-SPEC-21-829A: Edit a diagram with a live preview

- Precondition: A reply in a chat holds a closed mermaid fence that draws.
- Action: Click Edit in the block header, change the source, wait, then type source that does not parse.
- Expected result: The header reads Edit, Show code, Copy source, Download, Open in tab, Full screen. Edit (pressed) shows a source box holding the fence's source beside a preview. A change is not drawn at once; about 250 ms after the last keystroke the preview shows the new drawing. Source that does not parse shows the parse error in an alert while the preview keeps the last drawing that worked.
- Test: `packages/agent-app/tests/visual-edit-829-dom.tsx::editing a diagram redraws the preview as you type and keeps the last good drawing on a parse error`
- Environment: DOM suite (linkedom) with a stubbed bridge backed by the real canvas store on an in-memory SQLite database; the Mermaid renderer is a stub that returns an SVG and throws a parse error on demand.
- Known gaps: linkedom has no layout: the side-by-side placement and the textarea's look are checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829b"></a>
#### MUS-SPEC-21-829B: Cancel discards an edit

- Precondition: A diagram is open in Edit with a changed source.
- Action: Click Cancel.
- Expected result: The editor closes, the block draws the reply's original source, the header has no Original or Edited switch and no canvas was created.
- Test: `packages/agent-app/tests/visual-edit-829-dom.tsx::cancel closes the editor, draws the original and saves nothing`
- Environment: DOM suite (linkedom) with a stubbed bridge backed by the real canvas store on an in-memory SQLite database; the Mermaid renderer is a stub.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829c"></a>
#### MUS-SPEC-21-829C: Save keeps the edit as a new version and the original stays reachable

- Precondition: A diagram in a chat is open in Edit with a changed source.
- Action: Click Save, then Original, then Edited, then mount the reply again with an empty renderer cache.
- Expected result: The canvas store has one canvas for the chat, linked to the diagram (kind diagram, key from the original source), whose version 1 is the original and version 2 the edit. The block draws the edit and shows an Original/Edited switch with Edited checked; Original draws the reply's source and Edited draws the edit again. Mounted again with nothing cached, the block reads the link from the store and draws the edit.
- Test: `packages/agent-app/tests/visual-edit-829-dom.tsx::saving keeps the edit as version 2 of a linked canvas, the original stays one click away, and a reload draws the edit`
- Environment: DOM suite (linkedom) with a stubbed bridge backed by the real canvas store on an in-memory SQLite database; the Mermaid renderer is a stub.
- Known gaps: The restart is a fresh mount over the same store, not a relaunch of the app; MUS-SPEC-21-829F checks the store across a real service restart.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829d"></a>
#### MUS-SPEC-21-829D: Charts and HTML reports edit the same way

- Precondition: A reply holds a closed chart fence and a closed html-report fence.
- Action: Edit the chart: change a value, then break the JSON; Save. Edit the report: change its heading; Save.
- Expected result: The chart's editor holds its JSON; a valid change redraws the chart after the debounce; broken JSON shows the parse error while the last chart stays drawn and is not disposed. Save stores a code canvas (json) linked as a chart. The report's editor holds its HTML; after the debounce the sandboxed frame is registered again with the changed HTML, scripts on and the report's own key; Save stores an html canvas linked as a report and the block shows the edit.
- Test: `packages/agent-app/tests/visual-edit-829-dom.tsx::charts and html reports edit with a live preview and save as linked canvases`
- Environment: DOM suite (linkedom) with a stubbed bridge backed by the real canvas store on an in-memory SQLite database; the chart renderer is a stub that writes an SVG.
- Known gaps: Vega itself is not run; a spec that parses as JSON but fails in Vega shows the renderer's error, which is checked by hand.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829e"></a>
#### MUS-SPEC-21-829E: A page the agent showed edits the same way

- Precondition: A chat holds a render_html card whose stored page has loaded.
- Action: Click Edit, change the HTML, Save.
- Expected result: The editor holds the stored page's HTML. Save stores an html canvas linked as a page with the render id as its key, version 1 the stored page and version 2 the edit. The card's frame is then registered from the edited HTML with scripts and the theme on, never same-origin.
- Test: `packages/agent-app/tests/visual-edit-829-dom.tsx::a render_html page edits with a live preview and the card shows the saved edit in its sandbox`
- Environment: DOM suite (linkedom) with a stubbed bridge (htmlRenders.open and reports.open) backed by the real canvas store on an in-memory SQLite database.
- Known gaps: An edited page is served like a report, without the network the person may have allowed for the original page.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829f"></a>
#### MUS-SPEC-21-829F: A visual edit is a Canvas linked to its chat

- Precondition: A chat exists; one database was made by an older Muster without the visual link column.
- Action: Create a canvas with a visual link and the original, update it with the edit, try a duplicate and an unbound one, restart the service, and open the older database.
- Expected result: The canvas lists for its chat with the visual link; version 1 holds the original with its note and version 2 the edit. A second canvas for the same chat and visual, a link with no chat and a malformed key are refused. After a restart the link and both versions are still there. The older database opens, gains the column, keeps its canvas and accepts a linked one.
- Test: `packages/agent-app/tests/visual-edit-829.test.ts::a saved visual edit is a canvas linked to its chat and visual, and it survives a restart`
- Environment: Node test runner with the real agent service and a fixture provider; SQLite on disk in a temporary folder.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829g"></a>
#### MUS-SPEC-21-829G: The agent sees the edited source on its next turn

- Precondition: Two chats; the first has a diagram with a saved edit and a chart canvas that was linked but never edited.
- Action: Send a message in each chat.
- Expected result: The first chat's prompt holds a visual-edits context block naming the diagram, its canvas id and version, with the edited source in a mermaid fence, and not the unedited chart. The second chat's prompt has no visual-edits block.
- Test: `packages/agent-app/tests/visual-edit-829.test.ts::the next turn carries the edited source of a visual, and only in its own chat`
- Environment: Node test runner with the real agent service and a recording fixture provider.
- Known gaps: Whether a model then uses the edit is not tested; the block is resent only when the edit changes, per the context ledger.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829h"></a>
#### MUS-SPEC-21-829H: The agent updates a page in place

- Precondition: Two agent chats; the first holds a page the agent showed with render_html.
- Action: Call render_html in the first chat with `replaces` set to the page's reference; save a user edit on the canvas; call render_html again with `replaces` set to the newer page's reference.
- Expected result: The first update is stored as a new page and answers with an update reference (`muster-html-update:<original id>`), not a new page reference, so the transcript helpers find no new card for it and name the original page as the one updated. A canvas linked to the chat as `page:<original id>` holds version 1, the original page (author agent), and version 2, the new page (author agent, its note naming the new page, its title the new title). The user's edit is version 3, and the second update, made through the newer page's reference, is version 4 of the same canvas. Each change emits a canvas event.
- Test: `packages/agent-app/tests/visual-update-829.test.ts::the agent updates a page in place: one canvas holds every version, the user's edits included`
- Environment: Node test runner: the real browser bridge and page store in a temporary folder, wired to the real agent service (SQLite on disk) the way main wires them.
- Known gaps: The model choosing to pass `replaces` is not tested; the tool description and skill tell it to (MUS-SPEC-21-829L).
- Evidence: UNVERIFIED

<a id="mus-spec-21-829i"></a>
#### MUS-SPEC-21-829I: Updating a page from another chat, or one that does not exist, is refused

- Precondition: Two agent chats; the second holds a page the agent showed.
- Action: Call render_html in the first chat with `replaces` set to the second chat's page, to a well-formed reference that was never stored, and to text that is not a reference.
- Expected result: Each call is a tool error: another chat's page says it was shown in another chat and only this chat's pages can be updated; an unknown page says there is no such page and to call render_html without `replaces`; a malformed reference says what a reference looks like. No page is stored and no canvas is created or changed in either chat.
- Test: `packages/agent-app/tests/visual-update-829.test.ts::updating a page from another chat, or one that does not exist, is refused`
- Environment: Node test runner: the real browser bridge and page store wired to the real agent service.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829j"></a>
#### MUS-SPEC-21-829J: An update reads as a compact row and the page is not drawn twice

- Precondition: A turn with a render_html page, a command, and a later render_html call that updated the page.
- Action: Present and group the rows the way the transcript does, while the update is running and after it completed.
- Expected result: The running update reads "Updating <title>"; the completed one reads "Updated <title>" and has no page id, so the tool card draws no page. The original page is still its own visual row; the update row groups with the command beside it as ordinary tool activity, in both the transcript grouping and the live chat projection.
- Test: `packages/agent-app/tests/visual-update-829.test.ts::an update reads as a compact Updated row and the page is not drawn twice`
- Environment: Node test runner over the pure presentation and grouping modules the transcript uses.
- Known gaps: The rendered row is not mounted here; ToolCard draws a page only when the presentation carries an id, which this checks.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829k"></a>
#### MUS-SPEC-21-829K: The page card keeps earlier versions behind a switch

- Precondition: A chat holds a page card whose canvas has three versions: the original page, a user edit and an agent update that names its stored page.
- Action: Mount the card, step back twice, step forward, then add a fourth version from the agent while the card shows version 1.
- Expected result: The header shows a Version control reading "v3 of 3" and the newest version is drawn from the agent's stored page (its title in the header). Previous shows "v2 of 3", the user's edit registered from its text in the themed, scripts-only sandbox; again shows "v1 of 3", the original stored page, with Previous disabled. When the agent adds a version the card reads "v4 of 4" and draws the new page.
- Test: `packages/agent-app/tests/visual-update-829-dom.tsx::the page card keeps earlier versions behind a v2-of-3 switch and follows the agent's update`
- Environment: DOM suite (linkedom) with a stubbed bridge (htmlRenders.open, reports.open and canvas events) backed by the real canvas store on an in-memory SQLite database.
- Known gaps: linkedom has no layout: how the switch sits in the header in light and dark is checked in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829l"></a>
#### MUS-SPEC-21-829L: Agents are told, and the next turn carries only the user's edits

- Precondition: An agent chat whose page the agent updated with `replaces`.
- Action: Read the render_html tool description and the visualize skill; send a turn; save a user edit; send another turn.
- Expected result: The tool description and the skill each mention `replaces` with the page's reference. The first turn has no visual-edits block: the agent wrote the newest version itself. After the user's edit the next turn carries a visual-edits block with the user's source.
- Test: `packages/agent-app/tests/visual-update-829.test.ts::agents are told about replaces, and the next turn carries only the user's edits`
- Environment: Node test runner with the real agent service, a recording fixture provider and the bundled skill file.
- Known gaps: Whether a model follows the description is not tested.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829m"></a>
#### MUS-SPEC-21-829M: A watched office file refreshes once, one refresh at a time

- Precondition: A .docx in a folder with two previews watching it; the folder watch is a fake that reports file names on demand; the debounce is 40 ms in the test (1 s in the app).
- Action: Rewrite the file and report it three times in quick succession plus a change to its `~$` lock file; rewrite it with the same bytes; rewrite it twice while a refresh is still running; delete it and write it back; remove both previews; add a preview with a `since` older than the file.
- Expected result: One folder watch is opened for the two previews. The burst gives exactly one refresh naming both previews, and none before the debounce after the last report; the lock file and the same-bytes rewrite give none. A change during a running refresh gives exactly one more, after it, and never two at once. A missing file gives none; writing it back gives one. Removing the first preview keeps the watch; removing the last closes it and later reports do nothing. A preview whose file changed after its `since` refreshes at once. A third file beyond the cap is refused.
- Test: `packages/agent-app/tests/office-live-829.test.ts::a file change settles into one refresh, one at a time, and an unchanged file never refreshes`
- Environment: Node test runner; real files in a temporary folder; the folder watch is injected.
- Known gaps: Real fs.watch event shapes of Word, Excel, Numbers and PowerPoint saves (temp file then rename) are checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829n"></a>
#### MUS-SPEC-21-829N: An office_render preview re-renders with the installed LibreOffice

- Precondition: The office domain with a fake soffice executable as the installed LibreOffice, a network fake that records any download, injected conversion and rasterizer, a fake folder watch and a 30 ms debounce; a chat with a folder holding report.docx.
- Action: Watch the office_render result of report.docx, change the file, read the pages; make the rasterizer fail and change it again; unwatch, change it, watch again with an older `since`; watch the file viewer preview of it and change it; watch from a domain with no LibreOffice and change the file.
- Expected result: Each change gives a rendering then an updated event with a higher version, and office.live.pages returns the new page images (as many as the row showed). A failed render gives a failed event with the error while the pages stay the last good ones. Watching again after an unseen change re-renders at once. The file viewer preview gets an updated event with no render. With no LibreOffice the refresh fails with a message naming LibreOffice and nothing is downloaded. An unknown chat, a path outside the folder and an unsupported type are refused. Unwatching closes the folder watch; disposing the domain removes the refreshed pages.
- Test: `packages/agent-app/tests/office-live-829.test.ts::an office_render preview re-renders a changed file with the installed LibreOffice and keeps the last pages when a render fails`
- Environment: Node test runner with the real office domain and SQLite in memory; real files in a temporary folder; no LibreOffice runs.
- Known gaps: LibreOffice itself is not run; a real conversion of a changed file is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829o"></a>
#### MUS-SPEC-21-829O: An office_render row redraws its pages while it is on screen

- Precondition: A completed muster_office office_render tool row with two page images, a stubbed bridge and a controllable IntersectionObserver.
- Action: Mount the row on screen; send a rendering then an updated event; send a failed event; move the row off screen and back; unmount it.
- Expected result: On screen the row asks office.live.watch for its file with its chat, path and page count. A rendering event says Updating; an updated event loads the new pages through office.live.pages, shows them in place of the old ones and says Updated just now. A failed event keeps those pages and shows the error. Off screen it calls office.live.unwatch and watches again when it comes back; unmounting unwatches. Events for another preview change nothing.
- Test: `packages/agent-app/tests/office-live-829-dom.tsx::an office_render row redraws its pages when the file changes, only while it is on screen`
- Environment: DOM suite (linkedom) with a stubbed bridge and a fake IntersectionObserver.
- Known gaps: linkedom has no layout: the look of the status line is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-829p"></a>
#### MUS-SPEC-21-829P: The file viewer's office preview redraws in place

- Precondition: The file viewer's reader showing an .xlsx (the workbook preview) with a stubbed bridge.
- Action: Send an updated event for the file; make the next read fail and send another; unmount the viewer.
- Expected result: Mounted, it watches the file as a file preview. The update re-reads the workbook without clearing it (no loading state) and shows the new cell with Updated just now. A failed re-read keeps the last workbook on screen and shows the error. Unmounting unwatches.
- Test: `packages/agent-app/tests/office-live-829-dom.tsx::the file viewer's office preview redraws in place when the file changes and keeps the last preview on a failure`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: The PDF reader (Word, PowerPoint and PDF files) uses pdf.js, which linkedom cannot run; it re-reads on the same path and is checked by hand in the app.
- Evidence: UNVERIFIED

### MCP Apps (#844)

An MCP tool can declare an interactive UI (the MCP Apps extension, spec version 2026-01-26): a `ui://` resource of type `text/html;profile=mcp-app`. Muster reads it from the same server, draws it under the tool row in the sandboxed frame used for agent pages, and talks to it over the postMessage JSON-RPC bridge the spec defines. The app can call tools on its own server only, under the chat's access level and approvals.

<a id="mus-spec-21-844a"></a>
#### MUS-SPEC-21-844A: A tool that declares a UI resource shows its app as its own row

- Precondition: A chat in Workspace access; an MCP server added in Settings (a fake stdio server) whose `show_board` tool declares `_meta.ui.resourceUri` `ui://board/app.html` (a `text/html;profile=mcp-app` resource) and whose `plain` tool declares none.
- Action: The agent's run reports a completed `mcpToolCall` of `show_board`, then one of `plain`, on that server; open the app of the `show_board` row.
- Expected result: The run finishes without waiting for the server. The `show_board` row is marked with its `ui://` resource and is a visual row of its own (not folded with the tools around it); the `plain` row is not marked. Opening the app reads the resource from the same server and returns its HTML, the tool's arguments and its result.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::a tool that declares a ui:// resource gets its app row, read from its own server`
- Environment: Node test runner with the real agent service, a fixture provider that reports the tool rows and a fake MCP server spawned as a child process.
- Known gaps: The resource comes from Muster's own connection to the server (the agent's route is not asked); a server Muster does not know (not added or detected in Settings) shows no app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844b"></a>
#### MUS-SPEC-21-844B: The app gets the tool input and result over the bridge

- Precondition: An MCP app bridge for a finished tool call with arguments and a result.
- Action: The app sends `ui/initialize`, then a message before `ui/notifications/initialized`, then `ui/notifications/initialized`, then `ping` and an unknown method.
- Expected result: `ui/initialize` answers with protocol version 2026-01-26, Muster as host, the host capabilities (open links, server tools) and the host context (theme, inline display mode). Nothing else is sent before `initialized`; then `ui/notifications/tool-input` with the arguments and `ui/notifications/tool-result` with the result, in that order. `ping` answers `{}` and an unknown method gets a JSON-RPC error.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::the bridge answers ui/initialize, then sends the tool input and result only after the app says it is initialized`
- Environment: Node test runner with the bridge alone (no frame).
- Known gaps: Partial tool input (`tool-input-partial`) is not sent: the app is shown only after the call finished.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844c"></a>
#### MUS-SPEC-21-844C: The app calls a read-only tool on its own server

- Precondition: The chat and server of MUS-SPEC-21-844A; the server's `count` tool has `readOnlyHint` and its `secret_admin` tool is visible to the model only (`_meta.ui.visibility: ["model"]`).
- Action: From the app row, call `count` with arguments; call it again naming another server; call `secret_admin`; call a tool the server does not have.
- Expected result: `count` runs on the app's own server with the arguments and its result comes back, with no approval card. Naming another server changes nothing: the call still goes to the app's own server. `secret_admin` and the unknown tool are refused and never reach the server.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::the app calls a read-only tool on its own server through the host, never another server's or an app-hidden tool`
- Environment: Node test runner with the real agent service and the fake MCP server, which records every call it gets.
- Known gaps: The app's calls go to Muster's own connection to the server, not the agent's: a stdio server's in-memory state is not shared with the agent's process.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844d"></a>
#### MUS-SPEC-21-844D: A read-only chat refuses the app's mutating tool call

- Precondition: The app row of MUS-SPEC-21-844A in a chat set to Read only; the server's `move_card` tool has no `readOnlyHint`.
- Action: From the app, call `move_card`.
- Expected result: The call is refused with a message naming read-only access, no approval card is posted and the server never gets the call. A read-only tool still runs.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::a read-only chat refuses the app's mutating tool call and the server never runs it`
- Environment: Node test runner with the real agent service and the fake MCP server.
- Known gaps: None known.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844e"></a>
#### MUS-SPEC-21-844E: The app's mutating tool call goes through the approval card

- Precondition: The app row of MUS-SPEC-21-844A in a Workspace chat.
- Action: From the app, call `move_card`; approve the card. Call it again and decline. Switch the chat to Full access and call it again.
- Expected result: Each Workspace call posts an MCP approval card naming the server, the tool and the arguments; approving runs the tool on the server and returns its result, declining refuses it and the server never gets that call. In Full access it runs with no card.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::the app's mutating tool call waits on the same approval card, and full access runs it without one`
- Environment: Node test runner with the real agent service and the fake MCP server.
- Known gaps: Project tool rules (allow, ask, deny) are applied through the same resolver as the agent's own calls; this case does not set any.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844f"></a>
#### MUS-SPEC-21-844F: Links open only on a click; messages only fill the composer

- Precondition: An MCP app bridge whose host records links and composer text.
- Action: The app sends `ui/open-link` without a recent click, with a click, and with a `javascript:` URL; then `ui/message` with a text block.
- Expected result: Without a click the link is refused and nothing opens. With a click an https link opens in the in-app browser. A non-http(s) URL is refused. `ui/message` puts its text in the composer and is never sent.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::ui/open-link opens the in-app browser only after a click, and ui/message fills the composer without sending`
- Environment: Node test runner with the bridge alone; the click is the frame's user-activation flag.
- Known gaps: Whether a real frame reports user activation for a click is checked in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844g"></a>
#### MUS-SPEC-21-844G: An app has no network until the person allows it

- Precondition: The app row of MUS-SPEC-21-844A; the resource declares the https domain `api.example.com` in `connectDomains`, and the https domain `cdn.example.com` and a plain-http domain in `resourceDomains`.
- Action: Open the app; serve it; allow network for it; open and serve it again.
- Expected result: First the app says it asked for network and is not allowed, and its served page allows no network at all (`connect-src 'none'`, no remote scripts or images). After Allow for this page it is allowed, and the served page may connect only to `api.example.com` over https and load only from `cdn.example.com` over https: never the plain-http domain, any other https host, frames, workers or forms. A resource that declares no domains cannot be given network.
- Test: `packages/agent-app/tests/mcp-apps-844.test.ts::an app has no network until the person allows it, and then only its declared https domains`
- Environment: Node test runner with the real agent service, the fake MCP server and the report origin's CSP.
- Known gaps: The CSP is checked as served; a real blocked request is checked in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844h"></a>
#### MUS-SPEC-21-844H: An app that cannot load falls back to the tool's text result

- Precondition: A finished MCP tool row marked with an app and the text result `Board has 3 cards`; opening the app fails (the server is gone or the resource is not an MCP app).
- Action: Show the row.
- Expected result: The row shows the tool's text result in place of the app, with no frame and no endless loading state. In the runtime, a resource that is not `text/html;profile=mcp-app`, a non-`ui://` URI or a server that is gone makes opening fail with a message.
- Test: `packages/agent-app/tests/mcp-apps-844-dom.tsx::an MCP app that cannot load shows the tool's text result instead`
- Environment: DOM suite (linkedom) with a stubbed bridge; the runtime refusals are checked in the Node test of MUS-SPEC-21-844A.
- Known gaps: linkedom has no layout: the look of the fallback is checked in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-844i"></a>
#### MUS-SPEC-21-844I: The app row draws in the scripts-only sandbox and talks over the bridge

- Precondition: A finished MCP tool row marked with an app, a stubbed bridge that opens it, and a fake frame window.
- Action: Show the row; the frame posts `ui/initialize`, then `initialized`, then `tools/call`; a message from another window posts `tools/call` too.
- Expected result: The app is drawn under the tool row in a frame sandboxed to scripts only (no same-origin), served from its own `muster-report://` origin, with no referrer and no permissions. The frame gets the initialize answer, then the tool input and result; its `tools/call` reaches the host as `mcp.apps.callTool` for this chat and row, and the answer goes back to the frame. The other window's message is ignored. A resource that asked for network shows Allow for this page.
- Test: `packages/agent-app/tests/mcp-apps-844-dom.tsx::an MCP app row draws in the scripts-only sandbox and answers the app over the bridge`
- Environment: DOM suite (linkedom) with a stubbed bridge and a fake frame window.
- Known gaps: linkedom has no layout and runs no frame: a real MCP Apps server is checked by hand in the app.
- Evidence: UNVERIFIED

<a id="mus-spec-21-930a"></a>
#### MUS-SPEC-21-930A: Wide diagrams stay readable in a split chat

- Precondition: A desktop reply in a split chat, with a wide chat alongside for comparison.
- Action: Read a wide flowchart, fit it to the chat and restore its original size.
- Expected result: The original drawing scrolls inside the card. Fit shows every node. Restoring size leaves source and expansion available.
- Test: `packages/agent-app/tests/reading.browser.tsx::Wide diagrams stay readable in a split chat`
- Environment: Headless Chrome in both themes.
- Known gaps: Synthetic events, no live provider.
- Evidence: UNVERIFIED

<a id="mus-spec-21-946b"></a>
#### MUS-SPEC-21-946B: Branching workflows fit the reading column

- Precondition: A reply with a five-node order workflow and a decision.
- Action: Read the drawing at 660px and expand it.
- Expected result: All five nodes fit without horizontal scrolling. Text remains at least 12px high, the decision is visually distinct, and the full-screen drawing remains available.
- Test: `packages/agent-app/tests/reading.browser.tsx::the complete order workflow fits inline with readable labels`
- Environment: Chrome with the actual diagram renderer.
- Known gaps: Arbitrarily wide graphs still need the overview or scrolling.
- Evidence: UNVERIFIED

<a id="mus-spec-21-947a"></a>
#### MUS-SPEC-21-947A: Short workflows read directly in a reply

- Precondition: A simple workflow and a decision with a return path.
- Action: Narrow the conversation, inspect the steps and branch labels, then show code and expand.
- Expected result: All steps have legible labels and colored icons. The workflow has no card border or horizontal clipping. Both outcomes and the return path remain present. The original source and full diagram are reachable.
- Test: `packages/agent-app/tests/reading.browser.tsx::a short workflow reflows in a split without losing a step or its original`
- Environment: Chromium, real diagram engine and both themes.
- Known gaps: Complex or styled graphs retain their authored diagram.
- Evidence: UNVERIFIED

<a id="mus-spec-21-956a"></a>
#### MUS-SPEC-21-956A: Inline comparisons are part of the reply

- Precondition: A single-series comparison of A, B, C and a zero row.
- Action: Read the values at 600 and 320 pixels, switch to the table and back, and open full screen.
- Expected result: No enclosing card, axes or persistent toolbar. Values are printed next to horizontal bars. Widths are proportional at both sizes, zero stays zero, the table agrees, and full screen is available.
- Test: `packages/agent-app/tests/reading.browser.tsx::bar values read directly in the reply and keep exact proportions after resizing`
- Environment: Real Chrome in both themes.
- Known gaps: Complex charts keep their authored encodings.
- Evidence: UNVERIFIED

<a id="mus-spec-21-964a"></a>
#### MUS-SPEC-21-964A: Charts and tables share the reading column

- Precondition: A reply contains a Markdown table and a line chart with integer trials.
- Action: Focus the copy button, inspect the axis and switch from the plot to the data at narrow width.
- Expected result: No fractional trial labels, covered header or data card. Numeric values align to the right. Chart mode remains available.
- Test: `packages/agent-app/tests/reading.browser.tsx::chart data stays inline and table controls clear the headings`
- Environment: Chrome in light and dark themes.
- Known gaps: User-defined scales stay under the author's control.
- Evidence: UNVERIFIED

### Inline pages match the reference (#1249)

<a id="mus-spec-21-1249a"></a>
#### MUS-SPEC-21-1249A: preview_html shows the agent its page before the reader does

- Precondition: A chat whose agent has the muster_browser tools; a fake off-screen window that lays a page out 5321 px tall and logs 23 long console errors.
- Action: The agent calls preview_html with a page, then with widths 100, 390 and 9000, with `appearance: "light"` and `network: true` in a Workspace chat and in a Full access chat, and on a window without previews.
- Expected result: The answer holds JSON with width 728, contentHeight 5322 and capturedHeight 4000, a PNG image part, 20 console messages of at most 500 characters and a line "3 more console messages were omitted."; widths become 240, 390 and 1600; network is used only in the Full access chat; without previews the tool says it is unavailable. The tool row reads "Checked page at 390px (dark)" and opens nothing in the browser.
- Test: `packages/agent-app/tests/inline-pages-1249.test.ts::preview_html draws the page off-screen at a width and theme and answers with a PNG, its content height and console output`
- Environment: Node with fake Electron windows; no network.
- Known gaps: The real off-screen Electron window (fonts, console events) is exercised only in the desktop app and the screenshots in the PR.
- Evidence: UNVERIFIED

<a id="mus-spec-21-1249b"></a>
#### MUS-SPEC-21-1249B: A shown page is measured at every width and opens at the right height

- Precondition: A page whose height depends on its width (1000 px at 320, 400 px at 1144), fake off-screen windows and a render_html bridge.
- Action: Measure the page; measure it again with windows too slow for the budget; ask the frame for its height at 728, 390, 600 and 1400 px and after the page reports; call render_html with and without a height and with measuring that fails.
- Expected result: Nine heights, one per reference width, are stored with the page and its agent height; at most three windows are open and none is left; the slow run gives up. The frame height is the 728 measurement at 728 px, the 375 measurement at 390 px, the 640 measurement at 600 px, the widest at 1400 px, and the page's own height (capped at 20000) once it reports. A failed measurement still shows the page; with no agent height the 728 measurement is used.
- Test: `packages/agent-app/tests/inline-pages-1249.test.ts::a shown page is measured at every reference width and the frame opens at the height for its own width`
- Environment: Node with fake Electron windows.
- Known gaps: Fonts in the real app can wrap differently from the measuring window; the live frame then follows the page.
- Evidence: UNVERIFIED

<a id="mus-spec-21-1249c"></a>
#### MUS-SPEC-21-1249C: A page that chases its own height is held

- Precondition: The height follower with a fake clock.
- Action: Report ordinary growth, then flips between 380 and 440 px, then a shrink, then a new width; separately, eight growing reports in 160 ms.
- Expected result: Ordinary growth is followed; after the flips the frame stays at 440 px at that width and follows again at a new width; the steady growth is paused below its last report.
- Test: `packages/agent-app/tests/inline-pages-1249.test.ts::a page that chases its own height is held instead of growing without end`
- Environment: Node.
- Known gaps: Timing of real pages in a browser is not simulated.
- Evidence: UNVERIFIED

<a id="mus-spec-21-1249d"></a>
#### MUS-SPEC-21-1249D: Pages whose height follows the frame are refused

- Precondition: A render_html bridge with a page store and a fake preview.
- Action: Check pages that use 100vh, 50dvh, 1vmax, 20svb, an encoded 100vh, a script-written 80lvh and html/body height:100%, and pages that only mention them; call render_html and preview_html with such pages and with a page over 512 KB; call render_html with a good page.
- Expected result: Every viewport-height length is found and the harmless mentions are not; render_html answers an error naming 100vh and stores nothing; preview_html refuses height:100% and draws nothing; the large page is refused. The good page's answer starts "Shown to the reader above your reply. Don't mention or describe the page; reply with only what it doesn't already say." and names its muster-html reference.
- Test: `packages/agent-app/tests/inline-pages-1249.test.ts::render_html and preview_html refuse a page whose height follows the frame, and store nothing`
- Environment: Node.
- Known gaps: CSS written at run time by a script in ways other than a style block or attribute is not seen.
- Evidence: UNVERIFIED

<a id="mus-spec-21-1249e"></a>
#### MUS-SPEC-21-1249E: Pages get the full theme on the thread background, and agents get the guidance

- Precondition: The shared theme module, the served page, the tool list and the bundled visualize skill.
- Action: Read the stock variables, the stylesheet's stock tokens, a themed served page, the render_html and preview_html descriptions and schema, and the skill.
- Expected result: Both appearances have exactly the reference token names, --background equals the stylesheet's --bg, --chart-1 is the accent, --radius is 10px, and the stock colours match styles.css. The served page has the 8px gutter, no scrollbar and the new tokens, and reports its width. The descriptions hold the reference layout and theme sentences and "Use the contentHeight from preview_html"; height is required. The skill names preview_html and the six chart rules.
- Test: `packages/agent-app/tests/inline-pages-1249.test.ts::pages get the reference token set in Muster colours on the thread background, and agents get the reference guidance`
- Environment: Node.
- Known gaps: Imported themes are read live in the renderer and are not listed here.
- Evidence: UNVERIFIED

<a id="mus-spec-21-1249f"></a>
#### MUS-SPEC-21-1249F: The inline frame uses the height for its width and remembers it

- Precondition: A stored page with an agent height of 600 px and nine measured heights; a fake ResizeObserver and localStorage.
- Action: Show the card, bring it near the viewport, narrow its frame to 390 px, then let the page report 1012.4 px at 390 px.
- Expected result: The frame height is 600 px, then 980 px, then 1013 px; localStorage holds the height 1013 for this page at 390 px; the Full screen action is present.
- Test: `packages/agent-app/tests/html-preview-components.tsx::an agent page opens at the height measured for its frame width, then follows the page and remembers it`
- Environment: DOM suite (linkedom) with a stubbed bridge.
- Known gaps: linkedom has no layout or CSS: the floating glass Full screen button is checked in the screenshots.
- Evidence: UNVERIFIED
