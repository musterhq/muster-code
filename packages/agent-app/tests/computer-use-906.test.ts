/** #906: computer use that stays out of the way. Every test starts the shipped dist/main/computer-mcp.cjs over stdio, as
 *  agents do. The person, the lock screen, other Spaces and a dying helper are played by the stand-in
 *  helper (tests/fixtures/computer-use/fake-helper.mjs) against the real take-control lease of the computer domain;
 *  what the native helper does to an app is checked with the shipped helper against a fixture app the test opens. */
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {BrowserBridge} from '../src/main/agent-tools/browser-bridge.ts';
import {computerRunOptions, createComputerDomain} from '../src/runtime/domains/computer.ts';
import type {DomainContext} from '../src/runtime/domains/types.ts';
import type {AgentEvent} from '../src/shared/protocol.ts';

const root = path.join(import.meta.dirname, '..');
const server = path.join(root, 'dist', 'main', 'computer-mcp.cjs');
const helper = path.join(root, 'dist', 'main', 'muster-computer');
const fakeHelper = path.join(root, 'tests', 'fixtures', 'computer-use', 'fake-helper.mjs');
const required = process.env.MUSTER_REQUIRE_COMPUTER_E2E === '1';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const FIXTURE_LINES = ['[1] Window "Fixture" actions=Raise', '  [2] TextArea "Notes" focused', '  [3] Button "Add one"', '  [4] StaticText value="Count 0"', '[5] MenuBarItem "Fixture"'];

type Result = {content: Array<{type: string; text?: string; data?: string}>; isError?: boolean};
type Row = {id?: number; method?: string; params?: Record<string, unknown>; result?: any};
const textOf = (result: Result) => result.content.filter(row => row.type === 'text').map(row => row.text).join('\n');
const number = (state: string, pattern: RegExp) => Number(state.split('\n').find(line => pattern.test(line))?.match(/\[(\d+)\]/)?.[1] ?? NaN);

/** The shipped server over stdio with the given helper binary; notifications (progress) are kept in `notes`. */
function mcp(binary: string, env: Record<string, string> = {}) {
  assert.ok(fs.existsSync(server), 'dist/main/computer-mcp.cjs is built');
  const child = spawn(process.execPath, [server, binary], {stdio: ['pipe', 'pipe', 'inherit'], env: {...process.env, ...env}});
  const waiting = new Map<number, (row: Row) => void>(), notes: Row[] = [];
  readline.createInterface({input: child.stdout}).on('line', line => { const row = JSON.parse(line) as Row; if (row.id === undefined || row.id === null) { notes.push(row); return; } waiting.get(row.id)?.(row); waiting.delete(row.id); });
  const exited = new Promise(resolve => child.once('exit', resolve));
  let next = 0;
  const send = (method: string, params: Record<string, unknown> = {}) => new Promise<Row>(resolve => { const id = ++next; waiting.set(id, resolve); child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n'); });
  const call = async (name: string, args: Record<string, unknown> = {}, meta?: Record<string, unknown>) => (await send('tools/call', {name, arguments: args, ...(meta ? {_meta: meta} : {})})).result as Result;
  return {send, call, notes, close: async () => { child.stdin.end(); await exited; }};
}

/** The stand-in helper's control file and request log. */
function fake(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-906-fake-'));
  const controlFile = path.join(dir, 'control.json'), logFile = path.join(dir, 'requests.jsonl');
  const control = (value: Record<string, unknown>) => fs.writeFileSync(controlFile, JSON.stringify(value));
  control({});
  const log = () => fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as {cmd: string; args: Record<string, unknown>; pid: number; refused?: boolean}) : [];
  /** Requests the helper carried out (one refused by the lock screen did nothing). */
  const count = (cmd: string) => log().filter(row => row.cmd === cmd && !row.refused).length;
  t.after(() => fs.rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}));
  return {control, log, count, env: {FAKE_HELPER_CONTROL: controlFile, FAKE_HELPER_LOG: logFile, MUSTER_COMPUTER_POLL_MS: '100'}};
}

/** The real computer domain with its lease endpoint started, and the server environment an agent chat's turn options
 *  give muster_computer. `control` is what the picture-in-picture's Take control and Hand back invoke. */
