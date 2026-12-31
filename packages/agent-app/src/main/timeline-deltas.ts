import type {AgentEvent, TimelineItem, TimelineTextDelta} from '../shared/protocol.ts';

/** Rows whose text grows token by token while a reply streams. */
const STREAMING_KINDS: ReadonlySet<TimelineItem['kind']> = new Set(['assistant', 'reasoning']);
/** Bound on remembered rows; a forgotten row is simply sent whole next time. */
const MAX_TRACKED = 256;

/**
 * #1229: main → window only. The runtime publishes each changed row whole about every 33 ms, so a streaming reply's
 * text crossed IPC again on every tick (≈40 MB for a 20,000-word reply). This replaces the text of a streaming row
 * with only its new end, numbered per message, when the window already holds the start. Anything else (a row the
 * window has not seen, text that is not a pure append, a reload) goes whole. The original event is never changed:
 * other listeners in main still see whole rows. The window side is `TimelineReplica`.
 */
export function createTimelineDeltaEncoder() {
  /** What the window was last sent for each streaming row: its text and the last append number. */
  const sent = new Map<string, {text: string; seq: number}>();
  const remember = (id: string, text: string, seq: number) => {
    sent.delete(id); sent.set(id, {text, seq});
    if (sent.size > MAX_TRACKED) sent.delete(sent.keys().next().value!);
  };
  return {
    encode(event: AgentEvent): AgentEvent {
      if (event.type !== 'timelinePatch' || !event.patch.items.length) return event;
      let items: TimelineItem[] | undefined;
      const deltas: TimelineTextDelta[] = [];
      event.patch.items.forEach((item, index) => {
        if (!STREAMING_KINDS.has(item.kind)) return;
        const last = sent.get(item.id), settled = item.status !== 'running';
        // An unchanged text (a row sealed as completed) is an empty append, so the finished reply is not sent whole again.
        if (last && item.text.startsWith(last.text)) {
          const seq = last.seq + 1;
          deltas.push({id: item.id, seq, at: last.text.length, append: item.text.slice(last.text.length)});
          (items ??= event.patch.items.slice())[index] = {...item, text: ''};
          if (settled) sent.delete(item.id); else remember(item.id, item.text, seq);
        } else if (settled) sent.delete(item.id);
        else remember(item.id, item.text, 0);
      });
      return items ? {...event, patch: {...event.patch, items, textDeltas: deltas}} : event;
    },
    /** The window reloaded (or was recreated): it holds nothing, so every row goes whole again. */
    reset(): void { sent.clear(); },
  };
}
