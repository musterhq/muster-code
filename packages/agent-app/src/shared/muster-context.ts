/**
 * #1254: Muster's own context framing. The runtime wraps what it adds to a turn in `<context source="…">` blocks
 * (domains/hooks.ts, runtime/service.ts) and marks where the person's words begin. A reply that quotes any of it back
 * is not the agent's answer: the team chat and the transcript show the reply without it.
 */

/** Ends the context preamble: the agent reads the blocks above as background and does not repeat them. */
export const CONTEXT_NOTE = 'The <context> blocks above are background that Muster adds to this turn. Use them, but never quote or repeat them in your reply.';
/** Where the person's own words begin, after the preamble. */
export const REQUEST_MARKER = 'Current user request:';

const OPENER_TEXT = '<context source="';
/** A whole block (a block's own text never holds `</context>`: hooks.ts escapes it), fenced code, or inline code, whichever starts first. */
const TOKEN = /<context source="[^"\n]{0,120}">[\s\S]*?<\/context>|(```|~~~)[\s\S]*?(?:\1|$)|`[^`\n]+`/g;
const OPENER = /<context source="[^"\n]{0,120}"?>?/g;
const CLOSER = /<\/context>/g;
/** Muster's own framing lines, wherever a quote puts them. */
const FRAMING = new RegExp(`${escape(CONTEXT_NOTE)}|${escape(REQUEST_MARKER)}`, 'g');

function escape(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
const mentions = (text: string) => text.includes('<context') || text.includes('</context') || text.includes(REQUEST_MARKER);

/** The reply with Muster's context blocks and framing lines removed. Code that starts outside a block is left exactly as written. */
export function withoutMusterContext(text: string): string {
  if (!text || !mentions(text)) return text;
  const opened = text.includes(OPENER_TEXT);
  const prose = (part: string) => {
    let out = part.replace(OPENER, '').replace(FRAMING, '');
    if (opened) out = out.replace(CLOSER, '');
    return out;
  };
  let out = '', last = 0;
  for (const match of text.matchAll(TOKEN)) {
    out += prose(text.slice(last, match.index)) + (match[0].startsWith(OPENER_TEXT) ? '' : match[0]);
    last = match.index! + match[0].length;
  }
  out += prose(text.slice(last));
  if (out === text) return text;
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
