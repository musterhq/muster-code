export interface FairTickerDeps {
  projects(): string[];
  tick(projectId: string): Promise<unknown>;
  /** Global cap on project passes in flight at once. Passes still running count against it. */
  maxConcurrent: number;
  /** How long a round waits for the passes it started before returning, so a slow project never holds the timer. */
  sliceMs: number;
}

/**
 * Round-robin pass over local projects. Each round starts passes from a rotating cursor, skips projects whose
 * pass is still in flight, never exceeds the global cap, and returns after a bounded wait. Idle rounds and
 * rounds after dispose do no work.
 */
export class FairTicker {
  private cursor = 0;
  private inflight = new Map<string, Promise<void>>();
  private disposed = false;
  constructor(private deps: FairTickerDeps) {}

  async round(): Promise<void> {
    if (this.disposed) return;
    const all = this.deps.projects();
    if (!all.length) { this.cursor = 0; return; }
    const start = this.cursor % all.length, started: Promise<void>[] = [];
    let taken = 0;
    for (let i = 0; i < all.length && this.inflight.size < this.deps.maxConcurrent; i++) {
      const projectId = all[(start + i) % all.length]!;
      if (this.inflight.has(projectId)) continue;
      const pass = this.deps.tick(projectId).then(() => undefined, () => undefined).finally(() => { this.inflight.delete(projectId); });
      this.inflight.set(projectId, pass); started.push(pass); taken = i + 1;
    }
    // A project that was skipped because the cap was full is first in line next round.
    this.cursor = (start + Math.max(taken, 1)) % all.length;
    if (!started.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(started), new Promise<void>(resolve => { timer = setTimeout(resolve, this.deps.sliceMs); timer.unref?.(); })]);
    clearTimeout(timer);
  }
  /** Resolves when every started pass has finished. */
  async idle(): Promise<void> { while (this.inflight.size) await Promise.all([...this.inflight.values()]); }
  dispose(): void { this.disposed = true; }
}