async function lease(t: test.TestContext, chatId: string) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-906-lease-'));
  const events: AgentEvent[] = [];
  const context = {dataDir, emit: (event: AgentEvent) => events.push(event), hooks: {addRunOptionsContributor: () => () => undefined}} as unknown as DomainContext;
  const domain = createComputerDomain(context) as ReturnType<typeof createComputerDomain> & {leaseEndpoint: {ensure(): Promise<string>}};
  const endpoint = await domain.leaseEndpoint.ensure();
  const launcher = path.join(dataDir, 'muster-computer-mcp');
  fs.writeFileSync(launcher, '#!/bin/sh\n');
  const options = computerRunOptions({id: chatId, mode: 'agent', permissionMode: 'workspace'}, undefined, launcher, undefined, endpoint)!;
  const prefix = 'mcp_servers.muster_computer.env.';
  const env = Object.fromEntries(Object.entries(options.configOverrides ?? {}).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), String(value)]));
  const control = (owner: 'agent' | 'user') => domain.handlers['computer.control']!({chatId, owner});
  /** The whole lease, as the runtime's `computer.lease` answers it (what Muster's main process hands the browser bridge). */
  const read = (id = chatId) => domain.handlers['computer.lease']!({chatId: id}) as {owner: 'agent' | 'user'; reason?: 'input'};
  const owner = () => read().owner;
  const owners = () => events.flatMap(event => event.type === 'computerControl' && event.chatId === chatId ? [event.owner] : []);
  t.after(async () => { await domain.dispose?.(); fs.rmSync(dataDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
  return {env, control, read, owner, owners};
}

/** The lease endpoint as anything running as this user can reach it: the file the turn options name holds its address
 *  and token. */
function endpointOf(file: string) {
  const {url, token} = JSON.parse(fs.readFileSync(file, 'utf8')) as {url: string; token: string};
  return async (route: 'lease' | 'control', body: Record<string, unknown>) => {
    const response = await fetch(url + route, {method: 'POST', headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'}, body: JSON.stringify(body)});
    return {status: response.status, body: await response.json() as Record<string, unknown>};
  };
}

// Spec: MUS-SPEC-14-906B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906b)
test('MUS-SPEC-14-906B: while the person has control nothing acts, reads still answer, and Hand back resumes from a fresh read', {timeout: 60_000}, async t => {
  const desk = fake(t), person = await lease(t, 'chat-906b');
  assert.ok(person.env.MUSTER_COMPUTER_ENDPOINT, 'the turn options hand the server the lease endpoint');
  const client = mcp(fakeHelper, {...person.env, ...desk.env}); t.after(client.close);
  await client.send('initialize', {});
  assert.match(textOf(await client.call('get_app_state', {app: 'Fixture'})), /\[3\] Button "Add one"/);

  person.control('user');
  const paused = client.call('click', {app: 'Fixture', element: 3});
  await sleep(700);
  const during = await client.call('get_app_state', {app: 'Fixture'});
  assert.ok(!during.isError, textOf(during));
  assert.match(textOf(during), /person has control/i, 'a read during the takeover says who has control');
  assert.match(textOf(await client.call('list_apps')), /Fixture/);
  assert.equal(desk.count('click'), 0, 'nothing clicks while the person has control');

  const readsBefore = desk.count('state');
  person.control('agent');
  const resumed = await paused, said = textOf(resumed);
  assert.ok(!resumed.isError, said);
  assert.match(said, /Control is back with Muster/);
  assert.match(said, /click was not done/i, 'the paused click is not replayed with numbers from before the pause');
  assert.match(said, /\[2\] TextArea "Notes"/); assert.match(said, /\[3\] Button "Add one"/, 'the answer is the full tree, not a list of changes');
  assert.ok(desk.count('state') > readsBefore, 'the app was read again after Hand back');
  assert.equal(desk.count('click'), 0);

  const done = await client.call('click', {app: 'Fixture', element: 3});
  assert.ok(!done.isError, textOf(done));
  assert.match(textOf(done), /^Done \(press\)/);
  assert.equal(desk.count('click'), 1, 'the next click acts exactly once');
});

// Spec: MUS-SPEC-14-906C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906c)
test('MUS-SPEC-14-906C: when the person keeps control past the limit the step answers that they still have control and does nothing', {timeout: 60_000}, async t => {
  const desk = fake(t), person = await lease(t, 'chat-906c');
  const client = mcp(fakeHelper, {...person.env, ...desk.env, MUSTER_COMPUTER_WAIT_MS: '1200', MUSTER_COMPUTER_IDLE_MS: '200'}); t.after(client.close);
  await client.send('initialize', {});
  person.control('user');
  const started = Date.now();
  const result = await client.call('click', {app: 'Fixture', element: 3});
  const said = textOf(result);
  assert.ok(result.isError, said);
  assert.match(said, /still has control/i);
  assert.match(said, /get_app_state/); assert.match(said, /hand(s|ed)? (it )?back/i);
  assert.ok(Date.now() - started < 6000, `answered after ${Date.now() - started} ms`);
  assert.equal(desk.count('click'), 0, 'nothing acted');
  assert.equal(person.owner(), 'user', 'a manual Take control is never handed back by the idle rule');
});

// Spec: MUS-SPEC-14-906D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906d)
test('MUS-SPEC-14-906D: the person\'s own input in the driven app pauses the session as theirs and a short idle hands it back', {timeout: 60_000}, async t => {
  const desk = fake(t), person = await lease(t, 'chat-906d');
  const client = mcp(fakeHelper, {...person.env, ...desk.env, MUSTER_COMPUTER_IDLE_MS: '800'}); t.after(client.close);
  await client.send('initialize', {});
  await client.call('get_app_state', {app: 'Fixture'});

  desk.control({human: {app: 'Other', at: Date.now()}});
  const elsewhere = await client.call('click', {app: 'Fixture', element: 3});
  assert.ok(!elsewhere.isError, textOf(elsewhere));
  assert.equal(desk.count('click'), 1, 'input in another app pauses nothing');
  assert.deepEqual(person.owners(), []);

  desk.control({human: {app: 'Fixture', at: Date.now()}});
  const started = Date.now();
  const paused = client.call('click', {app: 'Fixture', element: 3});
  const until = Date.now() + 1500;
  while (Date.now() < until) { await sleep(250); desk.control({human: {app: 'Fixture', at: Date.now()}}); }
  assert.equal(person.owner(), 'user', 'the person\'s own click in the driven app makes the session theirs');
  assert.deepEqual(person.owners(), ['user'], 'the picture-in-picture is told, so it shows Hand back');
  assert.equal(desk.count('click'), 1, 'nothing clicks while the person is using the app');

  const resumed = await paused, said = textOf(resumed);
  assert.ok(Date.now() - started >= 2000, 'it waits until the person has stopped for the idle time');
  assert.ok(!resumed.isError, said);
  assert.match(said, /stopped using Fixture/);
  assert.match(said, /click was not done/i);
  assert.match(said, /\[3\] Button "Add one"/, 'the next answer is a fresh full read');
  assert.equal(person.owner(), 'agent', 'the idle hands the session back with no typing');
  assert.deepEqual(person.owners(), ['user', 'agent']);
  assert.equal(desk.count('click'), 1);
});

// Spec: MUS-SPEC-14-906E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906e)
test('MUS-SPEC-14-906E: a window on another Space keeps the run going with a screenshot, the menu bar and a calm note', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, desk.env); t.after(client.close);
  await client.send('initialize', {});
  desk.control({windows: 0, offSpaceWindows: 1});
  const away = await client.call('get_app_state', {app: 'Fixture'}), said = textOf(away);
  assert.ok(!away.isError, said);
  assert.match(said, /on another Space/);
  assert.match(said, /MenuBarItem "Fixture"/, 'the menu bar still reads');
  assert.ok(away.content.some(row => row.type === 'image'), 'a screenshot comes with it');
  const key = await client.call('press_key', {app: 'Fixture', keys: 'cmd+s'});
  assert.ok(!key.isError, textOf(key));
  assert.equal(desk.count('press_key'), 1);

  desk.control({});
  const back = textOf(await client.call('get_app_state', {app: 'Fixture'}));
  assert.match(back, /\[3\] Button "Add one"/); assert.match(back, /\[2\] TextArea "Notes"/);
  assert.ok(!/Changes since/.test(back), 'the first read after the window is back is the full tree');
});

// Spec: MUS-SPEC-14-906H (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906h)
test('MUS-SPEC-14-906H: a helper that stops is restarted, a read is retried once, and an action is never sent twice', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, desk.env); t.after(client.close);
  await client.send('initialize', {});

  desk.control({dieOn: {cmd: 'state'}});
  const read = await client.call('get_app_state', {app: 'Fixture'});
  assert.ok(!read.isError, textOf(read));
  assert.match(textOf(read), /Button "Add one"/);
  const reads = desk.log().filter(row => row.cmd === 'state');
  assert.equal(reads.length, 2, 'the read was retried once');
  assert.notEqual(reads[0]!.pid, reads[1]!.pid, 'on a new helper');

  desk.control({dieOn: {cmd: 'click'}});
  const clicked = await client.call('click', {app: 'Fixture', element: 3}), said = textOf(clicked);
  assert.ok(clicked.isError, said);
  assert.match(said, /helper restarted/i); assert.match(said, /get_app_state/);
  assert.equal(desk.count('click'), 1);
  const after = textOf(await client.call('get_app_state', {app: 'Fixture'}));
  assert.match(after, /\[3\] Button "Add one"/); assert.ok(!/Changes since/.test(after), 'the read after a restart is the full tree');
  assert.equal(desk.count('click'), 1, 'the click was never sent again');

  desk.control({exitAfter: {cmd: 'state'}});
  await client.call('get_app_state', {app: 'Fixture'});
  await sleep(300);
  const again = await client.call('click', {app: 'Fixture', element: 3});
  assert.ok(!again.isError, textOf(again));
  assert.equal(desk.count('click'), 2, 'a helper that stopped between calls is started again and the click goes through once');
});

