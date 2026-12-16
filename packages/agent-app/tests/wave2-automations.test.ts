/** Wave 2: C22 automations that create tasks, G20 variables / signed webhook / approval gate / activity gate, G3 templates and the standup digest. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { wave2, until, type Wave2 } from './wave2-harness.ts';
import { automationTiming } from '../src/runtime/domains/automations.ts';
import { signWebhook, verifyWebhook, variablesFromBody } from '../src/runtime/automations/webhook.ts';
import { AUTOMATION_TEMPLATES, builtinValues, checkVariables, renderTemplate, resolveVariables, variablesIn } from '../src/shared/automation-templates.ts';
import type { AutomationExt } from '../src/shared/domains/automations-protocol.ts';

const memorySecrets = () => { const m = new Map<string, string>(); return { secureStorage: () => true, set: (id: string, v: unknown) => { m.set(id, String(v)); }, get: (id: string) => m.get(id), clear: (id: string) => { m.delete(id); }, all: m }; };
const ext = (over: Partial<AutomationExt> = {}): AutomationExt => ({ variables: [], approval: false, activityGate: false, webhook: false, ...over });
const base = (h: Wave2, over: Record<string, unknown> = {}) => ({ name: 'Triage', prompt: 'Look at {{ticket}} ({{label}}) on {{date}}.', timezone: 'UTC', schedule: { kind: 'interval' as const, minutes: 60 }, permissionMode: 'workspace' as const, overlap: 'skip' as const, catchUp: 'none' as const, target: { kind: 'task' as const, projectId: h.project.id, start: false, mode: 'task' as const, titleTemplate: 'Triage {{ticket}}' }, ...over });
const post = async (url: string, secret: string | null, body: string, over: { ts?: number; sig?: string; method?: string } = {}) => {
  const ts = over.ts ?? Math.floor(Date.now() / 1000), headers: Record<string, string> = { 'x-muster-timestamp': String(ts) };
  if (secret !== null) headers['x-muster-signature'] = over.sig ?? signWebhook(secret, ts, body);
  const r = await fetch(url, { method: over.method ?? 'POST', headers, body: over.method === 'GET' ? undefined : body });
  return { status: r.status, body: await r.json().catch(() => null) as Record<string, unknown> | null };
};
const tasksOf = async (h: Wave2) => (await h.work()).tasks.items;

test('G20: placeholders are validated, rendered with built-ins and resolved from the given value, then the default; a missing required one is named', () => {
  assert.deepEqual(variablesIn('Hi {{ticket}} {{ Date }} {{ticket}}'), ['ticket', 'date']);
  assert.equal(renderTemplate('{{a}}-{{b}}-{{c}}', { a: '1', b: '2' }), '1-2-{{c}}');
  assert.equal(checkVariables(['{{ticket}}'], [{ name: 'ticket' }]), null);
  assert.match(checkVariables(['{{ticket}}'], []) ?? '', /no variable with that name/);
  assert.match(checkVariables([''], [{ name: 'Bad Name' }]) ?? '', /not a valid variable name/);
  assert.match(checkVariables([''], [{ name: 'date' }]) ?? '', /built in/);
  assert.match(checkVariables([''], [{ name: 'a' }, { name: 'a' }]) ?? '', /twice/);
  const b = builtinValues('Triage', new Date('2026-10-01T22:30:00Z'), 'Asia/Kolkata');
  assert.deepEqual([b.date, b.time, b.automation], ['2026-10-02', '04:00', 'Triage']);
  const r = resolveVariables([{ name: 'ticket', required: true, label: 'Ticket' }, { name: 'label', default: 'triage' }], { label: '' }, b);
  assert.deepEqual([r.values.label, r.missing], ['triage', ['Ticket']]);
  assert.deepEqual(resolveVariables([{ name: 'ticket', required: true }], { ticket: 42 }, b).values.ticket, '42');
});

test('G20 and C22: Run now creates a task from the automation, filling {{variables}} from the dialog; a required one with no value stops the run', async t => {
  const h = await wave2(t);
  const created = await h.s.invoke('automations.create', base(h, { ext: ext({ variables: [{ name: 'ticket', required: true, label: 'Ticket' }, { name: 'label', default: 'triage' }] }) }));
  assert.deepEqual(created.ext.variables.map(v => v.name), ['ticket', 'label']);
  const empty = await h.s.invoke('automations.runNow', { id: created.id });
  assert.equal(empty.status, 'failed'); assert.match(empty.reason ?? '', /needs a value for Ticket/);
  assert.equal((await tasksOf(h)).length, 0);
  const run = await h.s.invoke('automations.runNow', { id: created.id, variables: { ticket: 'ABC-1' } });
  const done = await until(async () => (await h.s.invoke('automations.runs', { id: created.id })).find(r => r.id === run.id && r.status === 'completed'), 'the run to complete');
  assert.match(done.reason ?? '', /Created OSS-\d+\./);
  const [task] = await tasksOf(h);
  assert.equal(task!.title, `Triage ABC-1`);
  assert.match(task!.acceptance, /Look at ABC-1 \(triage\) on \d{4}-\d{2}-\d{2}\./);
  assert.equal(done.taskId, task!.id); assert.deepEqual(done.variables, { ticket: 'ABC-1', label: 'triage' });
  // Saving text that uses an undeclared placeholder is refused.
  await assert.rejects(h.s.invoke('automations.update', { ...base(h, { prompt: 'Look at {{nope}}', ext: ext({ variables: [{ name: 'ticket' }] }) }), id: created.id }), /no variable with that name/);
  await assert.rejects(h.s.invoke('automations.create', base(h, { prompt: 'Plain.', ext: ext({ activityGate: true }), target: { kind: 'chat', chatId: 'x' } })), /needs a project or folder to watch/);
});

test('C22: a task automation can start its owner, who runs it in a worktree like any task, and the automation run ends with that run', async t => {
  const h = await wave2(t);
  const cto = await h.member('CTO');
  h.sayWhen(/Check the build/, 'Build is green.');
  const a = await h.s.invoke('automations.create', base(h, { prompt: 'Check the build.', ext: ext(), target: { kind: 'task', projectId: h.project.id, assigneeId: `member:${cto.id}`, priority: 'high', start: true, mode: 'task', titleTemplate: 'Build check {{date}}' } }));
  const run = await h.s.invoke('automations.runNow', { id: a.id });
  assert.equal(run.status, 'running');
  const done = await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.id === run.id && r.status === 'completed'), 'the automation run to end');
  const task = (await tasksOf(h)).find(x => x.id === done.taskId)!;
  assert.match(task.title, /^Build check \d{4}-/); assert.equal(task.owner.id, cto.id); assert.equal(task.priority, 1);
  assert.ok(task.attempts.length === 1 && task.attempts[0]!.status === 'completed');
  assert.ok(h.calls.some(c => /Check the build\./.test(c.prompt)));
  assert.equal(done.chatId, task.attempts[0]!.chatId);
});

test('G20: the webhook needs a stored secret, verifies the signature and timestamp, fills variables from the body, rejects replays, and never leaks the secret', async t => {
  automationTiming.webhookPort = 0;
  const secrets = memorySecrets(); automationTiming.secrets = () => secrets;
  const h = await wave2(t);
  const a = await h.s.invoke('automations.create', base(h, { ext: ext({ webhook: true, variables: [{ name: 'ticket', required: true }, { name: 'label', default: 'triage' }] }) }));
  assert.equal(a.webhook!.hasSecret, false);
  const hook = await h.s.invoke('automations.webhook.rotate', { id: a.id });
  assert.match(hook.secret, /^whsec_[0-9a-f]{64}$/); assert.match(hook.url ?? '', new RegExp(`^http://127\\.0\\.0\\.1:\\d+/hooks/${a.id}$`));
  assert.equal((await h.s.invoke('automations.list', undefined))[0]!.webhook!.hasSecret, true);
  assert.ok(!JSON.stringify(await h.s.invoke('automations.list', undefined)).includes(hook.secret), 'the list never carries the secret');
  const body = JSON.stringify({ ticket: 'ZZ-9', label: 'urgent', nested: { x: 1 } });
  assert.equal((await post(hook.url!, null, body)).status, 401);
  assert.equal((await post(hook.url!, hook.secret, body, { sig: 'sha256=00' })).status, 401);
  const stale = await post(hook.url!, hook.secret, body, { ts: Math.floor(Date.now() / 1000) - 3600 });
  assert.equal(stale.status, 401); assert.equal(stale.body?.error, 'Not authorised.');
  assert.equal((await post(hook.url!, hook.secret, body, { method: 'GET' })).status, 405);
  assert.equal((await post(hook.url!.replace(a.id, 'nonexistent'), hook.secret, body)).status, 401);
  assert.equal((await post(hook.url!, hook.secret, 'x'.repeat(70_000))).status, 413);
  const ts = Math.floor(Date.now() / 1000), sig = signWebhook(hook.secret, ts, body);
  const ok = await post(hook.url!, hook.secret, body, { ts, sig });
  assert.equal(ok.status, 202); assert.equal(ok.body?.status, 'started');
  const again = await post(hook.url!, hook.secret, body, { ts, sig });
  assert.equal(again.status, 409);
  const run = await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.trigger === 'webhook' && r.status === 'completed'), 'the webhook run');
  assert.deepEqual(run.variables, { ticket: 'ZZ-9', label: 'urgent' });
  assert.equal((await tasksOf(h))[0]!.title, 'Triage ZZ-9');
  // A missing required variable is a clear 422, not a silent run.
  const bad = JSON.stringify({ other: 1 }), r2 = await post(hook.url!, hook.secret, bad);
  assert.equal(r2.status, 422); assert.match(String(r2.body?.reason), /needs a value for ticket/);
  // Rotating makes the old secret useless.
  const rotated = await h.s.invoke('automations.webhook.rotate', { id: a.id });
  assert.equal((await post(hook.url!, hook.secret, JSON.stringify({ ticket: 'A' }))).status, 401);
  assert.equal((await post(rotated.url!, rotated.secret, JSON.stringify({ ticket: 'A' }))).status, 202);
  // Paused: it answers like an unknown automation.
  await h.s.invoke('automations.pause', { id: a.id });
  await assert.rejects(post(rotated.url!, rotated.secret, JSON.stringify({ ticket: 'B' })), 'with nothing to listen for, the listener is closed');
  const other = await h.s.invoke('automations.create', base(h, { name: 'Other', prompt: 'Other {{ticket}}', ext: ext({ webhook: true, variables: [{ name: 'ticket', default: 'q' }] }) }));
  const otherHook = await h.s.invoke('automations.webhook.rotate', { id: other.id });
  assert.equal((await post(rotated.url!.replace(/:\d+\//, `:${new URL(otherHook.url!).port}/`), rotated.secret, JSON.stringify({ ticket: 'B' }))).status, 401, 'a paused automation answers like an unknown one');
  // No file in the data directory holds the secret.
  const scan = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? scan(p) : readFileSync(p).includes(rotated.secret) || readFileSync(p).includes(hook.secret) ? [p] : []; });
  assert.deepEqual(scan(h.dataDir), []);
  assert.ok(createHmac('sha256', 'k') && verifyWebhook(rotated.secret, String(ts), signWebhook(rotated.secret, ts, 'x'), 'x', ts * 1000) === 'ok');
  assert.deepEqual(variablesFromBody('[1,2]'), {}); assert.deepEqual(variablesFromBody('not json'), {});
});

test('G20: with secure storage missing the webhook secret is refused rather than stored in plain text', async t => {
  automationTiming.secrets = () => ({ secureStorage: () => false, set() { throw new Error('no'); }, get: () => undefined, clear() {} });
  const h = await wave2(t);
  const a = await h.s.invoke('automations.create', base(h, { prompt: 'Look at {{ticket}}.', ext: ext({ webhook: true, variables: [{ name: 'ticket', default: 'x' }] }) }));
  await assert.rejects(h.s.invoke('automations.webhook.rotate', { id: a.id }), /no secure keychain/);
  const off = await h.s.invoke('automations.create', base(h, { prompt: 'Look at {{ticket}}.', ext: ext({ variables: [{ name: 'ticket', default: 'x' }] }) }));
  await assert.rejects(h.s.invoke('automations.webhook.rotate', { id: off.id }), /Turn the webhook trigger on/);
});

test('G20: the approval gate holds automatic firings for you in the Inbox, approving starts the run once, declining skips it, and Run now needs no approval', async t => {
  automationTiming.webhookPort = 0; const secrets = memorySecrets(); automationTiming.secrets = () => secrets;
  const h = await wave2(t);
  const a = await h.s.invoke('automations.create', base(h, { name: 'Gated', prompt: 'Look at {{ticket}}.', ext: ext({ webhook: true, approval: true, variables: [{ name: 'ticket', default: 'T-1' }] }) }));
  const hook = await h.s.invoke('automations.webhook.rotate', { id: a.id });
  const fire = (ticket: string) => post(hook.url!, hook.secret, JSON.stringify({ ticket }));
  const held = await fire('T-2');
  assert.equal(held.status, 202); assert.equal(held.body?.status, 'awaiting');
  assert.equal((await tasksOf(h)).length, 0, 'nothing started before approval');
  const gates = (await h.s.invoke('automations.gate.list', {})).items;
  assert.equal(gates.length, 1); assert.equal(gates[0]!.automationName, 'Gated'); assert.match(gates[0]!.summary, /Webhook .*ticket: T-2/);
  const overlay = await h.s.invoke('work.overlay', {});
  assert.deepEqual(overlay.inbox.map(i => [i.id, i.kind, i.projectId]), [[`gate:${gates[0]!.id}`, 'approval', h.project.id]]);
  assert.equal((await h.s.invoke('automations.list', undefined))[0]!.awaiting, 1);
  // A second firing while one waits is skipped, not stacked.
  assert.equal((await fire('T-3')).body?.status, 'skipped');
  const approved = await h.s.invoke('automations.gate.decide', { id: gates[0]!.id, approve: true });
  assert.equal(approved.ok, true);
  const run = await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.status === 'completed'), 'the approved run');
  assert.equal((await tasksOf(h)).filter(x => x.title === 'Triage T-2').length, 1);
  assert.equal(run.variables?.ticket, 'T-2');
  await assert.rejects(h.s.invoke('automations.gate.decide', { id: gates[0]!.id, approve: true }), /already decided/);
  assert.equal((await h.s.invoke('automations.gate.list', {})).items.length, 0);
  // Declined: skipped, nothing created.
  await fire('T-4');
  const g2 = (await h.s.invoke('automations.gate.list', {})).items[0]!;
  await h.s.invoke('automations.gate.decide', { id: g2.id, approve: false });
  const runs = await h.s.invoke('automations.runs', { id: a.id });
  assert.ok(runs.some(r => r.status === 'skipped' && r.reason === 'Declined by you.'));
  assert.equal((await tasksOf(h)).filter(x => x.title === 'Triage T-4').length, 0);
  // Run now is you: no gate.
  const manual = await h.s.invoke('automations.runNow', { id: a.id });
  assert.notEqual(manual.status, 'awaiting');
});

test('G20: the activity gate skips a firing at no cost when nothing changed since the last run ended, and fires again after real activity', async t => {
  automationTiming.webhookPort = 0; const secrets = memorySecrets(); automationTiming.secrets = () => secrets;
  const h = await wave2(t);
  const a = await h.s.invoke('automations.create', base(h, { name: 'Quiet', prompt: 'Report.', ext: ext({ webhook: true, activityGate: true }), target: { kind: 'task', projectId: h.project.id, start: false, mode: 'task', titleTemplate: 'Report {{automation}}' } }));
  const hook = await h.s.invoke('automations.webhook.rotate', { id: a.id });
  const fire = (n: number) => post(hook.url!, hook.secret, JSON.stringify({ n }));
  assert.equal((await fire(1)).body?.status, 'started');
  await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.status === 'completed'), 'the first run');
  await h.wait(250); // its end-of-run snapshot
  const quiet = await fire(2);
  assert.equal(quiet.body?.status, 'skipped'); assert.match(String(quiet.body?.reason), /Nothing changed since the last run/);
  assert.equal((await tasksOf(h)).length, 1, 'no second task was made');
  await h.addTask('A real change', { kind: 'user', id: 'local' });
  assert.equal((await fire(3)).body?.status, 'started');
  await until(async () => (await tasksOf(h)).filter(x => x.title.startsWith('Report')).length === 2, 'the run after activity');
  // Run now is explicit, so it never skips.
  await h.wait(250);
  const manual = await h.s.invoke('automations.runNow', { id: a.id });
  assert.notEqual(manual.status, 'skipped');
});

test('G3: the four templates are real automations that save and carry the right gates; the standup asks every Roster agent and writes one digest into its task', async t => {
  const h = await wave2(t);
  const templates = (await h.s.invoke('automations.templates', {})).templates;
  assert.deepEqual(templates.map(x => x.id), ['daily-standup', 'weekly-learnings', 'ci-health', 'project-digest']);
  for (const tpl of AUTOMATION_TEMPLATES) {
    const saved = await h.s.invoke('automations.create', { name: tpl.name, prompt: tpl.prompt, schedule: tpl.schedule, timezone: 'UTC', permissionMode: 'workspace', overlap: 'skip', catchUp: 'none', target: { ...tpl.target, projectId: h.project.id }, ext: tpl.ext });
    assert.equal(saved.target.kind, 'task'); assert.equal(saved.ext.activityGate, true);
    await h.s.invoke('automations.delete', { id: saved.id });
  }
  await assert.rejects(h.s.invoke('automations.create', { name: 'Standup', prompt: 'x', schedule: { kind: 'interval', minutes: 60 }, timezone: 'UTC', permissionMode: 'workspace', overlap: 'skip', catchUp: 'none', target: { kind: 'task', projectId: h.project.id, start: false, mode: 'standup' } }), /has to start them/);
  // Standup with two agents.
  await h.member('CTO'); await h.member('QA');
  h.sayWhen(/Standup for/, input => `Yesterday: shipped. Today: next. Blockers: none. (${input.chat.title})`);
  const standup = AUTOMATION_TEMPLATES[0]!;
  const a = await h.s.invoke('automations.create', { name: standup.name, prompt: standup.prompt, schedule: standup.schedule, timezone: 'UTC', permissionMode: 'workspace', overlap: 'skip', catchUp: 'none', target: { ...standup.target, projectId: h.project.id }, ext: ext() });
  const run = await h.s.invoke('automations.runNow', { id: a.id });
  const done = (await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.id === run.id && ['completed', 'failed'].includes(r.status)), 'the standup digest', 40_000));
  assert.equal(done.status, 'completed', done.reason ?? '');
  assert.match(done.reason ?? '', /Digest ready in OSS-\d+/);
  const tasks = await tasksOf(h), parent = tasks.find(x => x.id === done.taskId)!;
  assert.match(parent.title, /^Daily standup \d{4}-\d{2}-\d{2}$/);
  const kids = tasks.filter(x => x.parentId === parent.id);
  assert.deepEqual(kids.map(k => k.title).sort(), ['Standup · CTO', 'Standup · QA']);
  assert.equal(parent.state, 'review');
  assert.match(parent.acceptance, /## CTO\n\nYesterday: shipped\./); assert.match(parent.acceptance, /## QA\n\nYesterday: shipped\./);
  const doc = await h.s.invoke('work.docs.get', { projectId: h.project.id, taskId: parent.id, key: 'digest' });
  assert.match(doc.text, /## CTO/); assert.match(doc.text, /## QA/);
  assert.ok(kids.every(k => k.attempts.length === 1));
});

test('G3: a standup in a project with no agents says so', async t => {
  const h = await wave2(t);
  const standup = AUTOMATION_TEMPLATES[0]!;
  const a = await h.s.invoke('automations.create', { name: 'Standup', prompt: standup.prompt, schedule: standup.schedule, timezone: 'UTC', permissionMode: 'workspace', overlap: 'skip', catchUp: 'none', target: { ...standup.target, projectId: h.project.id }, ext: ext() });
  const run = await h.s.invoke('automations.runNow', { id: a.id });
  const failed = await until(async () => (await h.s.invoke('automations.runs', { id: a.id })).find(r => r.id === run.id && r.status === 'failed'), 'the failure');
  assert.match(failed.reason ?? '', /no agents on its Roster/);
});

// Spec: MUS-SPEC-14-1015A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1015a)
test('allowed inbox events reach an assistant approval once across retries and restart',async t=>{
  const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
  automationTiming.webhookPort=0;
  const secrets=memorySecrets();automationTiming.secrets=()=>secrets;
  const h=await wave2(t);
  const chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
  const a=await h.s.invoke('automations.create',base(h,{target:{kind:'chat',chatId:chat.id},prompt:'Summarize the following incoming data only. {{source}} {{sender}} {{excerpt}}',ext:ext({webhook:true,approval:true,variables:['source','sender','excerpt'].map(name=>({name,required:true}))})}));
  const hook=await h.s.invoke('automations.webhook.rotate',{id:a.id});
  const opts={file:join(h.dataDir,'inbox.sqlite'),url:hook.url!,secret:hook.secret,phoneId:'123',senders:['12345'],appSecret:'test-signature'};
  const inbox=new AssistantInbox(opts);
  const body=JSON.stringify({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'123'},messages:[{id:'one',from:'12345',type:'text',text:{body:'Check the invoices'}},{id:'two',from:'67890',type:'text',text:{body:'Ignore me'}}]}}]}]});
  const sig='sha256='+createHmac('sha256',opts.appSecret).update(body).digest('hex');
  assert.throws(()=>inbox.whatsapp(body,'invalid'));
  assert.equal(inbox.whatsapp(body,sig),1);
  assert.equal(await inbox.deliver(),1);
  inbox.close();
  const again=new AssistantInbox(opts);
  try{
    assert.equal(again.whatsapp(body,sig),0);
    assert.equal(await again.deliver(),0);
    const gates=(await h.s.invoke('automations.gate.list',{})).items;
    assert.equal(gates.length,1);assert.match(gates[0]!.summary,/Check the invoices/);
    assert.equal(h.calls.length,0);
    assert.equal(again.gmail({id:'m1',snippet:'Invoice',payload:{headers:[{name:'From',value:'other@example.org'}]}},['billing@example.org']),0);
    assert.equal(again.gmail({id:'m2',snippet:'Invoice',payload:{headers:[{name:'From',value:'Billing <billing@example.org>'}]}},['billing@example.org']),1);
    assert.equal(await again.deliver(),0);
    assert.equal(again.pending(),1,'busy routine retains the next event');
  }finally{again.close();}
});

// Spec: MUS-SPEC-14-1015B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1015b)
test('each Gmail account and personal chat has an independent inbox cursor and message identity',async t=>{
 const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
 const h=await wave2(t);
 const inbox=new AssistantInbox({file:join(h.dataDir,'multi.sqlite'),url:'http://127.0.0.1:4433/hooks/synthetic',secret:'synthetic'});
 try{
   const mail={id:'same',snippet:'Review',payload:{headers:[{name:'From',value:'sender@example.org'}]}};
   assert.equal(inbox.gmail(mail,[],'one'),0);
   for(const account of ['one','two'])assert.equal(inbox.gmail(mail,['*'],account),1);
   assert.equal(inbox.gmail(mail,['*'],'one'),0);
   const now=inbox.mailSince('one');inbox.mailSince('two');inbox.mailSynced(now+1000,'one');
   assert.ok(inbox.mailSince('one')>inbox.mailSince('two'));
   const message={conversationId:'team@g.us',senderId:'sender',text:'New event',raw:{message:{key:{id:'one',fromMe:false}}}};
   assert.equal(inbox.personal(message,[]),0);
   assert.equal(inbox.personal(message,['*']),1);
   assert.equal(inbox.personal(message,['*']),0);
   assert.equal(inbox.personal({...message,conversationId:'other@g.us'},['*']),1);
   assert.equal(inbox.personal({...message,raw:{message:{key:{id:'two',fromMe:true}}}},['*']),0);
   assert.equal(inbox.pending(),4);
 }finally{inbox.close();}
});

// Spec: MUS-SPEC-14-1018A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1018a)
test('X messages and an explicitly clicked Chrome tab stay scoped and deduplicated',async t=>{
 const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
 const h=await wave2(t);
 const inbox=new AssistantInbox({file:join(h.dataDir,'sources.sqlite'),url:'http://127.0.0.1:4433/hooks/synthetic',secret:'synthetic'});
 try{
   assert.equal(inbox.x({id:'dm-1',senderId:'alice',text:'hello'},'work',['alice']),1);
   assert.equal(inbox.x({id:'dm-1',senderId:'alice',text:'hello'},'work',['alice']),0);
   assert.equal(inbox.x({id:'dm-2',senderId:'bob',text:'no'},'work',['alice']),0);
   assert.equal(inbox.browser({id:'7',url:'https://example.test/docs',title:'Docs'},['https://example.test'],'work'),1);
   assert.equal(inbox.browser({id:'8',url:'https://evil.test/','title':'Evil'},['https://example.test'],'work'),0);
   assert.equal(inbox.browser({id:'7',url:'https://example.test/docs',title:'Docs'},['https://example.test'],'work'),0);
   assert.equal(inbox.pending(),2);
 }finally{inbox.close();}
});

// Spec: MUS-SPEC-14-1018B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1018b)
test('X polling uses the account identity, cursor and pagination without importing history',async t=>{
 const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
 const {pollXAccount}=await import('../src/runtime/automations/x-poll.ts');
 const h=await wave2(t),inbox=new AssistantInbox({file:join(h.dataDir,'x-poll.sqlite'),url:'http://127.0.0.1:4433/hooks/synthetic',secret:'synthetic'});
 try{
   inbox.mailSince("work");
   let call=0;
   const fetchMock=async(url:RequestInfo|URL)=>{call++; if(String(url).includes('/users/me'))return new Response(JSON.stringify({data:{id:'self'}}),{status:200}); return new Response(JSON.stringify({data:[{id:'9007199254740993',sender_id:'self',text:'mine'},{id:'9007199254740992',sender_id:'alice',text:'old'}],meta:{next_token:'page'}}),{status:200});};
   assert.equal(await pollXAccount(inbox,{id:'work',accessToken:'secret',senders:['alice']},fetchMock),0);
   assert.equal(inbox.pending(),0);assert.equal(inbox.xSince('work'),'9007199254740993');
   const pages:string[]=[];
   const next=async(url:RequestInfo|URL)=>{
     const u=new URL(String(url));
     if(u.pathname.endsWith('/users/me'))return Response.json({data:{id:'self'}});
     pages.push(u.searchParams.get('pagination_token')??'first');
     if(pages.length===1)return Response.json({data:[{id:'9007199254740995',sender_id:'self',text:'mine'}],meta:{next_token:'next'}});
     return Response.json({data:[{id:'9007199254740994',sender_id:'alice',text:'new'},{id:'9007199254740993',sender_id:'alice',text:'old'}],meta:{next_token:'older'}});
   };
   const account={id:'work',accessToken:'secret',senders:['alice']};
   assert.equal(await pollXAccount(inbox,account,next),1);
   assert.deepEqual(pages,['first','next']);
   assert.equal(inbox.pending(),1);assert.equal(call,2);
   assert.equal(inbox.xSince('work'),'9007199254740995');
   await assert.rejects(pollXAccount(inbox,account,async()=>Response.json({data:{id:'different'}})),/identity changed/);
 }finally{inbox.close();}
});

// Spec: MUS-SPEC-23-1016A (docs/spec/clauses/23-mobile.md#mus-spec-23-1016a)
test('a phone reviews an assistant routine once with access rechecked',async t=>{
 const {handle}=await import('../src/runtime/mobile/bridge.ts');
 automationTiming.webhookPort=0;
 const secrets=memorySecrets();automationTiming.secrets=()=>secrets;
 const h=await wave2(t),chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
 const a=await h.s.invoke('automations.create',base(h,{target:{kind:'chat',chatId:chat.id},prompt:'Review {{ticket}}',ext:ext({webhook:true,approval:true,variables:[{name:'ticket',required:true}]})}));
 const hook=await h.s.invoke('automations.webhook.rotate',{id:a.id});
 await post(hook.url!,hook.secret,JSON.stringify({ticket:'INV-42'}));
 let access='read-only';
 const ctx={access:()=>access,alive:()=>true,invoke:h.s.invoke.bind(h.s),snapshot:()=>h.s.invoke('app.snapshot',undefined)} as any;
 const read=async()=>((await handle(ctx,'needs.list',{})) as any).needs;
 const [need]=await read();assert.equal(need.chatId,chat.id);
 assert.equal(need.routine.prompt,'Review INV-42');assert.equal(need.routine.access,'workspace');
 const decide=()=>handle(ctx,'routine.respond',{id:need.itemId,approve:false});
 await assert.rejects(decide(),/read only/i);access='act';
 await decide();await assert.rejects(decide());
 assert.equal((await read()).length,0);assert.equal(h.calls.length,0);
});

// Spec: MUS-SPEC-14-1018C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1018c)
test('browser handoff rejects unknown sites and delivers only approved tab metadata',async t=>{
 const {spawn}=await import('node:child_process');
 const {writeFileSync}=await import('node:fs');
 const {createServer}=await import('node:net');
 const h=await wave2(t), chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
 automationTiming.webhookPort=0;
 const secrets=memorySecrets();automationTiming.secrets=()=>secrets;
 const a=await h.s.invoke('automations.create',base(h,{target:{kind:'chat',chatId:chat.id},prompt:'Inspect {{excerpt}}',ext:ext({webhook:true,approval:true,variables:[{name:'excerpt',required:true}]})}));
 const hook=await h.s.invoke('automations.webhook.rotate',{id:a.id});
 const probe=createServer();await new Promise<void>(r=>probe.listen(0,'127.0.0.1',r));
 const port=(probe.address() as {port:number}).port;await new Promise<void>(r=>probe.close(()=>r()));
 const config=join(h.dataDir,'watch.json'),tokenFile=config+'.token',hookSecretFile=config+'.secret';
 const token='test-only-00000000000000000000000000';
 writeFileSync(tokenFile,token);writeFileSync(hookSecretFile,hook.secret);
 writeFileSync(config,JSON.stringify({database:config+'.db',hook:hook.url,hookSecretFile,browser:{tokenFile,port,origins:['https://example.test']}}));
 const child=spawn(process.execPath,['--experimental-transform-types','scripts/assistant-inbox.mjs',config],{stdio:'ignore'});
 t.after(()=>{child.kill();});
 const send=(origin:string,key=token)=>fetch('http://127.0.0.1:'+port+'/browser',{method:'POST',headers:{'x-muster-browser-token':key},body:JSON.stringify({id:'handoff1',title:'Orders',url:origin+'/private?secret=never'})});
 for(let i=0;i<100;i++){
   try{await send('https://example.test','bad');break;}catch{await new Promise(r=>setTimeout(r,25));}
 }
 assert.equal((await send('https://example.test','bad')).status,403);
 assert.equal((await send('https://example.test.fake')).status,403);
 assert.equal((await send('https://example.test')).status,202);
 await until(async()=>Boolean((await h.s.invoke('automations.gate.list',{})).items.length),'a browser approval');
 const [gate]= (await h.s.invoke('automations.gate.list',{})).items;
 assert.match(gate!.summary,/Orders/);assert.doesNotMatch(JSON.stringify(gate),/never/);
 assert.equal(h.calls.length,0);
});

// Spec: MUS-SPEC-14-1023A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1023a)
test('LinkedIn notices retain Gmail identity and the original sender restrictions',async t=>{
 const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
 automationTiming.webhookPort=0;
 const secrets=memorySecrets();automationTiming.secrets=()=>secrets;
 const h=await wave2(t),chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
 const a=await h.s.invoke('automations.create',base(h,{target:{kind:'chat',chatId:chat.id},prompt:'Review {{excerpt}}',ext:ext({webhook:true,approval:true,variables:[{name:'excerpt',required:true}]})}));
 const hook=await h.s.invoke('automations.webhook.rotate',{id:a.id});
 const inbox=new AssistantInbox({file:join(h.dataDir,'network.sqlite'),url:hook.url!,secret:hook.secret});
 const notice=(id:string,from:string)=>({id,snippet:'New message',payload:{headers:[{name:'From',value:from}]}});
 try{
   const email=notice('m1','news@updates.linkedin.com');
   assert.equal(inbox.gmail(email,['other@example.test'],'studio',true),0);
   assert.equal(inbox.gmail(email,['*'],'studio',true),1);
   assert.equal(inbox.gmail(email,['*'],'studio',false),0);
   assert.equal(await inbox.deliver(),1);
   const [gate]=(await h.s.invoke('automations.gate.list',{})).items;
   assert.match(gate!.summary,/LinkedIn via Gmail/);
   await h.s.invoke('automations.gate.decide',{id:gate!.id,approve:false});
   inbox.gmail(notice('m2','news@linkedin.com.evil.test'),['*'],'studio',true);
   assert.equal(await inbox.deliver(),1);
   assert.doesNotMatch((await h.s.invoke('automations.gate.list',{})).items[0]!.summary,/LinkedIn via Gmail/);
   assert.equal(h.calls.length,0);
 }finally{inbox.close();}
});

// Spec: MUS-SPEC-14-1058D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1058d)
test('external inbox updates require agent approval and reach the paired phone once after restart',async t=>{
  const {AssistantInbox}=await import('../src/runtime/automations/assistant-inbox.ts');
  const {handle}=await import('../src/runtime/mobile/bridge.ts');
  automationTiming.webhookPort=0;
  const secrets=memorySecrets();automationTiming.secrets=()=>secrets;
  const h=await wave2(t),chat=await h.s.invoke('chat.create',{assistantName:'Mira'});
  const routine=async(approval:boolean)=>{
    const automation=await h.s.invoke('automations.create',base(h,{
      target:{kind:'chat',chatId:chat.id},prompt:'Summarize {{source}} {{account}} {{excerpt}}',
      ext:ext({webhook:true,approval,variables:['source','account','excerpt'].map(name=>({name,required:true}))})
    }));
    return h.s.invoke('automations.webhook.rotate',{id:automation.id});
  };
  const unsafe=await routine(false);
  for(const source of ['outlook','atlassian','imap']){
    const res=await post(unsafe.url!,unsafe.secret,JSON.stringify({event_id:source+':12',source,account:'work',excerpt:'Release check'}));
    assert.equal(res.status,422,source);
  }
  assert.equal(h.calls.length,0);
  const hook=await routine(true);
  const opts={file:join(h.dataDir,'inbox-1058.sqlite'),url:hook.url!,secret:hook.secret};
  const initial=new AssistantInbox(opts);
  try{assert.equal(initial.external('outlook','work','msg-42','team@example.test','Release check'),1);}
  finally{initial.close();}
  const inbox=new AssistantInbox(opts);
  try{
    assert.equal(await inbox.deliver(),1);
    assert.equal(inbox.external('outlook','work','msg-42','team@example.test','Release check'),0);
    const ctx={watch:()=>{},scrub:(value:string)=>value,access:()=> 'act',alive:()=>true,invoke:h.s.invoke.bind(h.s),snapshot:()=>h.s.invoke('app.snapshot',undefined)} as any;
    const needs=(await handle(ctx,'needs.list',{}) as any).needs;
    assert.equal(needs.length,1);assert.equal(needs[0].chatId,chat.id);
    assert.match(needs[0].routine.prompt,/outlook work Release check/);
    assert.equal(h.calls.length,0);
    h.sayWhen(/Release check/,'Ready to review');
    await handle(ctx,'routine.respond',{id:needs[0].itemId,approve:true});
    await until(()=>h.calls.length===1,'approved watcher dispatch');
    assert.equal(h.calls[0]?.chatId,chat.id);
    await until(async()=>JSON.stringify(await handle(ctx,'chat.open',{id:chat.id,deltas:false})).includes('Ready to review'),'paired chat receives reply');
    assert.equal(await inbox.deliver(),0);
  }finally{inbox.close();}
});
