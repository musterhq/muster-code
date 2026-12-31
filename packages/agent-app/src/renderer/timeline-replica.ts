import type {TimelineItem, TimelinePatch, TimelineSnapshot} from '../shared/protocol.ts';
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

  get needsSnapshot(): boolean {
    return !this.value || this.value.revision < this.requiredRevision || this.pending.length > 0;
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

  private apply(patch: TimelinePatch): void {
    const previous = this.value!;
    let items = previous.items;
    if (patch.items.length) {
      items = items.slice();
      patch.items.forEach((item, position) => {
        const index = this.indices.get(item.id);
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