// Spec: MUS-SPEC-14-906I (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906i)
test('MUS-SPEC-14-906I: a locked screen holds the step with "Waiting for the screen to unlock" and carries on after unlock', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, {...desk.env, MUSTER_COMPUTER_LOCK_WAIT_MS: '4000'}); t.after(client.close);
  await client.send('initialize', {});
  await client.call('get_app_state', {app: 'Fixture'});
  desk.control({locked: true});
  const held = client.call('click', {app: 'Fixture', element: 3}, {progressToken: 'p906'});
  const deadline = Date.now() + 3000;
  const waiting = () => client.notes.some(row => row.method === 'notifications/progress' && row.params?.progressToken === 'p906' && /Waiting for the screen to unlock/.test(String(row.params?.message)));
  while (!waiting() && Date.now() < deadline) await sleep(50);
  assert.ok(waiting(), 'the step reports that it waits for the screen to unlock');
  assert.equal(desk.count('click'), 0);
  desk.control({});
  const done = await held, said = textOf(done);
  assert.ok(!done.isError, said);
  assert.match(said, /^Done \(press\)/);
  assert.match(said, /\[2\] TextArea "Notes"/, 'after the lock the answer is the full tree');
  assert.equal(desk.count('click'), 1, 'the click happened once, after unlock');

  const short = mcp(fakeHelper, {...desk.env, MUSTER_COMPUTER_LOCK_WAIT_MS: '800'}); t.after(short.close);
  await short.send('initialize', {});
  desk.control({locked: true});
  const late = await short.call('click', {app: 'Fixture', element: 3}), lateSaid = textOf(late);
  assert.match(lateSaid, /still waiting for the screen to unlock/i);
  assert.match(lateSaid, /call .*again/i);
  assert.equal(desk.count('click'), 1, 'no click while the screen stayed locked');
});

