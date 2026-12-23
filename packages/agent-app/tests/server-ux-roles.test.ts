/** Muster Server web UI: plain-words role reasons, refusal translation, the first-run checklist rules, the web-only palette
 *  command and the narrow-window start. The server stays the enforcer; these only explain it (see packages/server/tests/rbac-ux-refusals.test.ts). */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {roleGate, reasonFor, refusalText, roleName, type GuardedAction, type RoleView} from '../src/renderer/roleReasons.ts';
import {welcomeProgress, welcomeRole, welcomeSteps, type WelcomeFacts, type WelcomeSeen} from '../src/renderer/welcomeSteps.ts';
import {BridgeError} from '../src/renderer/bridge.ts';
import {COMMANDS, commandRows, type CommandContext} from '../src/renderer/commandPalette.ts';
import {installResponsiveNav} from '../src/renderer/responsiveNav.ts';

const view = (orgRole: RoleView['orgRole'], projectRole: RoleView['projectRole'] = null): RoleView => ({orgRole, projectRole});
const ACTIONS: GuardedAction[] = ['create-project', 'edit-project', 'add-ticket', 'comment', 'ticket-status', 'invite-people', 'manage-workers', 'add-folder'];

// Spec: MUS-SPEC-13-1295A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1295a)
test('every control a role cannot use says why in one plain sentence, and an allowed one says nothing', () => {
  const admin = view('admin'), member = view('member', 'editor'), viewer = view('viewer', 'viewer'), lead = view('member', 'owner');
  assert.equal(roleGate('create-project', member).allowed, true);
  assert.equal(roleGate('create-project', viewer).allowed, false);
  assert.match(roleGate('create-project', viewer).reason!, /Viewers can read .* cannot start projects/);
  assert.equal(roleGate('invite-people', admin).allowed, true);
  assert.match(roleGate('invite-people', member).reason!, /Only admins can invite people\. Ask an admin\./);
  assert.match(roleGate('manage-workers', member).reason!, /Only admins can set up workers/);
  assert.equal(roleGate('edit-project', lead).allowed, true);
  assert.equal(roleGate('edit-project', member).allowed, false, 'an editor does not own the project');
  assert.match(roleGate('edit-project', viewer).reason!, /view-only access/);
  assert.equal(roleGate('add-ticket', member).allowed, true);
  assert.equal(roleGate('add-ticket', viewer).allowed, false);
  assert.equal(roleGate('comment', view('viewer', 'editor')).allowed, false, 'an org viewer stays read-only even when listed as editor');
  for (const role of [admin, member, viewer, lead]) assert.equal(roleGate('ticket-status', role).allowed, false, 'a shared ticket is never set by hand');
  assert.match(roleGate('ticket-status', admin).reason!, /reviewer accepts it or sends it back/);
  assert.equal(roleGate('add-folder', admin).allowed, false);
  for (const action of ACTIONS) for (const role of [admin, member, viewer, lead, view(null)]) {
    const gate = roleGate(action, role);
    assert.equal(gate.allowed, gate.reason === null, `${action}: a reason exactly when the control is off`);
    assert.equal(reasonFor(action, role), gate.reason ?? undefined);
    if (gate.reason) { assert.doesNotMatch(gate.reason, /\b(project|server|work)\.[a-z]+\b|RPC|403|forbidden/i, `${action}: no raw command or status code`); assert.ok(gate.reason.length < 140, `${action}: one sentence`); }
  }
  assert.deepEqual([roleName(view('owner')), roleName(admin), roleName(lead), roleName(member), roleName(viewer), roleName(view('member')), roleName(view(null))], ['Owner', 'Admin', 'Project owner', 'Editor', 'Viewer', 'Member', 'Signed in']);
});

