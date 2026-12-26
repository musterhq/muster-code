/**
 * Durable receipt journal: one small JSON file per run, replaced atomically (write a temporary file, fsync it, rename it over
 * the old one, fsync the directory), so a crash or a full disk leaves either the previous valid record or the new one, never a
 * torn one. A record is written BEFORE the side effect it authorises and again AFTER the server confirms the next step, which is
 * what lets a restarted worker reconcile instead of repeating work.
 *
 * Adapted from microsoft/Agensh core/mini-router/src/delivery_receipts.ts at b1b4a11e67d5dae759240b56c2babbbbf1344f73 (MIT,
 * Copyright (c) Microsoft Corporation). Changed: records hold a run's phase instead of a batch of event IDs, the filesystem is
 * injectable so disk-full can be tested, and leftover temporary files are swept at startup. See THIRD_PARTY_NOTICES.md.
 */
import { randomUUID } from 'node:crypto';
import * as realFs from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export type Phase = 'claiming' | 'claimed' | 'acked' | 'executing' | 'executed' | 'completed'
  | 'abandoned' | 'unknown-outcome' | 'orphaned-result';
/** Phases that need no further action from the worker. They stay on disk so a person can see what happened. */
export const TERMINAL: readonly Phase[] = ['completed', 'abandoned', 'unknown-outcome', 'orphaned-result'];

export interface RunRecord {
  version: 1; runId: string; phase: Phase;
  projectId?: string; taskId?: string; revision?: number; leaseId?: string; title?: string; acceptance?: string;
  /** What the server sent with the claim (approved results, the last review). Data for the ticket, kept so a restart before the run still has it. */
  context?: Record<string, unknown>;
  /** Bounded evidence the executor produced; kept until the server has confirmed it. */
  entries?: string[]; workDir?: string; reason?: string;
  /** The files were offered to the server and the evidence says which it took, so a restart sends the same result without offering them again. */
  handedIn?: boolean;
  /** What the run spent, kept with the evidence so a crash between 'executed' and 'completed' still reports it once. */
  usage?: { provider: string; model: string; inputTokens: number; outputTokens: number; costUsd: number; durationMs: number; synthetic?: boolean };
  /** Labels only. Nothing is scheduled from them. */
  createdWallMs: number; updatedWallMs: number;
}

export interface FsOps {
  mkdir: typeof realFs.mkdir; open: typeof realFs.open; rename: typeof realFs.rename; unlink: typeof realFs.unlink;
  readFile: typeof realFs.readFile; readdir: typeof realFs.readdir;
}
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class ReceiptJournal {
  private readonly directory: string;
  constructor(directory: string, private readonly fs: FsOps = realFs) { this.directory = resolve(directory); }

  private async syncDirectory(path: string): Promise<void> {
    const handle = await this.fs.open(path, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  }
  private async provision(): Promise<void> {
    await this.fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (process.platform === 'win32') return;
    // The directory may exist because an earlier call died half way: seal every parent on every use.
    let path = this.directory;
    for (;;) {
      await this.syncDirectory(path);
      const parent = dirname(path);
      if (parent === path) return;
      path = parent;
    }
  }
  private path(runId: string): string {
    if (!ID.test(runId)) throw new Error('invalid run ID');
    return join(this.directory, `${runId}.json`);
  }

  async write(record: Omit<RunRecord, 'version' | 'updatedWallMs' | 'createdWallMs'> & { createdWallMs?: number }, wallMs: number): Promise<RunRecord> {
    const path = this.path(record.runId);
    const full: RunRecord = { ...record, version: 1, createdWallMs: record.createdWallMs ?? wallMs, updatedWallMs: wallMs };
    await this.provision();
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const file = await this.fs.open(temporary, 'wx', 0o600);
      try { await file.writeFile(JSON.stringify(full) + '\n'); await file.sync(); } finally { await file.close(); }
      await this.fs.rename(temporary, path);
      if (process.platform !== 'win32') await this.syncDirectory(this.directory);
    } catch (error) {
      await this.fs.unlink(temporary).catch(() => undefined);
      throw error;
    }
    return full;
  }

  async read(runId: string): Promise<RunRecord | null> {
    let text: string;
    try { text = await this.fs.readFile(this.path(runId), 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    const record = JSON.parse(text) as RunRecord;
    if (record.version !== 1 || record.runId !== runId || typeof record.phase !== 'string') throw new Error('journal record does not match its name');
    return record;
  }

  /** Removes temporary files a crash left behind. Only for startup, before this process writes: a concurrent write owns its temporary file. */
  async sweep(): Promise<void> {
    let names: string[];
    try { names = await this.fs.readdir(this.directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    for (const name of names) if (name.endsWith('.tmp')) await this.fs.unlink(join(this.directory, name)).catch(() => undefined);
  }

  /** Every readable record, read-only (safe while the worker is writing). A record that cannot be read is reported, not hidden. */
  async list(): Promise<{ records: RunRecord[]; unreadable: string[] }> {
    let names: string[];
    try { names = await this.fs.readdir(this.directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], unreadable: [] }; throw error; }
    const records: RunRecord[] = [], unreadable: string[] = [];
    for (const name of names.sort()) {
      const id = name.replace(/\.json$/, '');
      if (!name.endsWith('.json') || !ID.test(id)) continue;
      try { const record = await this.read(id); if (record) records.push(record); } catch { unreadable.push(name); }
    }
    return { records, unreadable };
  }

  async forget(runId: string): Promise<void> {
    await this.fs.unlink(this.path(runId)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
  }
}