// Spec: MUS-SPEC-14-906J (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906j)
test('MUS-SPEC-14-906J: get_app_state answers with only the changes since the last read unless the full tree is asked for', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, desk.env); t.after(client.close);
  await client.send('initialize', {});
  const first = textOf(await client.call('get_app_state', {app: 'Fixture'}));
  assert.match(first, /\[3\] Button "Add one"/); assert.match(first, /Count 0/);
  desk.control({lines: FIXTURE_LINES.map(line => line.replace('Count 0', 'Count 1'))});
  const second = textOf(await client.call('get_app_state', {app: 'Fixture'}));
  assert.match(second, /Changes since state 1/);
  assert.match(second, /\[4\] StaticText value="Count 1"/);
  assert.ok(!/Button "Add one"/.test(second), 'unchanged lines are not repeated');
  assert.match(textOf(await client.call('get_app_state', {app: 'Fixture'})), /No change since state 2/);
  const full = textOf(await client.call('get_app_state', {app: 'Fixture', full: true}));
  assert.match(full, /\[3\] Button "Add one"/); assert.match(full, /Count 1/); assert.ok(!/Changes since/.test(full));
});

// Spec: MUS-SPEC-14-906K (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906k)
test('MUS-SPEC-14-906K: paste, select_text and drag are offered to agent chats and hidden and refused in read-only chats', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, {...desk.env, MUSTER_COMPUTER_READ_ONLY: '0'}); t.after(client.close);
  const init = await client.send('initialize', {});
  assert.match(String(init.result.instructions), /paste/);
  const tools = (await client.send('tools/list')).result.tools as Array<{name: string; inputSchema: {properties: Record<string, unknown>}}>;
  for (const name of ['paste', 'select_text', 'drag']) assert.ok(tools.some(tool => tool.name === name), `${name} is offered`);
  assert.ok(tools.find(tool => tool.name === 'scroll')!.inputSchema.properties.pages, 'scroll takes pages');
  await client.call('get_app_state', {app: 'Fixture'});
  for (const [name, args] of [
    ['paste', {app: 'Fixture', element: 2, html: '<b>Hi</b> there', text: 'Hi there'}],
    ['select_text', {app: 'Fixture', element: 2, text: 'Hi', selection: 'cursor_after'}],
    ['drag', {app: 'Fixture', from_x: 10, from_y: 20, to_x: 200, to_y: 20}],
    ['scroll', {app: 'Fixture', element: 2, direction: 'down', pages: 2}],
  ] as const) {
    const result = await client.call(name, args);
    assert.ok(!result.isError, `${name}: ${textOf(result)}`);
    const sent = desk.log().filter(row => row.cmd === name).at(-1);
    for (const [key, value] of Object.entries(args)) assert.deepEqual(sent?.args[key], value, `${name} passes ${key}`);
  }

  const quiet = fake(t);
  const readOnly = mcp(fakeHelper, {...quiet.env, MUSTER_COMPUTER_READ_ONLY: '1'}); t.after(readOnly.close);
  await readOnly.send('initialize', {});
  const offered = ((await readOnly.send('tools/list')).result.tools as Array<{name: string}>).map(tool => tool.name);
  for (const name of ['paste', 'select_text', 'drag', 'click', 'type_text']) assert.ok(!offered.includes(name), `${name} is hidden in a read-only chat`);
  for (const name of ['paste', 'select_text', 'drag']) {
    const refused = await readOnly.call(name, {app: 'Fixture', element: 2, text: 'x', from_x: 1, from_y: 1, to_x: 2, to_y: 2});
    assert.ok(refused.isError); assert.match(textOf(refused), /read-only/);
  }
  assert.equal(quiet.log().filter(row => ['paste', 'select_text', 'drag'].includes(row.cmd)).length, 0, 'nothing reached the helper');
});