// Spec: MUS-SPEC-13-1295B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1295b)
test('a refusal from the server reads as who can help, never as a command name', () => {
  const forbidden = (message: string) => new BridgeError('project.create', Object.assign(new Error(message), {code: 'forbidden'}));
  assert.equal(refusalText(forbidden('Your role (viewer) cannot run project.create; it needs member or higher.')), 'Viewers can read but not start a project. Ask an admin for member access.');
  assert.equal(refusalText(forbidden('Your role (member) cannot run server.invites.create; it needs admin or higher.')), 'You need admin access to manage people. Ask an admin.');
  assert.equal(refusalText(forbidden('Your role (member) cannot run server.workers.add; it needs admin or higher.')), 'You need admin access to manage workers. Ask an admin.');
  assert.equal(refusalText(forbidden('You do not have write access to this project.')), 'You have view-only access to this project. Ask its owner to make you an editor.');
  assert.equal(refusalText(forbidden('You do not have write access to this project (needs project owner).')), 'Only the project\'s owner or an admin can change this. Ask them.');
  assert.equal(refusalText(forbidden('You do not have write access to the project this belongs to.')), 'You have view-only access to this project. Ask its owner to make you an editor.');
  assert.equal(refusalText(forbidden('You do not have read access to this chat.')), 'You do not have access to this chat. Ask whoever owns it to add you.');
  assert.equal(refusalText(forbidden('Only owners and admins can manage workers.')), 'Only admins can manage workers. Ask an admin.');
  assert.equal(refusalText(forbidden('something the server worded differently')), 'You do not have permission to do that. Ask an admin or the project owner.', 'a 403 is still explained');
  assert.equal(refusalText(new BridgeError('x', new Error('Network down'))), null, 'only refusals are translated');
  assert.equal(refusalText('not an error'), null);
  for (const message of ['Your role (viewer) cannot run project.create; it needs member or higher.', 'Your role (member) cannot run server.users.list; it needs admin or higher.']) assert.doesNotMatch(refusalText(forbidden(message))!, /\.create|\.list|Your role/);
});

const facts = (over: Partial<WelcomeFacts> = {}): WelcomeFacts => ({orgRole: 'member', projects: 1, owned: 0, teammates: 0, invites: 0, workers: null, modelConnected: null, tickets: 0, reviewing: 0, chats: 0, ...over});
const none: ReadonlySet<WelcomeSeen> = new Set();

// Spec: MUS-SPEC-13-1296A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296a)
test('the first-run checklist is chosen by who the person is and keeps that choice', () => {
  assert.equal(welcomeRole(facts({orgRole: 'owner'})), 'admin');
  assert.equal(welcomeRole(facts({orgRole: 'admin', owned: 3, reviewing: 2})), 'admin', 'an admin is an admin first');
  assert.equal(welcomeRole(facts({orgRole: 'viewer', owned: 1})), 'viewer');
  assert.equal(welcomeRole(facts({owned: 1, reviewing: 1})), 'lead');
  assert.equal(welcomeRole(facts({reviewing: 1})), 'reviewer');
  assert.equal(welcomeRole(facts()), 'employee');
  assert.equal(welcomeRole(facts({reviewing: 0}), 'reviewer'), 'reviewer', 'the list does not change under a reviewer who just decided the last ticket');
  assert.equal(welcomeRole(facts({reviewing: 0}), 'employee'), 'employee');
});

// Spec: MUS-SPEC-13-1296A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296a)
test('each step ticks itself from server state, never from a click on the checklist', () => {
  const admin = welcomeSteps('admin', facts({orgRole: 'admin', projects: 0, workers: 0, modelConnected: false}), none);
  assert.deepEqual(admin.map(s => [s.id, s.done]), [['invite', false], ['project', false], ['worker', false], ['model', false]]);
  const adminDone = welcomeSteps('admin', facts({orgRole: 'admin', projects: 2, teammates: 3, workers: 1, modelConnected: true}), none);
  assert.deepEqual(adminDone.map(s => s.done), [true, true, true, true]);
  assert.equal(welcomeSteps('admin', facts({orgRole: 'admin', invites: 1}), none)[0]!.done, true, 'a sent invite counts');
  const unknown = welcomeSteps('admin', facts({orgRole: 'admin', workers: null, modelConnected: null}), none);
  assert.equal(unknown[2]!.action, null, 'a fact that is not known yet offers no button');
  assert.equal(unknown[2]!.done, false);
  assert.equal(unknown[3]!.done, false, 'unknown never counts as done');

  const lead = welcomeSteps('lead', facts({owned: 1, tickets: 2, teammates: 1}), new Set<WelcomeSeen>(['project']));
  assert.deepEqual(lead.map(s => [s.id, s.done]), [['project', true], ['ticket-add', true], ['member', true], ['ticket', false]]);
  const reviewer = welcomeSteps('reviewer', facts({reviewing: 1, tickets: 1}), new Set<WelcomeSeen>(['inbox', 'ticket']));
  assert.deepEqual(reviewer.map(s => [s.id, s.done]), [['inbox', true], ['ticket', true], ['decide', false]], 'decided only when nothing is left waiting');
  assert.equal(welcomeSteps('reviewer', facts({reviewing: 0, tickets: 1}), new Set<WelcomeSeen>(['inbox', 'ticket']))[2]!.done, true);
  const viewer = welcomeSteps('viewer', facts({orgRole: 'viewer', projects: 0}), none);
  assert.equal(viewer[0]!.action, null);
  assert.match(viewer[0]!.hint, /Ask an admin/, 'a step that cannot be done from here says who can');
  const employee = welcomeSteps('employee', facts({chats: 1}), none);
  assert.equal(employee.find(s => s.id === 'ask')!.done, true);
  for (const role of ['admin', 'lead', 'reviewer', 'employee', 'viewer'] as const) assert.ok(welcomeSteps(role, facts(), none).length <= 4, `${role}: four steps or fewer`);
});

