import type {TimelineItem, TimelinePatch, TimelineSnapshot, TimelineTextDelta} from '../shared/protocol.ts';
import {shareStructure} from './structuralShare.ts';

/** Older rows that changed while they were not loaded. Bounded: past this a page simply shows what it read. */
const DETACHED_LIMIT = 512;

/** Restore outputs a compact read left out, before any comparison, search, file-change projection or rendering.
 *  Keeps the wire snapshot reusable and shares the text backing store on V8. */
function restoreOutputs(snapshot: TimelineSnapshot): TimelineItem[] {
  if (!snapshot.outputSpans) return snapshot.items;
  const items = snapshot.items.slice();
  for (const [index, start, length] of snapshot.outputSpans) {
    const item = items[index]!;
    items[index] = {...item, data:{...item.data, output:item.text.slice(start, start + length)}};
  }
  return items;
}

/** Snapshot + ordered deltas, following T3's thread reducer approach. Completed
 * rows retain their identities; gaps request an authoritative snapshot. The
 * bounded pending queue also covers events arriving during the initial read.
 *
 * A long chat holds only its latest rows plus whatever pages the reader scrolled up to (`hasEarlier` says more exist).
 * `startSeq` is the store position of the first held row, so a patch row older than that is kept aside until its page
 * loads instead of being appended at the end. */
export class TimelineReplica {
  value?: TimelineSnapshot;
  /** Store position of `value.items[0]`, when the read said. */
  startSeq?: number;
  /** Older rows exist that are not held. */
  hasEarlier = false;
  private pending: TimelinePatch[] = [];
  private requiredRevision = 0;
  /** id → index - offset; prepending a page grows `offset` instead of renumbering every held row. */
  private indices = new Map<string, number>();
  private offset = 0;
  private detached = new Map<string, {item: TimelineItem; revision: number}>();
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
      const restored = restoreOutputs(snapshot);
      const previous = this.value;
      const items = previous ? shareStructure(previous.items, restored) : restored;
      this.value = previous && items === previous.items && snapshot.revision === previous.revision ? previous : {items, revision: snapshot.revision};
      this.startSeq = snapshot.startSeq;
      this.hasEarlier = snapshot.hasEarlier === true;
      this.offset = 0;
      this.indices = new Map(this.value.items.map((item, index) => [item.id, index]));
      for (const [id, entry] of this.detached) if (entry.revision <= snapshot.revision || !this.hasEarlier) this.detached.delete(id);
      this.appends.clear();
      this.missingRow = false;
    }
    this.drain();
  }

  /** An older page, read with `beforeSeq: startSeq`. A row that changed after the page was read keeps its newer copy. */
  prepend(page: TimelineSnapshot): boolean {
    if (!this.value || page.startSeq === undefined && page.items.length || this.startSeq !== undefined && page.startSeq !== undefined && page.startSeq >= this.startSeq) return false;
    const fresh = restoreOutputs(page).filter(item => !this.indices.has(item.id)).map(item => {
      const newer = this.detached.get(item.id);
      if (!newer) return item;
      this.detached.delete(item.id);
      return newer.revision > page.revision ? newer.item : item;
    });
    if (fresh.length) {
      this.offset += fresh.length;
      fresh.forEach((item, index) => this.indices.set(item.id, index - this.offset));
      this.value = {items: [...fresh, ...this.value.items], revision: this.value.revision};
    }
    if (page.startSeq !== undefined) this.startSeq = page.startSeq;
    this.hasEarlier = page.hasEarlier === true;
    if (!this.hasEarlier) this.detached.clear();
    return true;
  }

  /** The answer to `onResync`: the message as stored now. Text that already ran past it here is kept. */
  resyncItem(item: TimelineItem | null): void {
    if (!item || !this.value) return;
    const index = this.indices.get(item.id);
    if (index === undefined) return;
    const current = this.value.items[index + this.offset]!;
    this.appends.delete(item.id);
    if (current.text.length > item.text.length && current.text.startsWith(item.text)) return;
    const items = this.value.items.slice();
    items[index + this.offset] = item;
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
      patch.items.forEach((incoming, position) => {
        const index = this.indices.get(incoming.id), delta = deltas?.get(incoming.id);
        let item: TimelineItem | undefined = incoming;
        // An append for a row not held here (never one parked below) asks for a whole read.
        if (delta) item = this.joinAppend(index === undefined ? undefined : items[index + this.offset], incoming, delta);
        else this.appends.delete(incoming.id);
        if (!item) return;
        if (index !== undefined) { items[index + this.offset] = item; return; }
        const seq = patch.seqs?.[position];
        // A row from before the held window changed (a late status, say): keep it for when its page loads.
        if (this.hasEarlier && seq !== undefined && this.startSeq !== undefined && seq < this.startSeq) {
          if (this.detached.size >= DETACHED_LIMIT && !this.detached.has(item.id)) this.detached.delete(this.detached.keys().next().value!);
          this.detached.set(item.id, {item, revision: patch.revision});
          return;
        }
        this.indices.set(item.id, items.length - this.offset); items.push(item);
        if (this.startSeq === undefined && seq !== undefined && items.length === 1) this.startSeq = seq;
      });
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
