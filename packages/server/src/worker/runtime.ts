/**
 * The worker loop: claim the next ticket, accept it once, run an executor in an isolated working directory while heartbeating,
 * send bounded evidence, and complete. Every step is written to the receipt journal before it acts and after the server confirms,
 * and every request id is derived from the run id, so a worker that dies anywhere can be restarted and will reconcile with the
 * server instead of repeating work.
 *
 * Recovery rules (what a restart does with each journal phase):
 *   claiming  replay claimNext with the same run id: the server hands back the lease it already granted (or idle)
 *   claimed   replay ack (idempotent), then execute
 *   acked     fetch the ticket's files again, then execute (nothing has run yet)
 *   executing UNKNOWN OUTCOME. The executor may have done anything. It is never re-run and never retried; the run stops
 *             heartbeating, the lease expires and the ticket shows "needs input" until a person reopens it
 *   executed  replay complete with the stored evidence (the server answers a repeated request id with its original receipt)
 *
 * Design adapted from microsoft/Agensh core/mini-router/src/{dispatcher,state,delivery_receipts}.ts at
 * b1b4a11e67d5dae759240b56c2babbbbf1344f73 (MIT, Copyright (c) Microsoft Corporation): durable write-before-effect receipts,
 * the 1s/5s/30s/120s retry steps and monotonic-clock retry deadlines. The server protocol, the executors and the recovery rules
 * above are Muster's own. See THIRD_PARTY_NOTICES.md.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Backoff, systemClock, type Clock } from './clock.ts';
import { boundEntries, SECRET, type Executor, type Job, type Outcome } from './executor.ts';
import { ReceiptJournal, TERMINAL, type Phase, type RunRecord } from './journal.ts';
import { OUTPUT_NOTES, outputNotes, scanOutputs, type Scan } from './outputs.ts';
import { InputMissing, receiveInputs } from './inputs.ts';
import { makeWorkDir, PathRefused } from './paths.ts';
import { WorkerApiError, WorkerNetworkError, type Transport } from './transport.ts';

export interface WorkerConfig {
  transport: Transport; journal: ReceiptJournal; executor: Executor; workRoot: string;
  clock?: Clock;
  /** Tickets this process works on at once. The server's own per-worker limit still applies. */
  lanes?: number;
  /** Heartbeat cadence on the monotonic clock. The server's lease lasts 30 s, so keep this well under. */
  heartbeatMs?: number; leaseTtlMs?: number;
  taskWallMs?: number; taskBytes?: number;
  /** How long an aborted executor gets to stop before the worker stops waiting for it. */
  abortGraceMs?: number;
  maxIdleMs?: number;
  /** Stop when the server has nothing for this worker and nothing is running (tests, batch runs). */
  idleExit?: boolean;
  /** Test hook: called at named points; a child-process test kills itself here. */
  fault?: (point: string) => void | Promise<void>;
  log?: (event: string, detail?: Record<string, unknown>) => void;
  pruneTerminalAfterMs?: number;
  /** Remove a ticket's working directory once its result is confirmed. */
  cleanWorkDirs?: boolean;
}
export type StopReason = 'idle' | 'stopped' | 'revoked';
/** How often one file is asked for while the server cannot be reached. */
const INPUT_ATTEMPTS = 4;
const NEVER = new Promise<never>(() => undefined);
const scrub = (text: string) => text.replace(SECRET, '[redacted]').slice(0, 300);

export class WorkerRuntime {
  private readonly c: Required<Omit<WorkerConfig, 'fault' | 'log'>> & Pick<WorkerConfig, 'fault' | 'log'>;
  private readonly queue: RunRecord[] = [];
  private readonly controllers = new Set<AbortController>();
  private readonly stopper = new AbortController();
  private halted: StopReason | null = null;
  private busy = 0;
  /** Executors that ignored their abort and were left behind. Reported, never waited for. */
  leaked = 0;

