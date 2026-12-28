import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registerHooks} from 'node:module';
import {mkdtemp, mkdir, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {BrowserWindow, OpenDialogOptions} from 'electron';

// Spec: MUS-SPEC-15-1162U (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162u)
test('Choose only one permitted skill or plugin Markdown file and refuse unsafe selections without exposing paths', async t => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'private-skill-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const stub = 'data:text/javascript,export const dialog={}';
  const hook = registerHooks({resolve(name, context, next) {
    return name === 'electron' ? {url: stub, shortCircuit: true} : next(name, context);
  }});
  t.after(() => hook.deregister());
  const {dialog} = await import(stub);
  const {choosePersonalSkill} = await import('./personal-skill.ts');
  const win = {isDestroyed: () => false} as BrowserWindow;
  const folder = join(root, 'private-plugin');
  await mkdir(folder);
  const selected = join(folder, 'SKILL.md');
  const body = '# Review\nCheck résumé totals. ✓\n```sh\nexit 1\n```';
  await writeFile(selected, body);
  let picked = [selected], canceled = false, dialogs = 0;
  dialog.showOpenDialog = async (parent: BrowserWindow, options: OpenDialogOptions) => {
    dialogs++;
    assert.equal(parent, win);
    assert.ok(options.properties?.includes('openFile'));
    assert.ok(!options.properties?.includes('multiSelections') && !options.properties?.includes('openDirectory'));
    assert.deepEqual(options.filters?.[0].extensions, ['md']);
    return {canceled, filePaths: picked};
  };
  const allowed = async () => true;
  const choose = (permitted = allowed) => choosePersonalSkill(win, 'skill', permitted);
  const deny = async (read: Promise<unknown>) => assert.rejects(read, (error: Error) => {
    assert.ok(error.message.length > 10);
    assert.doesNotMatch(error.message, /private-plugin|private-skill-test|private diagnostic|secretvalue|ENOENT|ELOOP/);
    return true;
  });
  await deny(choose(async () => false));
  assert.equal(dialogs, 0);
  assert.deepEqual(await choose(), {name: 'SKILL.md', content: body});
  assert.deepEqual(await choosePersonalSkill(win, 'plugin', allowed), {name: 'SKILL.md', content: body});
  canceled = true;
  assert.equal(await choose(), null);
  canceled = false;
  for (const revokeAt of [2,3]) {
    let checks = 0;
    await deny(choose(async () => ++checks < revokeAt));
    assert.equal(checks, revokeAt);
  }
  await deny(choose(async () => {throw Error('private diagnostic');}));
  await deny(choose(() => {throw Error('private diagnostic');}));
  picked = [selected, selected];
  await deny(choose());
  for (const name of ['missing.md', 'instructions.js', '.env.md', 'misleading\u202e.md']) {
    picked = [join(folder, name)];
    if (name !== 'missing.md') await writeFile(picked[0], 'Valid text');
    await deny(choose());
  }
  if (process.platform !== 'win32') {
    const link = join(root, 'linked.md');
    await symlink(selected, link);
    picked = [link];
    await deny(choose());
    await symlink(folder, join(root, 'alias'));
    picked = [join(root, 'alias', 'SKILL.md')];
    await deny(choose());
  }
  picked = [selected];
  for (const unsafe of ['  ', 'A\0B', Buffer.from([0xc3,0x28]), 'a'.repeat(3501), ' '.repeat(49153),
    'api_key=secretvalue', 'https://me:secretvalue@example.test', '-----BEGIN PRIVATE KEY-----\nsecretvalue']) {
    await writeFile(selected, unsafe);
    await deny(choose());
  }
  const boundary = '猫'.repeat(3500);
  await writeFile(selected, boundary);
  assert.equal((await choose())?.content, boundary);
  dialog.showOpenDialog = async () => { throw Error('private diagnostic: '+selected); };
  await deny(choose());
  dialog.showOpenDialog = () => { throw Error('private diagnostic: '+selected); };
  await deny(choose());
});