// Spec: MUS-SPEC-14-906O (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906o)
test('MUS-SPEC-14-906O: the lease endpoint never ends a Take control the person pressed and ends an automatic pause only when asked to', {timeout: 30_000}, async t => {
  const chatId = 'chat-906o', person = await lease(t, chatId);
  const post = endpointOf(person.env.MUSTER_COMPUTER_ENDPOINT!);

  person.control('user');
  const bare = await post('control', {chatId, owner: 'agent'});
  assert.equal(bare.status, 403, JSON.stringify(bare.body));
  assert.deepEqual(person.read(), {owner: 'user'}, 'owner agent alone does not end a Take control the person pressed');
  const onlyIfAuto = await post('control', {chatId, owner: 'agent', onlyIfAuto: true});
  assert.equal(onlyIfAuto.status, 200);
  assert.deepEqual(onlyIfAuto.body, {owner: 'user'}, 'the idle hand-back answers the unchanged lease');
  assert.deepEqual(person.read(), {owner: 'user'}, 'owner agent with onlyIfAuto does not end it either');
  assert.deepEqual(person.owners(), ['user'], 'nothing told the picture-in-picture that the agent has control');

  person.control('agent');
  assert.deepEqual(person.read(), {owner: 'agent'}, 'Hand back in Muster still gives control back');

  assert.deepEqual((await post('control', {chatId, owner: 'user', reason: 'input'})).body, {owner: 'user', reason: 'input'});
  assert.equal((await post('control', {chatId, owner: 'agent'})).status, 403, 'an automatic pause too ends only through onlyIfAuto');
  assert.deepEqual(person.read(), {owner: 'user', reason: 'input'});
  const ended = await post('control', {chatId, owner: 'agent', onlyIfAuto: true});
  assert.equal(ended.status, 200);
  assert.deepEqual(ended.body, {owner: 'agent'}, 'the idle hand-back ends an automatic pause');
  assert.deepEqual(person.owners(), ['user', 'agent', 'user', 'agent']);
});

// Spec: MUS-SPEC-14-906P (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906p)
test('MUS-SPEC-14-906P: a pause for the person\'s own input leaves the in-app browser working and a Take control they pressed stops it', {timeout: 30_000}, async t => {
  const chatId = 'chat-906p', person = await lease(t, chatId);
  const post = endpointOf(person.env.MUSTER_COMPUTER_ENDPOINT!);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-906-bridge-'));
  // As Muster's main process wires it: the browser bridge reads the chat's lease from the runtime's computer.lease.
  const bridge = new BrowserBridge({dir, browser: {hasTab: () => false} as never, execPath: '/usr/bin/env', script: '/x/browser-mcp.cjs', emit() {},
    lease: async id => person.read(id), snapshot: async () => ({chats: [{id: chatId, mode: 'agent', permissionMode: 'full'}], folders: [], projects: [], version: 1}) as never});
  t.after(() => { bridge.dispose(); fs.rmSync(dir, {recursive: true, force: true}); });
  const browse = async () => { const result = await bridge.call(chatId, 'preview_close', {}); return {isError: result.isError === true, text: textOf(result as Result)}; };

  assert.deepEqual((await post('control', {chatId, owner: 'user', reason: 'input'})).body, {owner: 'user', reason: 'input'});
  const paused = await browse();
  assert.ok(!paused.isError, paused.text);
  assert.doesNotMatch(paused.text, /taken control/, 'the person clicking in a desktop app does not stop the chat\'s browser');
  assert.equal(paused.text, 'No preview is open.');

  person.control('agent');
  person.control('user');
  const held = await browse();
  assert.ok(held.isError, held.text);
  assert.match(held.text, /The user has taken control of the browser/);
});

// --- The shipped helper against a real app -------------------------------------------------------------------------

const FIXTURE_ID = 'dev.themuster.fixture.cu906';
let fixtureDir: string | undefined;
after(() => { if (fixtureDir) fs.rmSync(fixtureDir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200}); });
const quitFixture = async () => {
  try { execFileSync('osascript', ['-e', `quit app id "${FIXTURE_ID}"`], {stdio: 'ignore'}); } catch {}
  for (let i = 0; i < 30; i++) { try { execFileSync('pgrep', ['-f', `${fixtureDir}/`], {stdio: 'ignore'}); } catch { return; } await sleep(100); }
};
/** Builds the fixture app once per run and quits it after each test; undefined when this machine cannot run the desktop workflow. */
function fixtureApp(t: test.TestContext): string | undefined {
  if (process.platform !== 'darwin') { t.skip('macOS only'); return undefined; }
  assert.ok(fs.existsSync(server), 'dist/main/computer-mcp.cjs is built');
  assert.ok(fs.existsSync(helper), 'dist/main/muster-computer is built');
  const probe = execFileSync(helper, {input: '{"id":1,"cmd":"permissions"}\n', env: {...process.env, MUSTER_COMPUTER_CURSOR: '0'}}).toString();
  if (!JSON.parse(probe).result.accessibility) { if (required) assert.fail('Accessibility is off for this terminal'); t.skip('Accessibility is not granted to this runner'); return undefined; }
  if (!fixtureDir) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muster-cu906-')), bundle = path.join(dir, 'MusterFixture.app');
    fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), {recursive: true});
    fs.writeFileSync(path.join(bundle, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${FIXTURE_ID}</string><key>CFBundleExecutable</key><string>MusterFixture</string><key>CFBundleName</key><string>MusterFixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
    execFileSync('swiftc', ['-O', '-o', path.join(bundle, 'Contents', 'MacOS', 'MusterFixture'), path.join(root, 'tests', 'fixtures', 'computer-use', 'fixture-app.swift')]);
    fixtureDir = dir;
  }
  t.after(quitFixture);
  return path.join(fixtureDir, 'MusterFixture.app');
}
/** The shipped helper on its own, for what the server does not expose (its pointer report). */
function rawHelper(t: test.TestContext, env: Record<string, string> = {}) {
  const child = spawn(helper, [], {stdio: ['pipe', 'pipe', 'inherit'], env: {...process.env, ...env}});
  const waiting = new Map<number, (row: {ok: boolean; result?: any; error?: string}) => void>();
  readline.createInterface({input: child.stdout}).on('line', line => { const row = JSON.parse(line); waiting.get(row.id)?.(row); waiting.delete(row.id); });
  const exited = new Promise(resolve => child.once('exit', resolve));
  let next = 0;
  const call = (cmd: string, args: Record<string, unknown> = {}) => new Promise<{ok: boolean; result?: any; error?: string}>(resolve => { const id = ++next; waiting.set(id, resolve); child.stdin.write(JSON.stringify({id, cmd, args}) + '\n'); });
  t.after(async () => { child.stdin.end(); await exited; });
  return call;
}
const QUIET = {MUSTER_COMPUTER_CURSOR: '0'};
/** The fixture window's frame (accessibility points, top-left origin) and a point in its content, given in AppKit content
 *  coordinates (bottom-left origin, 420×520) as fixture-app.swift lays it out. */
