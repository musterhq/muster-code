import type {TimelineItem, TimelinePatch, TimelineSnapshot} from '../shared/protocol.ts';
import {shareStructure} from './structuralShare.ts';

/** Snapshot + ordered deltas, following T3's thread reducer approach. Completed
 * rows retain their identities; gaps request an authoritative snapshot. The
 * bounded pending queue also covers events arriving during the initial read. */
export class TimelineReplica {
  value?: TimelineSnapshot;
  private pending: TimelinePatch[] = [];
  private requiredRevision = 0;
  private indices = new Map<string, number>();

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
    }
    this.drain();
  }

  private apply(patch: TimelinePatch): void {
    const previous = this.value!;
    let items = previous.items;
    if (patch.items.length) {
      items = items.slice();
      for (const item of patch.items) {
        const index = this.indices.get(item.id);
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
