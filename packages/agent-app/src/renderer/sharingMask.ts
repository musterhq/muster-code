// Adapted from apps/web/src/hooks/useBroadcastMode.ts at 7d83e0ca.
// Copyright (c) 2026 T3 Tools Inc. MIT — see licenses/t3code-MIT.txt.

// Window only: no recording of matched values, no changes to syntax spans, clipboard or Find.
const blocks = 'p,.line,[data-line],.inline-diff-row,.xterm-rows>div,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre,[contenteditable=true]';
const sensitive = new RegExp([
  /[\w.+%-]{1,64}@[\w.-]+\.[a-z]{2,}/,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  /(?:[\da-f]{0,4}:){3,7}[\da-f]{0,4}|[\da-f]{0,4}::[\da-f]{1,4}\b/,
  /\b(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza|AKIA|npm_|hf_)[\w-]{8,}/,
  /\b(?:bearer\s+|[\w-]{0,64}(?:api[_-]?key|token|passw(?:or)?d|secret)\b["']?\s*[:=]\s*["']?)[^\s"',;]+/,
  /(?:US\$|[$€£])\s?\d[\d,.  ]*|\b\d[\d,.  ]{0,32}\s?(?:US\$|\$US\b|[$€£]|USD\b)/,
].map(pattern => pattern.source).join('|'), 'gi');

function install(doc: Document) {
  const view = doc.defaultView!;
  const registry = view.CSS?.highlights;
  const mask = registry && view.Highlight && view.StaticRange ? new view.Highlight() : undefined;
  if (mask) {
    mask.priority = 2147483647;
    registry.set('muster-sharing', mask);
  }
  const ranges = new Map<Element, StaticRange[]>();
  const dirty = new Set<Element>();
  const observers = new Map<Document | ShadowRoot, MutationObserver>();
  const field = (el: Element) => {
    if (el.matches('input, textarea')) {
      const value = (el as HTMLInputElement).value;
      el.toggleAttribute('data-sharing-mask', typeof value === 'string' && value.search(sensitive) >= 0);
    }
  };
  function queue(el: Element | null) {
    if (el && !el.matches('style,script,input,textarea')) dirty.add(el.closest(blocks) ?? el);
  }
  function paint(root: Element) {
    const prior = ranges.get(root);
    if (prior) {
      for (const range of prior) mask?.delete(range);
      ranges.delete(root);
    }
    if (!root.isConnected) { root.removeAttribute('data-sharing-mask'); return; }
    const rich = root.matches(blocks);
    const parts: {node: Node; start: number; end: number}[] = [];
    let text = '';
    function collect(node: Node) {
      if (node.nodeType === 3) {
        const start = text.length;
        text += node.nodeValue ?? '';
        parts.push({node, start, end: text.length});
      } else if (node !== root && node.nodeType === 1 && (!rich || (node as Element).matches(blocks))) {
        text += '\n'; // Nested blocks own their own ranges.
      } else {
        for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
      }
    }
    collect(root);
    if (!mask) { root.toggleAttribute('data-sharing-mask', text.search(sensitive) >= 0); return; }
    const next: StaticRange[] = [];
    let i = 0;
    for (const match of text.matchAll(sensitive)) {
      const end = match.index + match[0].length;
      for (; i < parts.length; i++) {
        const part = parts[i];
        if (part.start >= end) break;
        if (part.end > match.index && part.end > part.start) {
          const range = new view.StaticRange({startContainer:part.node, endContainer:part.node,
            startOffset:Math.max(0, match.index - part.start), endOffset:Math.min(end, part.end) - part.start});
          mask.add(range);
          next.push(range);
        }
        if (part.end >= end) break;
      }
    }
    if (next.length) ranges.set(root, next);
  }
  function visit(root: Node) {
    const walker = doc.createTreeWalker(root, 5 /* SHOW_ELEMENT | SHOW_TEXT */);
    for (let node: Node | null = root; node; node = walker.nextNode()) {
      if (node.nodeType === 3) queue(node.parentElement);
      if (node.nodeType !== 1) continue;
      const el = node as Element;
      if (ranges.has(el) || el.hasAttribute('data-sharing-mask')) dirty.add(el);
      if (el.isConnected) field(el);
      const shadow = el.shadowRoot;
      if (shadow && el.isConnected && !observers.has(shadow)) observe(shadow);
      if (shadow && !el.isConnected && observers.has(shadow)) { disconnect(shadow); visit(shadow); }
    }
  }
  function input(event: Event) {
    if (event.target instanceof view.Element) field(event.target);
  }
  function flush() {
    for (const root of dirty) paint(root);
    dirty.clear();
  }
  function observe(root: Document | ShadowRoot) {
    const observer = new view.MutationObserver(changes => {
      for (const change of changes) {
        if (change.type === 'characterData') queue(change.target.parentElement);
        else {
          if (change.target.nodeType === 1) {
            field(change.target as Element);
            if (change.type === 'childList') queue(change.target as Element);
          }
          change.removedNodes.forEach(visit);
          change.addedNodes.forEach(visit);
        }
      }
      flush();
    });
    observers.set(root, observer);
    const container = root === doc ? doc.body : root;
    visit(container);
    observer.observe(container, {subtree:true, childList:true, characterData:true, attributeFilter:['value','type']});
    root.addEventListener('input', input, true);
    root.addEventListener('focusout', input);
  }
  function disconnect(root: Document | ShadowRoot) {
    observers.get(root)?.disconnect();
    observers.delete(root);
    root.removeEventListener('input', input, true);
    root.removeEventListener('focusout', input);
    root.querySelectorAll('[data-sharing-mask]').forEach(el => el.removeAttribute('data-sharing-mask'));
  }
  observe(doc);
  flush();
  return () => {
    for (const root of observers.keys()) disconnect(root);
    if (mask) registry.delete('muster-sharing');
  };
}

// Leave Settings without losing the mask; a fresh window always starts with it off.
const windows = new WeakMap<Document, () => void>();
export const sharingMasked = (doc: Document) => windows.has(doc);
export function setSharingMask(doc: Document, enabled: boolean) {
  if (enabled === windows.has(doc)) return;
  if (enabled) windows.set(doc, install(doc));
  else { windows.get(doc)?.(); windows.delete(doc); }
}