  constructor(config: WorkerConfig) {
    this.c = { clock: systemClock, lanes: 1, heartbeatMs: 10_000, leaseTtlMs: 30_000, taskWallMs: 25 * 60_000, taskBytes: 256 * 1024 * 1024,
      abortGraceMs: 2_000, maxIdleMs: 5_000, idleExit: false, cleanWorkDirs: false, pruneTerminalAfterMs: 7 * 24 * 3_600_000, ...config };
  }
  private log(event: string, detail: Record<string, unknown> = {}) { this.c.log?.(event, detail); }
  private async fault(point: string) { await this.c.fault?.(point); }
  private get stopping() { return this.halted !== null; }

  stop(reason: StopReason = 'stopped') {
    if (this.halted) return;
    this.halted = reason; this.stopper.abort();
    for (const controller of this.controllers) controller.abort();
  }

  async run(signal?: AbortSignal): Promise<StopReason> {
    signal?.addEventListener('abort', () => this.stop('stopped'), { once: true });
    await this.recover();
    await Promise.all(Array.from({ length: this.c.lanes }, () => this.lane()));
    return this.halted ?? 'idle';
  }

  // ---- recovery --------------------------------------------------------------------------------------------------

  private async recover() {
    await this.c.journal.sweep();
    const { records, unreadable } = await this.c.journal.list();
    for (const name of unreadable) this.log('journal-unreadable', { name });
    const order: Phase[] = ['executed', 'acked', 'claimed', 'claiming'];
    for (const record of records) {
      if (TERMINAL.includes(record.phase)) {
        if (this.c.clock.wallMs() - record.updatedWallMs > this.c.pruneTerminalAfterMs) await this.c.journal.forget(record.runId).catch(() => undefined);
        continue;
      }
      if (record.phase === 'executing') { await this.settle(record, 'unknown-outcome', 'The worker stopped while this ticket was running; what it did is not known, so it was not run again.'); continue; }
      this.queue.push(record);
    }
    this.queue.sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase));
    if (records.length) this.log('recovered', { pending: this.queue.length });
  }

  // ---- the loop --------------------------------------------------------------------------------------------------

  private async lane() {
    const backoff = new Backoff(this.c.clock);
    while (!this.stopping) {
      try {
        const queued = this.queue.shift();
        this.busy++;
        let idle: { reason: string; retryAfterMs: number } | null;
        try { idle = queued ? (await this.advance(queued), null) : await this.claimOne(); } finally { this.busy--; }
        backoff.succeeded();
        if (idle) {
          if (this.c.idleExit && idle.reason === 'empty' && this.busy === 0 && !this.queue.length) { this.stop('idle'); break; }
          await this.c.clock.sleep(Math.min(Math.max(idle.retryAfterMs, 50), this.c.maxIdleMs), this.stopper.signal);
        }
      } catch (error) {
        if (this.stopping) break;
        if (error instanceof WorkerApiError && error.status === 401) { this.log('revoked'); this.stop('revoked'); break; }
        if (error instanceof WorkerApiError && error.code === 'paused') { this.log('paused'); await this.c.clock.sleep(Math.min(this.c.maxIdleMs, 5_000), this.stopper.signal); continue; }
        this.log('lane-error', { error: scrub(String((error as Error).message ?? error)) });
        await this.c.clock.sleep(backoff.failed(), this.stopper.signal);
      }
    }
  }

  /** Retries one request on network trouble with bounded backoff, always with the same request id. */
  private async send(command: string, input: object, fault?: string) {
    const backoff = new Backoff(this.c.clock);
    for (;;) {
      try { return await this.c.transport.call(command, input, { signal: this.stopper.signal, afterHeaders: fault ? () => this.fault(fault) : undefined }); }
      catch (error) {
        if (!(error instanceof WorkerNetworkError) || this.stopping) throw error;
        this.log('network', { command, error: scrub(error.message) });
        await this.c.clock.sleep(backoff.failed(), this.stopper.signal);
      }
    }
  }

  private async claimOne(): Promise<{ reason: string; retryAfterMs: number } | null> {
    const runId = randomUUID();
    // Receipt first: a claim is never sent unless a restart could find out about it.
    const record = await this.c.journal.write({ runId, phase: 'claiming' }, this.c.clock.wallMs());
    await this.fault('claiming-journaled');
    return this.advance(record);
  }

  private async advance(record: RunRecord): Promise<{ reason: string; retryAfterMs: number } | null> {
    if (record.phase === 'claiming') {
      const claim = await this.send('worker.claimNext', { requestId: record.runId }, 'claim-response');
      if (claim.phase === 'idle') { await this.c.journal.forget(record.runId); return { reason: claim.reason, retryAfterMs: claim.retryAfterMs ?? 1000 }; }
      record = await this.c.journal.write({ ...record, phase: claim.phase === 'accepted' ? 'acked' : 'claimed', projectId: claim.projectId, taskId: claim.task.id,
        revision: claim.revision, leaseId: claim.leaseId, title: claim.task.title, acceptance: claim.task.acceptance,
        ...(claim.task.context && typeof claim.task.context === 'object' ? { context: claim.task.context } : {}) }, this.c.clock.wallMs());
      await this.fault('claimed-journaled');
    }
    if (record.phase === 'claimed') {
      const acked = await this.ack(record);
      if (!acked) return null;
      record = acked;
    }
    if (record.phase === 'acked') await this.execute(record);
    else if (record.phase === 'executed') await this.complete(record);
    else if (record.phase === 'executing') await this.settle(record, 'unknown-outcome', 'The worker stopped while this ticket was running; what it did is not known, so it was not run again.');
    return null;
  }

  private key(record: RunRecord, requestId: string) {
    return { projectId: record.projectId, id: record.taskId, revision: record.revision, leaseId: record.leaseId, requestId };
  }
  /** A refusal that is about this lease (expired, replaced, revision moved), not about the worker or the network. */
  private leaseRefusal(error: unknown): error is WorkerApiError {
    return error instanceof WorkerApiError && error.status !== 401 && error.code !== 'paused' && error.status < 500;
  }
  private async settle(record: RunRecord, phase: Phase, reason: string, extra: Partial<RunRecord> = {}) {
    this.log('settled', { runId: record.runId, phase, reason });
    try { return await this.c.journal.write({ ...record, ...extra, phase, reason }, this.c.clock.wallMs()); }
    catch (error) { this.log('journal-failed', { runId: record.runId, error: scrub(String((error as Error).message)) }); return record; }
  }

  private async ack(record: RunRecord): Promise<RunRecord | null> {
    try { await this.send('worker.ack', this.key(record, `${record.runId}.ack`), 'ack-response'); }
    catch (error) {
      if (!this.leaseRefusal(error)) throw error;
      await this.settle(record, 'abandoned', `The server refused the acceptance: ${error.message}`);
      return null;
    }
    const next = await this.c.journal.write({ ...record, phase: 'acked' }, this.c.clock.wallMs());
    await this.fault('acked-journaled');
    return next;
  }

  private async execute(acked: RunRecord) {
    let workDir: string;
    try { workDir = await makeWorkDir(this.c.workRoot, acked.taskId!, acked.runId); }
    catch (error) {
      if (error instanceof PathRefused) { await this.settle(acked, 'abandoned', error.message); return; }
      throw error;
    }
    const control = new AbortController();
    this.controllers.add(control);
    // The lease is kept alive from here on: fetching the ticket's files can take longer than a lease lasts.
    const heartbeat = this.heartbeats(acked, control);
    try { await this.perform(acked, workDir, control, heartbeat); }
    finally { heartbeat.stop(); this.controllers.delete(control); }
  }

  private async perform(acked: RunRecord, workDir: string, control: AbortController, heartbeat: ReturnType<WorkerRuntime['heartbeats']>) {
    const received = await this.inputs(acked, workDir, control, heartbeat.lost);
    if (!received) return;
    // Written before the executor starts. If this write fails (disk full) the executor does not run and the last valid receipt stays.
    let record: RunRecord;
    try { record = await this.c.journal.write({ ...acked, phase: 'executing', workDir }, this.c.clock.wallMs()); }
    catch (error) { this.log('journal-failed', { runId: acked.runId, error: scrub(String((error as Error).message)) }); throw error; }
    await this.fault('executing-journaled');
    this.log('executing', { runId: record.runId, taskId: record.taskId });

    const job: Job = { runId: record.runId, taskId: record.taskId!, projectId: record.projectId!, title: record.title ?? '', acceptance: record.acceptance ?? '', ...(received.context ? { context: received.context } : {}),
      workDir, signal: control.signal, budget: { wallMs: this.c.taskWallMs, bytes: this.c.taskBytes } };
    const deadline = new AbortController();
    try {
      const running = this.c.executor.run(job).then(
        outcome => ({ kind: 'done' as const, outcome }),
        (error: unknown) => ({ kind: 'done' as const, outcome: { ok: false, entries: [`Execution failed: ${scrub(String((error as Error)?.message ?? error))}`] } as Outcome }));
      const timeout = this.c.clock.sleep(this.c.taskWallMs, deadline.signal).then(() => deadline.signal.aborted ? NEVER : ({ kind: 'deadline' as const }));
      const first = await Promise.race([running, heartbeat.lost, timeout]);
      if (first.kind !== 'done') {
        // Deadline or lease lost: abort, give the executor a moment, then move on without it.
        control.abort();
        const grace = new AbortController();
        const settled = await Promise.race([running.then(() => true), this.c.clock.sleep(this.c.abortGraceMs, grace.signal).then(() => false)]);
        grace.abort();
        if (!settled) this.leaked++;
        if (first.kind === 'deadline') await this.settle(record, 'unknown-outcome', `The ticket exceeded its ${Math.round(this.c.taskWallMs / 1000)} s time budget and was stopped${settled ? '' : ' (the executor ignored the abort and was left behind)'}; its effects are not known, so it was not retried.`);
        else { await this.settle(record, 'abandoned', first.reason); if (first.fatal) this.stop('revoked'); }
        return;
      }
      // Room is kept for the two lines about files, which are written once the server has answered for each file.
      const room = this.c.transport.upload ? OUTPUT_NOTES : { entries: 0, bytes: 0 };
      const entries = boundEntries([...first.outcome.entries.slice(0, 50 - room.entries - received.notes.length), ...received.notes], { entries: 50 - room.entries, chars: 2000, bytes: 65_536 - room.bytes });
      const executed = await this.persistResult(record, entries, first.outcome.usage);
      if (!executed) return;
      await this.complete(executed);
    } finally {
      deadline.abort();
    }
  }

  /**
   * The files that came with the claim, fetched before anything runs; null when the run is over instead (the lease went, the worker is stopping). A file that
   * is gone or keeps failing does not hold the ticket up: the work is told, and the evidence says which file it was done without.
   */
  private async inputs(record: RunRecord, workDir: string, control: AbortController, lost: Promise<{ reason: string; fatal?: boolean }>): Promise<{ context?: Record<string, unknown>; notes: string[] } | null> {
    if (!record.context) return { notes: [] };
    const download = this.c.transport.download?.bind(this.c.transport);
    const get = async (fileId: string): Promise<Buffer> => {
      if (!download) throw new InputMissing('this worker cannot fetch files');
      const backoff = new Backoff(this.c.clock, [250, 1_000, 5_000]);
      for (let attempt = 1; ; attempt++) {
        try { return await download({ projectId: record.projectId!, taskId: record.taskId!, revision: record.revision!, leaseId: record.leaseId!, fileId }, { signal: control.signal }); }
        catch (error) {
          if (control.signal.aborted || this.stopping) throw error;
          if (error instanceof WorkerNetworkError) {
            this.log('network', { command: 'input', error: scrub(error.message) });
            if (attempt >= INPUT_ATTEMPTS) throw new InputMissing('could not be fetched');
            await this.c.clock.sleep(backoff.failed(), control.signal); continue;
          }
          if (error instanceof WorkerApiError && (error.status === 404 || error.status === 410)) throw new InputMissing(error.status === 410 ? 'no longer kept' : 'not available');
          throw error;
        }
      }
    };
    const fetching = receiveInputs(record.context, workDir, Math.floor(this.c.taskBytes / 2), get).then(received => ({ received }), (error: unknown) => ({ error }));
    const first = await Promise.race([fetching, lost.then(over => ({ over }))]);
    if ('received' in first) return first.received;
    control.abort(); await fetching;
    if ('over' in first) { await this.settle(record, 'abandoned', first.over.reason); if (first.over.fatal) this.stop('revoked'); return null; }
    // Stopping: nothing ran, so the receipt stays as it is and the next start fetches again.
    if (this.stopping) return null;
    const { error } = first;
    if (error instanceof WorkerApiError && error.code === 'paused') { await this.settle(record, 'abandoned', 'The worker was paused; the run was stopped.'); return null; }
    if (this.leaseRefusal(error)) { await this.settle(record, 'abandoned', `The lease is gone: ${error.message}`); return null; }
    throw error;
  }

  /** The result is written before it is sent. A full disk is retried a few times; if it never works the result is not sent blindly. */
  private async persistResult(record: RunRecord, entries: string[], usage?: RunRecord['usage']): Promise<RunRecord | null> {
    const backoff = new Backoff(this.c.clock, [100, 500, 2_000]);
    for (let attempt = 0; attempt < 4; attempt++) {
      try { return await this.c.journal.write({ ...record, phase: 'executed', entries, ...(usage ? { usage } : {}) }, this.c.clock.wallMs()); }
      catch (error) {
        this.log('journal-failed', { runId: record.runId, error: scrub(String((error as Error).message)) });
        if (this.stopping) return null;
        await this.c.clock.sleep(backoff.failed(), this.stopper.signal);
      }
    }
    return null;
  }

  private heartbeats(record: RunRecord, control: AbortController) {
    const stopSignal = new AbortController();
    let resolveLost!: (value: { kind: 'lost'; reason: string; fatal?: boolean }) => void;
    const lost = new Promise<{ kind: 'lost'; reason: string; fatal?: boolean }>(resolve => { resolveLost = resolve; });
    const loop = async () => {
      let lastOk = this.c.clock.monoMs(), n = 0, delay = this.c.heartbeatMs;
      const backoff = new Backoff(this.c.clock);
      while (!stopSignal.signal.aborted && !this.stopping) {
        await this.c.clock.sleep(delay, stopSignal.signal);
        if (stopSignal.signal.aborted || this.stopping) return;
        try {
          await this.c.transport.call('worker.heartbeat', this.key(record, `${record.runId}.hb.${++n}`), { signal: stopSignal.signal });
          lastOk = this.c.clock.monoMs(); delay = this.c.heartbeatMs; backoff.succeeded();
        } catch (error) {
          if (stopSignal.signal.aborted) return;
          if (error instanceof WorkerApiError && error.status === 401) return resolveLost({ kind: 'lost', reason: 'The worker credential was revoked or expired; the run was stopped.', fatal: true });
          if (error instanceof WorkerApiError && error.code === 'paused') return resolveLost({ kind: 'lost', reason: 'The worker was paused; the run was stopped.' });
          if (this.leaseRefusal(error)) return resolveLost({ kind: 'lost', reason: `The lease is gone: ${error.message}` });
          // Network trouble: keep trying on a bounded backoff, but never longer than the lease can still be alive.
          if (this.c.clock.monoMs() - lastOk > this.c.leaseTtlMs - 2_000) return resolveLost({ kind: 'lost', reason: 'The server could not be reached for a full lease period; the run was stopped.' });
          delay = Math.min(this.c.heartbeatMs, backoff.failed());
        }
      }
    };
    void loop().catch(error => this.log('heartbeat-error', { error: scrub(String((error as Error).message)) }));
    return { lost, stop: () => stopSignal.abort() };
  }

  /**
   * Hands the files of outputs/ to the server under the lease, before the result, and adds what the server took to the evidence. Each request id comes from the
   * run, the file's name and its checksum, so a retry or a restart sends the same request and the server answers it once, and two files with the same contents
   * are two requests. A refusal about one file (type, size, count) is named in the evidence and the rest go on; a refusal about the lease itself means the
   * result will not be accepted either, and the answer is null.
   */
  private async uploadOutputs(record: RunRecord): Promise<RunRecord | null> {
    const upload = this.c.transport.upload?.bind(this.c.transport);
    if (!upload || !record.workDir || record.handedIn) return record;
    const taken: Scan['files'] = [], refused: string[] = [];
    const scan = await scanOutputs(record.workDir).catch((): Scan => ({ files: [], skipped: [] }));
    for (const file of scan.files) {
      const meta = { projectId: record.projectId!, taskId: record.taskId!, revision: record.revision!, leaseId: record.leaseId!, requestId: `${record.runId}.out.${createHash('sha256').update(`${file.name}\0${file.sha256}`).digest('hex').slice(0, 24)}`,
        name: file.name, sha256: file.sha256, size: file.size, ...(file.tooLarge ? { tooLarge: true } : {}) };
      const bytes = file.tooLarge ? null : await readFile(file.path).catch(() => null);
      if (!file.tooLarge && (!bytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256)) { this.log('output-changed', { runId: record.runId, name: file.name }); refused.push(`${file.name} (it changed while it was being handed in)`); continue; }
      const backoff = new Backoff(this.c.clock);
      for (;;) {
        try { await upload(meta, bytes, { signal: this.stopper.signal }); taken.push(file); break; }
        catch (error) {
          if (error instanceof WorkerNetworkError && !this.stopping) { this.log('network', { command: 'output', error: scrub(error.message) }); await this.c.clock.sleep(backoff.failed(), this.stopper.signal); continue; }
          if (error instanceof WorkerApiError && error.status === 403) {
            await this.settle(record, 'orphaned-result', `The server did not accept the files: ${error.message}`);
            return null;
          }
          if (error instanceof WorkerApiError && error.status !== 401 && error.code !== 'paused' && error.status < 500) { this.log('output-refused', { runId: record.runId, name: file.name, error: scrub(error.message) }); refused.push(`${file.name} (the server refused it: ${scrub(error.message)})`); break; }
          throw error;
        }
      }
    }
    const done: RunRecord = { ...record, entries: [...record.entries ?? [], ...outputNotes({ files: taken, skipped: [...refused, ...scan.skipped] })], handedIn: true };
    // The result is already safe in the journal. If this write fails, a restart offers the same files again and gets the same answers.
    return await this.c.journal.write(done, this.c.clock.wallMs()).catch(error => { this.log('journal-failed', { runId: record.runId, error: scrub(String((error as Error).message)) }); return done; });
  }

  private async complete(executed: RunRecord) {
    const record = await this.uploadOutputs(executed);
    if (!record) return;
    try { await this.send('worker.complete', { ...this.key(record, `${record.runId}.complete`), entries: record.entries, ...(record.usage ? { usage: record.usage } : {}) }, 'complete-response'); }
    catch (error) {
      if (!this.leaseRefusal(error)) throw error;
      // The lease ended before the result was accepted. Keep the result for a person; do not retry.
      await this.settle(record, 'orphaned-result', `The server did not accept the result: ${error.message}`);
      return;
    }
    await this.fault('completed-confirmed');
    this.log('completed', { runId: record.runId, taskId: record.taskId });
    await this.c.journal.forget(record.runId);
    // Work directories are kept by default: they hold the artifacts the evidence refers to.
    if (this.c.cleanWorkDirs && record.workDir) await rm(dirname(record.workDir), { recursive: true, force: true }).catch(() => undefined);
  }
}
