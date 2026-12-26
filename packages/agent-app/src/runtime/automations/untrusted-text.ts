/**
 * Text from outside (mail, chat, tickets) reaches the assistant through the inbox. Before it is stored, remove the tokens that chat templates
 * and terminals treat as structure, so an incoming message cannot forge a "system" turn or hide text. Defence in depth only: the prompt that
 * receives it already says the content is untrusted, and the real controls are the agent's own permissions and tools.
 * Keep in step with packages/server/src/connectors/untrusted.ts (same rules; the packages do not share source).
 */
const TEMPLATE_TOKENS: RegExp[] = [
  /<\|[^|<>\n]{1,48}\|>/g,
  /<\/?\|?\s*(?:system|assistant|user|human|tool)\s*\|?>/gi,
  /\[\/?INST\]/gi, /<<\/?SYS>>/gi,
  /<\/?s>/g, /<\/?(?:bos|eos)>/gi,
  /<\|?start_header_id\|?>|<\|?end_header_id\|?>/gi,
];
const hex = (n: number) => '\\u' + n.toString(16).padStart(4, '0');
const range = (a: number, b: number) => hex(a) + '-' + hex(b);
// C0/C1 controls except tab and newline, zero-width and bidirectional controls, byte-order mark, line and paragraph separators.
const CONTROLS = new RegExp('[' + [range(0, 8), range(0x0b, 0x1f), range(0x7f, 0x9f), range(0x200b, 0x200f), range(0x2028, 0x202e), range(0x2060, 0x2069), hex(0xfeff)].join('') + ']', 'g');

export function stripStructure(text: string): string {
  let out = String(text).replace(/\r\n?/g, '\n').replace(CONTROLS, '');
  for (let i = 0; i < 4; i++) {
    const before = out;
    for (const re of TEMPLATE_TOKENS) out = out.replace(re, '');
    if (out === before) break;
  }
  return out;
}
