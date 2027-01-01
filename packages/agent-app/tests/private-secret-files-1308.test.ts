// Secret material reaches disk atomically and privately: a 0600 temp file in the same folder, fsync, then rename. The final
// path is never opened for writing, and a crash before the rename leaves the old file as it was.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {writePrivateFileAtomic} from '../src/runtime/private-file.ts';
import {SecretStore} from '../src/runtime/secret-store.ts';

const posix = process.platform !== 'win32';
const mode = (file: string) => fs.statSync(file).mode & 0o777;
/** A wide-open umask, so a 0600 result comes from how the file is created and not from the environment. */
function openUmask(t: {after(fn: () => void): void}) { if (!posix) return; const old = process.umask(0); t.after(() => { process.umask(old); }); }

// Spec: MUS-SPEC-19-1308A (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1308a)
test('a secret file is written to a 0600 temp file in the same folder, fsynced, then renamed; the final path is never opened', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-private-')); t.after(() => rm(dir, {recursive: true, force: true}));
  openUmask(t);
  const target = join(dir, 'secret.key'), calls: string[] = [];
  let temp = '';
  writePrivateFileAtomic(target, 'new-secret\n', {fs: {
    openSync: ((path: fs.PathLike, flags: fs.OpenMode, m?: fs.Mode) => { temp = String(path); calls.push(`open ${flags} ${Number(m).toString(8)}`); return fs.openSync(path, flags, m); }) as typeof fs.openSync,
    writeSync: ((...args: Parameters<typeof fs.writeSync>) => { calls.push('write'); return (fs.writeSync as (...a: unknown[]) => number)(...args); }) as typeof fs.writeSync,
    fsyncSync: (fd: number) => { calls.push('fsync'); fs.fsyncSync(fd); },
    closeSync: (fd: number) => { calls.push('close'); fs.closeSync(fd); },
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      calls.push('rename');
      assert.equal(String(to), target);
      if (posix) assert.equal(mode(String(from)), 0o600, 'the temp file is already private before it takes the final name');
      assert.equal(fs.readFileSync(from, 'utf8'), 'new-secret\n', 'the temp file holds the whole value before the rename');
      fs.renameSync(from, to);
    },
  }});
  assert.notEqual(temp, target, 'the final path is never opened for writing');
  assert.equal(dirname(temp), dir, 'the temp file is in the same folder, so the rename cannot cross filesystems');
  assert.deepEqual(calls, ['open wx 600', 'write', 'fsync', 'close', 'rename']);
  assert.equal(fs.readFileSync(target, 'utf8'), 'new-secret\n');
  if (posix) assert.equal(mode(target), 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['secret.key'], 'no temp file is left behind');
});

// Spec: MUS-SPEC-19-1308B (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1308b)
test('a crash between writing the temp file and the rename leaves the old secret file intact', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-private-')); t.after(() => rm(dir, {recursive: true, force: true}));
  const target = join(dir, 'secrets.json');
  writePrivateFileAtomic(target, '{"old":true}');
  let sawTemp = false;
  assert.throws(() => writePrivateFileAtomic(target, '{"new":true}', {fs: {
    renameSync: (from: fs.PathLike) => {
      // The moment a crash could hit: the new value is fully on disk under the temp name and the target is untouched.
      assert.equal(fs.readFileSync(from, 'utf8'), '{"new":true}');
      assert.equal(fs.readFileSync(target, 'utf8'), '{"old":true}');
      sawTemp = true;
      throw Object.assign(new Error('simulated crash before rename'), {code: 'EIO'});
    },
  }}), /simulated crash before rename/);
  assert.ok(sawTemp);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"old":true}', 'the old file is still whole');
  if (posix) assert.equal(mode(target), 0o600);
  assert.deepEqual(fs.readdirSync(dir), ['secrets.json'], 'the failed temp file is cleaned up');
});

// Spec: MUS-SPEC-19-1308C (docs/spec/clauses/19-security-and-redaction.md#mus-spec-19-1308c)
test('the desktop key store saves secrets.json as 0600 with no temp file left, even over an older world-readable file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'muster-private-')); t.after(() => rm(dir, {recursive: true, force: true}));
  openUmask(t);
  const box = {isEncryptionAvailable: () => true, encryptString: (text: string) => Buffer.from(`enc:${text}`), decryptString: (data: Buffer) => data.toString().slice(4)};
  const file = join(dir, 'secrets.json');
  fs.writeFileSync(file, '{"version":1,"secrets":{}}', {mode: 0o644});
  const store = new SecretStore(dir, () => box); t.after(() => store.close());
  store.set('custom_a', 'sk-live-ABC');
  if (posix) assert.equal(mode(file), 0o600, 'the saved store is private');
  assert.deepEqual(fs.readdirSync(dir), ['secrets.json']);
  const reopened = new SecretStore(dir, () => box); t.after(() => reopened.close());
  assert.equal(reopened.get('custom_a'), 'sk-live-ABC');
});