const contentPoint = (frame: number[], x: number, y: number) => ({x: frame[0]! + x, y: frame[1]! + frame[3]! - y});

// Spec: MUS-SPEC-14-906A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906a)
test('MUS-SPEC-14-906A: a step runs straight away with no window outline or glide, and the pointer can be turned off', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const call = rawHelper(t);
  const state = await call('state', {app});
  assert.ok(state.ok, String(state.error));
  const frame = state.result.windows[0].frame as number[];
  const times: number[] = [];
  for (let i = 0; i < 8; i++) {
    const at = contentPoint(frame, i % 2 ? 60 : 360, 120);
    const started = performance.now();
    const clicked = await call('click', {app, x: at.x, y: at.y});
    times.push(performance.now() - started);
    assert.ok(clicked.ok, String(clicked.error));
  }
  const median = [...times].sort((a, b) => a - b)[4]!;
  // No glide and no outline are asserted exactly below; the time only shows a step is not held back. A shared CI Mac runs
  // the same click at 74–157 ms (median 127), so it gets a wider bound than a developer machine.
  const limit = process.env.CI ? 250 : 120;
  assert.ok(median < limit, `a click took ${median.toFixed(0)} ms (median of ${times.map(ms => ms.toFixed(0)).join(', ')}; limit ${limit} ms)`);
  const pointer = (await call('cursor_debug')).result;
  assert.equal(pointer.glideMs, 0, 'no glide before the action');
  assert.equal(pointer.outline, false, 'no window outline');
  const off = rawHelper(t, QUIET);
  assert.equal((await off('cursor_debug')).result.enabled, false, 'MUSTER_COMPUTER_CURSOR=0 turns the pointer off');
});

// Spec: MUS-SPEC-14-906F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906f)
test('MUS-SPEC-14-906F: an element replaced by a re-render keeps its number and is found again instead of gone', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const first = textOf(await client.call('get_app_state', {app}));
  const button = number(first, /Button "Add one"/), count = number(first, /StaticText value="Count 0"/), rebuild = number(first, /Button "Rebuild"/);
  assert.ok(button && count && rebuild, first);
  const rebuilt = await client.call('click', {app, element: rebuild});
  assert.ok(!rebuilt.isError, textOf(rebuilt));
  const clicked = await client.call('click', {app, element: button}), said = textOf(clicked);
  assert.ok(!clicked.isError, said);
  assert.ok(!/is gone/.test(said));
  assert.match(said, /Count 1/, 'the old number pressed the new button');
  const full = textOf(await client.call('get_app_state', {app, full: true}));
  assert.equal(number(full, /Button "Add one"/), button, 'the button keeps its number');
  assert.equal(number(full, /StaticText value="Count 1"/), count, 'the label keeps its number');
});

// Spec: MUS-SPEC-14-906G (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906g)
test('MUS-SPEC-14-906G: type_text checks the field changed, falls back to key events, and never reports text that did not arrive', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const first = textOf(await client.call('get_app_state', {app}));
  const notes = number(first, /TextArea "Notes"/), web = number(first, /"Web field"/), frozen = number(first, /"Frozen"/);
  assert.ok(notes && web && frozen, first);

  const typed = await client.call('type_text', {app, element: notes, text: 'one two'});
  assert.ok(!typed.isError, textOf(typed));
  assert.match(textOf(await client.call('get_app_state', {app, full: true})), /TextArea "Notes" value="one two"/, 'the text arrived once');

  const keyed = await client.call('type_text', {app, element: web, text: 'from keys'});
  assert.ok(!keyed.isError, textOf(keyed));
  assert.match(textOf(await client.call('get_app_state', {app, full: true})), /"Web field" value="from keys"/, 'a field that ignores accessibility text gets key events');

  const refused = await client.call('type_text', {app, element: frozen, text: 'nope'}), said = textOf(refused);
  assert.ok(refused.isError, said);
  assert.match(said, /Nothing was typed/);
  assert.ok(!/^Done/.test(said));
});

