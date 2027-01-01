---
name: visualize
description: Show charts, diagrams, dashboards, mockups and interactive explainers in the Muster chat. Use whenever a picture beats prose: a flow or architecture diagram, a chart of some numbers, a table-heavy report, a UI mockup or a small interactive explainer. Draws Mermaid and chart blocks inline, shows a whole HTML page with render_html, and can save a PNG of that page to attach to the reply.
metadata:
  short-description: Diagrams, charts and HTML pages drawn in the chat
---

# Visualize

Muster draws visuals in the chat itself. Nothing needs installing, and nothing leaves the person's machine: pages run in
a sandbox with no access to Muster, the person's files or (unless they allow it) the network.

Pick the lightest form that does the job:

| Need | Use |
|---|---|
| A flow, sequence, state, class, ER, gantt, mind map or timeline diagram | a ```mermaid block in the reply |
| A bar, line, area, scatter, pie or donut chart of a few series | a ```chart block in the reply |
| A dashboard, report, mockup or interactive explainer | `preview_html`, then `render_html` (the `muster_browser` tools) |
| A picture of that page to keep with the reply | `render_html` with `image: true` |
| A running app or dev server | `preview_open` with its URL |

## Mermaid

Put only Mermaid source inside the fence and close it. Quote labels that contain punctuation (`A["Sign in (SSO)"]`).
No `%%{init}%%` blocks, no links, no HTML in labels: the app themes the diagram. If the diagram does not parse, the
person sees your source and the parse error, so fix the source and send it again.

```mermaid
flowchart LR
  A[Request] --> B{Cached?}
  B -- yes --> C[Serve]
  B -- no --> D[Fetch] --> C
```

## Charts

One JSON object: the short form below, or a Vega-Lite spec. Inline data only, no URLs and no colours.

```chart
{"type":"bar","title":"Sales by month","data":[{"month":"Jan","sales":12},{"month":"Feb","sales":18}],"x":"month","y":"sales"}
```

## Pages with render_html

Check the page first: call `preview_html` with the `html`. It draws the page off-screen and answers with a PNG, its
`contentHeight` and the console output. Look at the PNG, fix overlaps, overflow and console errors, and check it again at a
phone width (`width: 390`) and in the other appearance (`appearance: "light"` or `"dark"`).

Then call `render_html` with `title`, `html` (one self-contained document, at most 512 KB, inline `<style>` and
`<script>`) and `height` (the `contentHeight` from `preview_html`), before writing the reply; the page appears above it.
Do not mention or describe the page again in prose.

- Colours come from the person's theme as CSS variables on `:root`: `--background`, `--foreground`, `--muted`,
  `--muted-foreground`, `--card`, `--popover`, `--secondary`, `--border`, `--ring`, `--primary`, `--accent`,
  `--destructive`, `--warning`, `--success`, `--info`, `--code-background` (most have a `-foreground`; accent,
  destructive and warning also have `-surface`), and `--chart-1` to `--chart-6` for series, plus `--radius`,
  `--font-sans` and `--font-mono`. Use them so the page reads in light and dark; never hard-code a white page.
- The frame is the reply's width (728 px on a desktop, about 360 px on a phone) on the thread background. Leave `html`,
  `body` and the outer element without a background, outer card, border, banner title or side padding; Muster adds an
  8 px gutter. Use fluid widths and wrap wide tables in an `overflow-x: auto` div. A box that needs its own background
  gets 16 px padding and `var(--radius)` corners.
- Let content set the height. `vh`, `vb`, `vmax` (and their `s`/`d`/`l` forms) and `height: 100%` on `html` or `body` are
  refused. Give charts fixed pixel heights.
- No network by default: inline everything. Pass `network: true` only for a CDN library or remote images you truly
  need; the person is asked once on the card.
- Draw charts with inline SVG or a small inline script. Keep scripts to the page itself.
- To change a page you already showed, call `render_html` again with `replaces` set to its reference (`muster-html:<id>`):
  its card shows the new version in place, and the earlier ones stay behind its version switch.

## Charts in a page

- **Form first.** Decide what the reader must see before you style anything: change over time is a line, a comparison
  between things is a bar, parts of a whole is a stacked bar, one number is a big number with a short label, not a chart.
- **Colour by the job it does.** The series the reply is about gets `--chart-1`; context and baselines get
  `--muted-foreground`; other series take `--chart-2` onwards in order. `--success`, `--warning` and `--destructive` mean
  status only, never a plain series.
- **One axis.** Never put two value axes on one chart; draw two charts that share the x axis instead. Start bars at zero.
- **A legend for two or more series**, or label each line where it ends. A single series needs no legend.
- **Hover tooltips** on every mark with its exact value and label, also on keyboard focus (`tabindex="0"`).
- **Status colours always come with an icon or a word** (✓, !, ✕, "Late"), never colour alone.

## A PNG to attach

Pass `image: true` to `render_html`. The page still shows inline, and Muster also saves a PNG of it with the chat and
answers with its path and the Markdown to attach it, for example `![Sales by month](/path/to/page.png)`. Put that
Markdown in the reply where the picture belongs. The picture uses the person's theme and is 728 px wide.

## Check your work

Read what each tool answers. If a page or picture could not be made, the answer says why: fix the page and call it
again rather than describing what it would have shown.
