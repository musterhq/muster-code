// The server secret key file is created whole and private (temp file 0600, fsync, link into place) and never replaces a key
// that is already there.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadSecretKey } from '../src/secret-box.ts';
import { writePrivateFileAtomic } from '../../agent-app/src/runtime/private-file.ts';

// Spec: MUS-SPEC-19-1310D (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1310d)
test('a new server secret key file is 0600, whole, leaves no temp file, and an existing key is never replaced', t => {
  const dir = mkdtempSync(join(tmpdir(), 'muster-key-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const posix = process.platform !== 'win32';
  const old = posix ? process.umask(0) : 0; t.after(() => { if (posix) process.umask(old); });
  const file = join(dir, 'keys', 'secret.key');
  const created = loadSecretKey(file, {});
  assert.equal(created.source, 'created');
  assert.match(readFileSync(file, 'utf8'), /^[0-9a-f]{64}\n$/, 'the whole key is in the file');
  if (posix) {
    assert.equal(statSync(file).mode & 0o777, 0o600, 'created private, even with an open umask');
    assert.equal(statSync(join(dir, 'keys')).mode & 0o777, 0o700);
  }
  assert.deepEqual(readdirSync(join(dir, 'keys')), ['secret.key'], 'no temp file is left behind');
  // A second writer racing to create the key fails instead of replacing it, and cleans up its own temp file.
  assert.throws(() => writePrivateFileAtomic(file, 'f'.repeat(64) + '\n', { exclusive: true }), (error: NodeJS.ErrnoException) => error.code === 'EEXIST');
  assert.deepEqual(readdirSync(join(dir, 'keys')), ['secret.key']);
  const again = loadSecretKey(file, {});
  assert.equal(again.source, 'file');
  assert.ok(again.key.equals(created.key), 'the original key is still the one on disk');
});