// Spec: MUS-SPEC-14-906L (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906l)
test('MUS-SPEC-14-906L: select_text selects a phrase or puts the caret beside it so the next typing replaces or extends it', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const notes = number(textOf(await client.call('get_app_state', {app})), /TextArea "Notes"/);
  const value = async () => /TextArea "Notes" value="([^"]*)"/.exec(textOf(await client.call('get_app_state', {app, full: true})))?.[1];
  const ok = (result: Result) => { assert.ok(!result.isError, textOf(result)); };

  ok(await client.call('set_value', {app, element: notes, value: 'hello world'}));
  ok(await client.call('select_text', {app, element: notes, text: 'world'}));
  ok(await client.call('type_text', {app, text: 'there'}));
  assert.equal(await value(), 'hello there');
  ok(await client.call('select_text', {app, element: notes, text: 'there', selection: 'cursor_after'}));
  ok(await client.call('type_text', {app, text: '!'}));
  assert.equal(await value(), 'hello there!');
  ok(await client.call('select_text', {app, element: notes, text: 'hello', selection: 'cursor_before'}));
  ok(await client.call('type_text', {app, text: '>> '}));
  assert.equal(await value(), '>> hello there!');

  ok(await client.call('set_value', {app, element: notes, value: 'a b a'}));
  const ambiguous = await client.call('select_text', {app, element: notes, text: 'a'});
  assert.ok(ambiguous.isError); assert.match(textOf(ambiguous), /appears 2 times/);
  ok(await client.call('select_text', {app, element: notes, text: 'a', suffix: ' b'}));
  ok(await client.call('type_text', {app, text: 'A'}));
  assert.equal(await value(), 'A b a');
});

// Spec: MUS-SPEC-14-906M (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906m)
test('MUS-SPEC-14-906M: drag moves a slider and scroll by pages moves a long log', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const first = textOf(await client.call('get_app_state', {app}));
  const box = /"Muster Fixture" x=(-?\d+) y=(-?\d+) w=(\d+) h=(\d+)/.exec(first);
  assert.ok(box, `the full read gives the window's frame:\n${first}`);
  const frame = box.slice(1).map(Number);
  const from = contentPoint(frame, 30, 302), to = contentPoint(frame, 398, 302);
  // The fixture logs the mouse events that reach it next to its bundle; a drag that does nothing shows them.
  const eventLog = path.join(path.dirname(app), 'events.log');
  const reached = () => { try { return fs.readFileSync(eventLog, 'utf8').trim().split('\n').slice(-60).join('\n'); } catch { return '(no log)'; } };
  const dragged = await client.call('drag', {app, from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y});
  assert.ok(!dragged.isError, textOf(dragged));
  // Where macOS lets a slider's tracking see posted events the drag moves it (drag); where tracking reads the real
  // button, which posted events leave up, the helper sets the slider's value through accessibility (value).
  const how = /^Done \((drag|value)\)/.exec(textOf(dragged))?.[1];
  assert.ok(how, `the drag says how it moved the slider: ${textOf(dragged)}`);
  t.diagnostic(`906M drag went by ${how}`);
  const level = Number(/Slider "Level" value="([\d.]+)"/.exec(textOf(await client.call('get_app_state', {app, full: true})))?.[1]);
  if (!(level > 80)) {
    const raw = await rawHelper(t, QUIET)('drag', {app, from_x: from.x, from_y: from.y, to_x: to.x, to_y: to.y});
    assert.fail(`the slider moved to ${level}. Window frame ${frame.join(',')}, drag ${JSON.stringify(from)} to ${JSON.stringify(to)}; the helper's own drag answered ${JSON.stringify(raw)}; events that reached the app:\n${reached()}`);
  }

  const logLines = number(first, /TextArea "Log lines"/);
  const scrollBar = (state: string) => { const lines = state.split('\n'), at = lines.findIndex(line => /ScrollArea "Log"/.test(line)); return Number(/value="([\d.]+)"/.exec(lines.slice(at).find(line => /ScrollBar/.test(line)) ?? '')?.[1]); };
  assert.equal(scrollBar(first), 0);
  const scrolled = await client.call('scroll', {app, element: logLines, direction: 'down', pages: 2});
  assert.ok(!scrolled.isError, textOf(scrolled));
  // A scroll area with a scroll bar is scrolled through that bar: a posted scroll wheel doesn't reach the app everywhere.
  assert.match(textOf(scrolled), /^Done \(value\)/, `the scroll went through the log's scroll bar; events that reached the app:\n${reached()}`);
  const after = textOf(await client.call('get_app_state', {app, full: true}));
  assert.ok(scrollBar(after) > 0, `the log moved down (scroll bar at ${scrollBar(after)}; scroll answered ${textOf(scrolled)}); events that reached the app:\n${reached()}`);
});

