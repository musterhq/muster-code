// Fixed isolated-world read. Never interpolate a prompt or page-provided selector.
// Keep only fully visible, unobscured text runs in the top document. No attributes,
// link destinations, editable controls, subframes, accessibility tree or clipboard.
export const visiblePageText = String.raw`(() => {
  if (window !== top || document.hidden || !document.body || document.designMode === 'on') return '';
  const blocked = 'form,input,button,textarea,select,option,label,script,style,noscript,template,iframe,object,embed,svg,canvas,[hidden],[inert],[aria-hidden=true],[contenteditable],[role=textbox],[role=combobox],[data-private],[data-sensitive]';
  const sensitive = /password|passcode|one.time.code|verification.code|api[ _-]?key|secret|token|bearer|cookie|credit.card|\b(?:\d[ -]?){6,}\b|[A-Za-z0-9_=-]{28,}|https?:\/\/|\S+@\S+\.\S+/i;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const redacted = new Set();
  let result = '';
  for (let i = 0; i < 800 && result.length < 1500; i++) {
    const node = walk.nextNode();
    if (!node) break;
    const parent = node.parentElement;
    if (!parent || !node.length || node.length > 1500 || parent.closest(blocked)) continue;
    const block = parent.closest('h1,h2,h3,h4,h5,h6,p,li,th,td,a,[role=heading]');
    if (!block || !parent.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true})) continue;
    const style = getComputedStyle(parent);
    if (parseFloat(style.fontSize) < 6 || style.webkitTextSecurity !== 'none' ||
        style.webkitTextFillColor === 'rgba(0, 0, 0, 0)' || style.color === 'rgba(0, 0, 0, 0)') continue;
    const text = node.data.replace(/\s+/g,' ').trim();
    if (!text) continue;
    // A sensitive label and its value may be split across markup or table cells.
    const group = parent.closest('p,li,tr,dl,section[aria-label]') || block;
    if (sensitive.test(text)) { redacted.add(group); continue; }
    if (redacted.has(group)) continue;
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()];
    if (!lines.length || !lines.every(rect =>
      rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0 &&
      rect.bottom <= innerHeight && rect.right <= innerWidth &&
      document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2) === parent)) continue;
    const label = block.matches('a') ? 'Link: ' : block.matches('h1,h2,h3,h4,h5,h6,[role=heading]') ? 'Heading: ' : '';
    result += (result ? '\n' : '') + label + text;
  }
  return result.slice(0,1500);
})()`;
