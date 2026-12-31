/** #1235: the Personal or Team choice for each repository folder (`<folderId>`) and Project (`project:<id>`) on a shared
 * memory server, kept in Muster's own database so the memory domain and the legacy hindsight.* commands read the same one.
 *
 * Unset means Personal. Existing users see no change: on the first start after the update, if a memory server was already
 * set up, every folder and Project that existed then is pinned to Team, which is the bank its notes were always in. The
 * marker row makes that a one-time step, so folders added later (and people who set up a server later) start Personal.
 * A team that wants every new repository on Team sets MUSTER_MEMORY_BANK_SCOPE=team (IT can push it, like
 * MUSTER_MEMORY_IDENTITY); an explicit choice for a folder or Project always wins. */
import type {DatabaseSync} from 'node:sqlite';
import type {MemoryBankScope} from '../shared/domains/memory-protocol.ts';

const MARKER = '#pinned-existing';

/** The scope for a folder or Project nobody chose for: Personal, unless MUSTER_MEMORY_BANK_SCOPE says team. */
export const defaultBankScope = (env: Record<string, string | undefined>): MemoryBankScope => env.MUSTER_MEMORY_BANK_SCOPE?.trim().toLowerCase() === 'team' ? 'team' : 'personal';

export class MemoryBankScopes {
  constructor(private readonly db: DatabaseSync, private readonly env: Record<string, string | undefined> = process.env) {
    db.exec('CREATE TABLE IF NOT EXISTS memory_bank_scope (target TEXT PRIMARY KEY, scope TEXT NOT NULL, origin TEXT NOT NULL, updated_at TEXT NOT NULL)');
  }

  get(target: string): MemoryBankScope {
    const row = this.db.prepare('SELECT scope FROM memory_bank_scope WHERE target = ?').get(target) as {scope: string} | undefined;
    return row?.scope === 'team' || row?.scope === 'personal' ? row.scope : defaultBankScope(this.env);
  }

  set(target: string, scope: MemoryBankScope): void {
    if (target === MARKER) throw new Error('Not a folder or Project.');
    this.db.prepare("INSERT INTO memory_bank_scope (target, scope, origin, updated_at) VALUES (?, ?, 'chosen', ?) ON CONFLICT(target) DO UPDATE SET scope = excluded.scope, origin = 'chosen', updated_at = excluded.updated_at")
      .run(target, scope, new Date().toISOString());
  }

  /** Runs once per profile. `serverConfigured` says whether a memory server was set up before this version, i.e. whether
   *  these targets have been writing to their Team bank. Returns how many targets were pinned. */
  pinExistingOnce(serverConfigured: boolean, targets: readonly string[]): number {
    if (this.db.prepare('SELECT 1 FROM memory_bank_scope WHERE target = ?').get(MARKER)) return 0;
    const now = new Date().toISOString();
    let pinned = 0;
    this.db.exec('BEGIN');
    try {
      if (serverConfigured) {
        const insert = this.db.prepare("INSERT OR IGNORE INTO memory_bank_scope (target, scope, origin, updated_at) VALUES (?, 'team', 'pinned', ?)");
        for (const target of targets) pinned += Number(insert.run(target, now).changes);
      }
      this.db.prepare("INSERT INTO memory_bank_scope (target, scope, origin, updated_at) VALUES (?, 'none', ?, ?)").run(MARKER, serverConfigured ? 'configured' : 'not-configured', now);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return pinned;
  }
}