// Spec: MUS-SPEC-14-1232A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1232a)
test('MUS-SPEC-14-1232A: a background drag that needs the window in front answers with a refusal, never Done', {timeout: 60_000}, async t => {
  const desk = fake(t);
  const client = mcp(fakeHelper, desk.env); t.after(client.close);
  await client.send('initialize', {});
  await client.call('get_app_state', {app: 'Board'});
  desk.control({needsForeground: true});
  const reads = desk.count('state'), drag = {app: 'Board', from_x: 410, from_y: 300, to_x: 900, to_y: 320};
  const refused = await client.call('drag', drag), said = textOf(refused);
  assert.equal(refused.isError, true, said);
  assert.doesNotMatch(said, /\bDone\b/, 'a drag that could not reach the window is never reported as done');
  assert.match(said, /^Couldn't drag: Board's window is behind other windows/, said);
  assert.match(said, /Nothing was moved \(needs_foreground\)/);
  assert.match(said, /Don't bring Board forward yourself/, 'the agent never steals focus, in Full access too');
  assert.equal(desk.count('state'), reads, 'the app is not read as if the drag had happened');

  // Once the person has brought the window forward, the same drag goes through.
  desk.control({});
  const again = await client.call('drag', drag);
  assert.ok(!again.isError, textOf(again));
  assert.match(textOf(again), /^Done \(drag\)/);
});

// Spec: MUS-SPEC-14-1232B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1232b)
test('MUS-SPEC-14-1232B: the helper posts nothing for a drag where the app has no window in front and answers needs_foreground', {timeout: 120_000}, async t => {
  const app = fixtureApp(t); if (!app) return;
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const first = textOf(await client.call('get_app_state', {app, full: true}));
  const box = /"Muster Fixture" x=(-?\d+) y=(-?\d+) w=(\d+) h=(\d+)/.exec(first);
  assert.ok(box, `the full read gives the window's frame:\n${first}`);
  const [x, y, w] = box.slice(1).map(Number) as [number, number, number];
  const eventLog = path.join(path.dirname(app), 'events.log');
  const mouseEvents = () => { try { return fs.readFileSync(eventLog, 'utf8').split('\n').filter(line => / window=\d+ at=/.test(line)).length; } catch { return 0; } };
  const before = mouseEvents();
  // Right of the fixture's only window: no window of the app is under the drag, so it cannot reach the app in the background.
  const refused = await client.call('drag', {app, from_x: x + w + 60, from_y: y + 60, to_x: x + w + 220, to_y: y + 60});
  const said = textOf(refused);
  assert.equal(refused.isError, true, said);
  assert.match(said, /^Couldn't drag: MusterFixture has no window where the drag starts/, said);
  await sleep(300);
  assert.equal(mouseEvents(), before, 'no mouse event was posted to the app');
});

/** Every clipboard item with every type's bytes, through AppKit (JavaScript for Automation). */
const clipboard = (restore?: string): string => execFileSync('osascript', ['-l', 'JavaScript', '-e', restore === undefined
  ? 'ObjC.import("AppKit"); const pb = $.NSPasteboard.generalPasteboard; const items = ObjC.unwrap(pb.pasteboardItems) || []; JSON.stringify(items.map(item => ObjC.unwrap(item.types).map(type => { const data = item.dataForType(type); return [ObjC.unwrap(type), data.isNil() ? "" : ObjC.unwrap(data.base64EncodedStringWithOptions(0))]; })))'
  : `ObjC.import("AppKit"); const pb = $.NSPasteboard.generalPasteboard; pb.clearContents; const items = ${restore}.map(types => { const item = $.NSPasteboardItem.alloc.init; for (const [type, data] of types) item.setDataForType($.NSData.alloc.initWithBase64EncodedStringOptions(data, 0), type); return item; }); pb.writeObjects($(items)); "ok"`]).toString().trim();

// Spec: MUS-SPEC-14-906N (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-906n)
test('MUS-SPEC-14-906N: paste puts formatted text into the field and puts the person\'s clipboard back', {timeout: 120_000}, async t => {
  if (process.env.MUSTER_COMPUTER_PASTE_E2E !== '1') { t.skip('uses the real clipboard: set MUSTER_COMPUTER_PASTE_E2E=1 on a computer nobody is using'); return; }
  const app = fixtureApp(t); if (!app) return;
  const saved = clipboard();
  t.after(() => { if (clipboard() !== saved) clipboard(saved); });
  const client = mcp(helper, QUIET); t.after(client.close);
  await client.send('initialize', {});
  const notes = number(textOf(await client.call('get_app_state', {app})), /TextArea "Notes"/);
  const pasted = await client.call('paste', {app, element: notes, html: '<p><b>Bold</b> words</p>', text: 'Bold words'});
  assert.ok(!pasted.isError, textOf(pasted));
  assert.match(textOf(await client.call('get_app_state', {app, full: true})), /TextArea "Notes" value="[^"]*Bold words/);
  // Compared as a yes/no so a failure never prints the person's clipboard.
  assert.ok(clipboard() === saved, 'the person\'s clipboard is back as it was');
});
