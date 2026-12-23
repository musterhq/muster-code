import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AuditLog, GENESIS, auditHash, canonical, deriveChainKey, type ChainAnchor } from '../src/audit.ts';
import { openServerStore } from '../src/store/sqlite.ts';

const open = async (t: import('node:test').TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-keyed-'));
  const store = await openServerStore(`sqlite:${join(dir, 'db')}`);
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  const db = (store as unknown as { db: import('node:sqlite').DatabaseSync }).db;
  return { store, db };
};
/** Where the server remembers (outside the database) which entry the key starts at. */
const anchor = (): ChainAnchor & { seq: number | null } => { const a = { seq: null as number | null, get: () => a.seq, set: (n: number) => { a.seq = n; } }; return a; };
const secret = randomBytes(32);
const key = deriveChainKey(secret);
/** What an attacker who can write the database but does not hold the key can do: recompute a plain SHA-256 chain. */
const rehashPlain = (db: import('node:sqlite').DatabaseSync) => {
  let prev = GENESIS;
  for (const r of db.prepare('SELECT * FROM audit ORDER BY seq').all() as any[]) {
    const body = { at: r.at, actor: r.actor, action: r.action, target: r.target, detail: JSON.parse(r.detail) };
    const hash = createHash('sha256').update(prev).update('\n').update(canonical(body)).digest('hex');
    db.prepare('UPDATE audit SET prev_hash=?, hash=? WHERE seq=?').run(prev, hash, r.seq);
    prev = hash;
  }
};

// Spec: MUS-SPEC-13-1270A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1270a)
test('a keyed audit chain cannot be rewritten by someone who can edit the database but does not hold the server key', async t => {
  const { store, db } = await open(t);
  const where = anchor();
  const audit = new AuditLog(store, key, where);
  for (const action of ['a', 'b', 'c', 'd']) await audit.append({ actor: 'u', action, detail: { n: action } });
  const ok = await audit.verify();
  assert.equal(ok.ok, true); assert.equal(ok.entries, 4);
  assert.ok((await store.iterateAudit()).every(r => r.hash.startsWith('hmac1:')), 'every entry is keyed');
  assert.ok(!JSON.stringify(await store.iterateAudit()).includes(key.toString('hex')) && !JSON.stringify(await store.iterateAudit()).includes(secret.toString('hex')), 'the key is in no stored entry');
  assert.notDeepEqual(key, secret, 'the chain key is derived, not the encryption key itself');

  assert.equal((await new AuditLog(store, deriveChainKey(randomBytes(32))).verify()).ok, false, 'another server\'s key does not verify it either');
  assert.equal((await new AuditLog(store).verify()).ok, false, 'a keyed chain is not "ok" when no key was given: it cannot be checked');
  db.prepare("UPDATE audit SET actor='someone-else' WHERE seq=2").run();
  assert.equal((await audit.verify()).brokenAt, 2, 'an edit is found');
  db.prepare("UPDATE audit SET actor='u' WHERE seq=2").run();
  assert.equal((await audit.verify()).ok, true);

  db.prepare("UPDATE audit SET actor='someone-else' WHERE seq=2").run();
  rehashPlain(db);
  const forged = await audit.verify();
  assert.equal(forged.ok, false, 'a chain recomputed without the key does not verify, which is the point of the key');
  assert.equal(forged.brokenAt, 1);
  assert.equal(where.seq, 1, 'the server remembered outside the database that every entry from the first one is keyed');
});

// Spec: MUS-SPEC-13-1270B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1270b)
test('a chain written before keys existed keeps verifying, and is keyed from the first entry after the upgrade', async t => {
  const { store, db } = await open(t);
  const old = new AuditLog(store);
  for (const action of ['old1', 'old2', 'old3']) await old.append({ actor: 'u', action });
  const legacyHead = await store.auditHead();
  assert.equal((await new AuditLog(store, key).verify()).ok, true, 'the old plain chain verifies with the new code');
  assert.equal((await new AuditLog(store).verify()).ok, true, 'and without a key');

  const where = anchor();
  const audit = new AuditLog(store, key, where);
  await audit.append({ actor: 'u', action: 'new1' });
  await audit.append({ actor: 'u', action: 'new2' });
  const rows = await store.iterateAudit();
  assert.equal(rows[3]!.action, 'audit.chain.keyed', 'the upgrade is itself on the record');
  assert.equal(rows[3]!.prevHash, legacyHead, 'the new part continues the old chain');
  assert.deepEqual(rows.map(r => r.hash.startsWith('hmac1:')), [false, false, false, true, true, true]);
  const v = await audit.verify();
  assert.equal(v.ok, true); assert.equal(v.entries, 6);
  assert.equal(where.seq, 4, 'the keyed part starts at the upgrade entry');

  // A plain entry after a keyed one is refused: otherwise the key would protect nothing. Rewriting the whole table as a plain chain is refused too,
  // because the server remembers where the keyed part starts.
  db.prepare("UPDATE audit SET actor='x' WHERE seq=5").run();
  rehashPlain(db);
  const downgraded = await audit.verify();
  assert.equal(downgraded.ok, false); assert.equal(downgraded.brokenAt, 4);
  assert.equal((await new AuditLog(store, key).verify()).ok, true, 'without the remembered start the rule "no plain entry after a keyed one" still applies, but an all-plain table cannot be told from an old chain');
  db.prepare("UPDATE audit SET actor='u' WHERE seq=5").run();
  const legacy = db.prepare('SELECT * FROM audit WHERE seq=2').get() as any;
  assert.ok(legacy); assert.equal(auditHash(legacy.prev_hash, { at: legacy.at, actor: legacy.actor, action: legacy.action, target: legacy.target, detail: JSON.parse(legacy.detail) }), legacy.hash);
});