// Spec: MUS-SPEC-13-1296A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296a)
test('progress counts finished steps and names the next one', () => {
  const steps = welcomeSteps('employee', facts({chats: 1}), new Set<WelcomeSeen>(['project']));
  const progress = welcomeProgress(steps);
  assert.deepEqual([progress.done, progress.total, progress.complete, progress.next?.id], [2, 4, false, 'inbox']);
  const all = welcomeProgress(welcomeSteps('employee', facts({chats: 1, tickets: 1}), new Set<WelcomeSeen>(['project', 'inbox', 'ticket'])));
  assert.deepEqual([all.done, all.complete, all.next], [4, true, null]);
});

const idle: CommandContext = {screen: 'work', draftOpen: false, chat: null, canBack: false, canForward: false, slotTitles: [], chatCount: 0};

// Spec: MUS-SPEC-13-1296C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1296c)
test('"Welcome guide" is in the palette on the web only, so the desktop app does not list a walkthrough it cannot run', () => {
  assert.ok(COMMANDS.some(c => c.id === 'show-welcome'));
  const g = globalThis as {window?: unknown};
  const before = g.window;
  try {
    g.window = {muster: {host: 'web'}};
    assert.deepEqual(commandRows('welcome', idle).map(r => r.command.id), ['show-welcome']);
    g.window = {muster: {}};
    assert.equal(commandRows('welcome', idle).some(r => r.command.id === 'show-welcome'), false);
    assert.equal(commandRows('', idle).some(r => r.command.id === 'show-welcome'), false);
  } finally { if (before === undefined) delete g.window; else g.window = before; }
});

// Spec: MUS-SPEC-13-1297A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1297a)
test('a window that starts narrow already has its sidebar folded, and widening opens it again; a manual choice wins', () => {
  let width = 700, hidden = true, change = () => {};
  const win = {matchMedia: (query: string) => ({get matches() { return width <= Number(query.match(/(\d+)px/)![1]); }, addEventListener(_: string, fn: () => void) { change = fn; }, removeEventListener() {}})} as unknown as Window;
  const calls: boolean[] = [];
  const nav = {navHidden: () => hidden, setNavHidden: (value: boolean) => { hidden = value; calls.push(value); }};
  const dispose = installResponsiveNav(nav, win, {startedCollapsed: true});
  assert.deepEqual(calls, [], 'already folded before the first paint: nothing to do, so nothing jumps');
  width = 1200; change();
  assert.deepEqual(calls, [false], 'widening undoes the fold the store made');
  dispose();

  // The person opened it themselves while narrow: widening leaves it alone.
  width = 700; hidden = true; calls.length = 0;
  const second = installResponsiveNav(nav, win, {startedCollapsed: true});
  hidden = false; width = 1200; change();
  assert.deepEqual(calls, [], 'their choice wins');
  second();

  // Folded by the person (not by the narrow start): never reopened.
  width = 700; hidden = true; calls.length = 0;
  const third = installResponsiveNav(nav, win, {startedCollapsed: false});
  width = 1200; change();
  assert.deepEqual(calls, [], 'a sidebar the person hid stays hidden');
  third();
});
