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

  private current?: Promise<void>;
  round(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return this.current ??= this.pass().finally(()=>{this.current=undefined;});
  }

  private async pass(): Promise<void> {
    const all = this.deps.projects();
    if (!all.length) { this.cursor=0; return; }
    const end=performance.now()+this.deps.sliceMs;
    let remaining=all.length;
    const pump=async()=>{
      while(!this.disposed && remaining>0 && performance.now()<end) {
        remaining--;
        const id=all[this.cursor%all.length]!;
        this.cursor=(this.cursor+1)%all.length;
        if(this.inflight.has(id))continue;
        const job=Promise.resolve().then(()=>this.disposed?undefined:this.deps.tick(id))
          .then(()=>undefined,()=>undefined).finally(()=>{this.inflight.delete(id);});
        this.inflight.set(id,job);
        await job;
      }
    };
    const slots=Math.max(0,this.deps.maxConcurrent-this.inflight.size);
    if(!slots)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      await Promise.race([
        Promise.all(Array.from({length:Math.min(slots,all.length)},pump)),
        new Promise<void>(resolve=>{timer=setTimeout(resolve,this.deps.sliceMs);timer.unref?.();})
      ]);
    } finally { clearTimeout(timer); }
  }
  /** Resolves when every started pass has finished. */
  async idle(): Promise<void> { while (this.inflight.size) await Promise.all([...this.inflight.values()]); }
  dispose(): void { this.disposed = true; }
}
