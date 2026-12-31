import type {TimelineItem, TimelinePatch, TimelineSnapshot, TimelineTextDelta} from '../shared/protocol.ts';
import {shareStructure} from './structuralShare.ts';

/** Snapshot + ordered deltas, following T3's thread reducer approach. Completed
 * rows retain their identities; gaps request an authoritative snapshot. The
 * bounded pending queue also covers events arriving during the initial read. */
export class TimelineReplica {
  value?: TimelineSnapshot;
  private pending: TimelinePatch[] = [];
  private requiredRevision = 0;
  private indices = new Map<string, number>();
  /** #1229: the last append number applied per streaming message; a whole copy of the row clears it. */
  private appends = new Map<string, number>();
  /** An append arrived for a row this copy does not hold; only a whole read can place it. */
  private missingRow = false;
  /** Asked for one message whose appends did not fit; the owner answers with `resyncItem`. */
  onResync?: (itemId: string) => void;

  get needsSnapshot(): boolean {
    return !this.value || this.value.revision < this.requiredRevision || this.pending.length > 0 || this.missingRow;
  }

  patch(patch: TimelinePatch): void {
    if (this.value && patch.revision <= this.value.revision) return;
    if (!this.value || patch.after > this.value.revision) {
      if (this.pending.length >= 64) {
        this.requiredRevision = Math.max(this.requiredRevision, ...this.pending.map(item => item.revision));
        this.pending = [];
      }
      this.pending.push(patch);
      return;
    }
    this.apply(patch);
    this.drain();
  }

  snapshot(snapshot: TimelineSnapshot): void {
    if (!this.value || snapshot.revision >= this.value.revision) {
      // A re-read (focus, resync) returns fresh objects for rows that did not change; keep the old ones so
      // memoised rows skip rendering, and keep the whole snapshot when nothing changed at all.
      if (snapshot.outputSpans) {
        // Restore before any comparison, search, file-change projection or rendering.
        // Keep the wire snapshot reusable and share the text backing store on V8.
        const items = snapshot.items.slice();
        for (const [index, start, length] of snapshot.outputSpans) {
          const item = items[index]!;
          items[index] = {...item, data:{...item.data, output:item.text.slice(start, start + length)}};
        }
        snapshot = {items, revision:snapshot.revision};
      }
      const previous = this.value;
      const items = previous ? shareStructure(previous.items, snapshot.items) : snapshot.items;
      this.value = previous && items === previous.items && snapshot.revision === previous.revision ? previous : {items, revision: snapshot.revision};
      snapshot = this.value;
      this.indices = new Map(snapshot.items.map((item, index) => [item.id, index]));
      this.appends.clear();
      this.missingRow = false;
    }
    this.drain();
  }

  /** The answer to `onResync`: the message as stored now. Text that already ran past it here is kept. */
  resyncItem(item: TimelineItem | null): void {
    if (!item || !this.value) return;
    const index = this.indices.get(item.id);
    if (index === undefined) return;
    const current = this.value.items[index]!;
    this.appends.delete(item.id);
    if (current.text.length > item.text.length && current.text.startsWith(item.text)) return;
    const items = this.value.items.slice();
    items[index] = item;
    this.value = {...this.value, items};
  }

  /** Joins one append onto the text held here, or returns undefined (and asks for the message) when it does not fit. */
  private joinAppend(current: TimelineItem | undefined, incoming: TimelineItem, delta: TimelineTextDelta): TimelineItem | undefined {
    if (!current) { this.missingRow = true; return undefined; }
    const last = this.appends.get(delta.id);
    // An append numbered at or below one already applied is a repeat.
    if (last !== undefined && delta.seq <= last) return current;
    const held = current.text, end = delta.at + delta.append.length;
    let text: string;
    if (delta.at === held.length) text = held + delta.append;
    // After a resync this copy can already hold part (or all) of the append: join the rest once.
    else if (delta.at < held.length) text = end > held.length ? held + delta.append.slice(held.length - delta.at) : held;
    // Text is missing in between: never guess it.
    else { this.appends.delete(delta.id); this.onResync?.(delta.id); return undefined; }
    if (incoming.status === 'running') this.appends.set(delta.id, delta.seq); else this.appends.delete(delta.id);
    return {...incoming, text};
  }

  private apply(patch: TimelinePatch): void {
    const previous = this.value!;
    let items = previous.items;
    if (patch.items.length) {
      items = items.slice();
      const deltas = patch.textDeltas?.length ? new Map(patch.textDeltas.map(delta => [delta.id, delta])) : undefined;
      for (const incoming of patch.items) {
        const index = this.indices.get(incoming.id), delta = deltas?.get(incoming.id);
        let item: TimelineItem | undefined = incoming;
        if (delta) item = this.joinAppend(index === undefined ? undefined : items[index], incoming, delta);
        else this.appends.delete(incoming.id);
        if (!item) continue;
        if (index === undefined) { this.indices.set(item.id, items.length); items.push(item); }
        else items[index] = item;
      }
    }
    this.value = {items, revision: patch.revision};
  }

  private drain(): void {
    // IPC preserves order, but a snapshot response can race its events. Sorting
    // only the small pending window makes recovery independent of that race.
    this.pending.sort((a, b) => a.revision - b.revision);
    const pending = this.pending;
    this.pending = [];
    for (const patch of pending) {
      if (this.value && patch.revision <= this.value.revision) continue;
      if (this.value && patch.after <= this.value.revision) this.apply(patch);
      else this.pending.push(patch);
    }
  }
}
