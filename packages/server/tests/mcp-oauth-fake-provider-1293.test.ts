/**
 * SIMULATED OAuth provider (handoff 1222, item 4): the real MCP OAuth client (`McpOAuth` for the desktop, `HostedMcp` for the server,
 * both on `mcp-oauth.ts`) against a strict fake issuer on loopback: PKCE checked against the challenge, expiring single-use codes, a replayed
 * code or refresh token revoking what it issued, refresh rotation, revocation, scope downgrade. The older cases cover the happy paths
 * against a lenient service; these are the failure paths. Not proof against a real identity provider: consent screens, tenant policy,
 * clock skew, dynamic-registration quirks, provider-specific error shapes and rate limits are not exercised.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { McpOAuth, type OAuthTarget } from '../../agent-app/src/runtime/mcp-oauth.ts';
import { SecretStore } from '../../agent-app/src/runtime/secret-store.ts';
import { AuditLog } from '../src/audit.ts';
import { HostedMcp } from '../src/mcp-hosted/broker.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';
import { fakeOAuthProvider, type FakeOAuthProvider } from './fakes/fake-oauth-provider.ts';

const TOKEN_SHAPE = /\b(at|rt|code)-[A-Za-z0-9_-]{10,}/;
const initialize = (url: string, token: string) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
const rpcCall = async (url: string, token: string, method: string, params: object = {}) => {
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }) });
  return { status: res.status, body: await res.json() as { result?: any } };
};

// ------------------------------------------------------------------------- desktop client
async function desktop(t: TestContext, over: Parameters<typeof fakeOAuthProvider>[0] = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'muster-oauth-sim-'));
  const provider = await fakeOAuthProvider(over);
  const store = new SecretStore(dir, () => ({ isEncryptionAvailable: () => true, encryptString: s => Buffer.from([...s].reverse().join('')), decryptString: b => [...b.toString()].reverse().join('') }));
  const oauth = new McpOAuth(store, () => undefined, provider.clock);
  t.after(() => { oauth.dispose(); store.close(); provider.close(); rmSync(dir, { recursive: true, force: true }); });
  const target = (id: string): OAuthTarget => ({ id, url: provider.url });
  /** The browser leg: open the authorize URL, then deliver what the issuer sent back to the loopback redirect URI, optionally altered. */
  const signIn = async (tgt: OAuthTarget, tweak: (p: Record<string, string>, authorize: URL) => void = () => undefined) => {
    const { url } = await oauth.start(tgt);
    const authorize = new URL(url), seen = await provider.browse(url);
    const params = { ...seen.params }; tweak(params, authorize);
    const callback = new URL(authorize.searchParams.get('redirect_uri')!);
    for (const [k, v] of Object.entries(params)) callback.searchParams.set(k, v);
    const delivered = await fetch(callback);
    return { authorize, issued: seen.params, delivered: delivered.status, wait: () => oauth.wait(tgt.id) };
  };
  return { provider, oauth, store, target, signIn };
}

// Spec: MUS-SPEC-13-1293A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1293a)
test('SIMULATED OAuth issuer, desktop client: PKCE sign-in works, and a wrong state, an issuer mix-up, a denial, an expired code, an injected code and a replayed code each leave no grant', async t => {
  const d = await desktop(t, { codeTtlMs: 30_000 });
  const cal = d.target('cal');
  // Happy path against a strict issuer: PKCE S256, the resource indicator, a registered loopback redirect, the scopes the resource advertises.
  const ok = await d.signIn(cal);
  assert.equal(ok.delivered, 200); await ok.wait();
  const q = d.provider.authorizeRequests[0]!;
  assert.deepEqual([q.code_challenge_method, q.resource, q.scope, new URL(q.redirect_uri!).hostname], ['S256', d.provider.url, 'read write', '127.0.0.1']);
  assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'issued');
  assert.equal((await initialize(d.provider.url, await d.oauth.access(cal))).status, 200, 'the token the client holds is accepted by the resource');

  const before = () => d.provider.tokenRequests.length;
  // Wrong state: 400, and the issuer is not even asked. The right one still works afterwards (a stray request does not burn the flow).
  const other = d.target('wrong-state'), n0 = before();
  const stray = await d.signIn(other, p => { p.state = 'not-my-state'; });
  assert.equal(stray.delivered, 400); assert.equal(before(), n0, 'no token request for a callback that does not carry our state');
  d.oauth.cancel('wrong-state');
  assert.equal(d.oauth.stored(other), false);
  // Issuer mix-up (RFC 9207): the callback names a different issuer than the one we started with.
  d.provider.controls.iss = 'http://evil.example';
  const mix = d.target('mixup'), mixed = await d.signIn(mix);
  await assert.rejects(mixed.wait(), /not authorized/i); assert.equal(before(), n0, 'no code was exchanged with the wrong issuer');
  d.provider.controls.iss = undefined;
  // The person says no at the consent screen: the error arrives at the redirect; nothing is exchanged and nothing is stored.
  d.provider.controls.deny = true;
  const nope = d.target('denied'), denied = await d.signIn(nope);
  assert.equal(denied.issued.error, 'access_denied');
  await assert.rejects(denied.wait(), /not authorized/i); assert.equal(d.oauth.stored(nope), false); assert.equal(before(), n0);
  d.provider.controls.deny = false;
  // An expired code: the person took too long; the issuer says invalid_grant, the client reports it plainly and stores nothing.
  const slow = d.target('slow'), late = await d.signIn(slow, () => d.provider.advance(31_000));
  await assert.rejects(late.wait(), /sign in/i);
  assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'code-expired'); assert.equal(d.oauth.stored(slow), false);
  // Code injection: a code obtained by someone else (their PKCE challenge) is delivered to our callback with our state. The verifier does not match.
  const victim = d.target('victim');
  const attackerFlow = await d.signIn(d.target('attacker'));
  await attackerFlow.wait();
  const { url } = await d.oauth.start(victim);
  const v = new URL(url), callback = new URL(v.searchParams.get('redirect_uri')!);
  callback.searchParams.set('state', v.searchParams.get('state')!); callback.searchParams.set('code', 'code-attacker-guess'); callback.searchParams.set('iss', d.provider.base);
  await fetch(callback);
  await assert.rejects(d.oauth.wait('victim'), /sign in/i);
  assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'unknown-code'); assert.equal(d.oauth.stored(victim), false);
  // A real code with someone else's verifier is refused by PKCE: replay the first sign-in's code with a fresh flow's verifier.
  const stolen = (await d.provider.browse((await d.oauth.start(d.target('thief'))).url)).params.code!;
  const injected = await d.signIn(d.target('victim2'), p => { p.code = stolen; });
  await assert.rejects(injected.wait(), /sign in/i);
  assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'pkce-mismatch'); assert.equal(d.oauth.stored(d.target('victim2')), false);
  d.oauth.cancel('thief');
  // A code used twice: the second use is refused and the issuer revokes what the first use handed out (RFC 6749 §4.1.2).
  const live = await d.oauth.access(cal);
  assert.equal((await initialize(d.provider.url, live)).status, 200);
  const replayed = await d.provider.replay({ grant_type: 'authorization_code', code: ok.issued.code!, client_id: q.client_id!, redirect_uri: q.redirect_uri!, code_verifier: 'x'.repeat(43) });
  assert.equal(replayed.status, 400);
  assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'code-replayed');
  assert.equal((await initialize(d.provider.url, live)).status, 401, 'the token the first exchange issued was revoked by the replay');
  assert.doesNotMatch(JSON.stringify(d.provider.tokenRequests), TOKEN_SHAPE, 'the request log kept no code, refresh token or verifier');
});

// Spec: MUS-SPEC-13-1293B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1293b)
test('SIMULATED OAuth issuer, desktop client: refresh tokens rotate, a stolen old one ends the grant instead of looping, an outage keeps it, a downgrade never widens, and revoking reaches the issuer', async t => {
  const d = await desktop(t, { accessTtlMs: 3_600_000 });
  const cal = d.target('cal');
  const connect = async () => { const s = await d.signIn(cal); assert.equal(s.delivered, 200); await s.wait(); };
  await connect();
  const refreshes = () => d.provider.tokenRequests.filter(r => r.grant_type === 'refresh_token');
  const advancePastDue = () => d.provider.advance(3_600_000 - 299_000);
  // Rotation: three renewals, each with the refresh token the previous one issued; the issuer never sees a used one.
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) { advancePastDue(); const a = await d.oauth.access(cal); seen.push(a); assert.equal((await initialize(d.provider.url, a)).status, 200); }
  assert.deepEqual(refreshes().map(r => r.outcome), ['rotated', 'rotated', 'rotated']);
  assert.equal(new Set(seen).size, 3, 'each renewal produced a new access token');
  // An outage at the issuer while the token is still valid: the grant stays and the old token is used; no sign-out, no reuse alarm.
  d.provider.controls.tokenStatus = 503; advancePastDue();
  assert.equal(await d.oauth.access(cal), seen[2], 'while the access token is still valid an outage changes nothing');
  assert.equal(d.oauth.stored(cal), true);
  d.provider.controls.tokenStatus = 0; d.provider.advance(60_001);
  assert.notEqual(await d.oauth.access(cal), seen[2], 'after the outage the renewal goes through with the same refresh token (it was never spent)');
  assert.equal(refreshes().at(-1)!.outcome, 'rotated');
  // Theft: somebody replays an OLD refresh token. The issuer treats it as theft and revokes the family: the client's current token dies too.
  const used = [...d.provider.tokens.refresh.entries()].find(([, r]) => r.used)![0];
  const theft = await d.provider.replay({ grant_type: 'refresh_token', refresh_token: used, client_id: d.provider.authorizeRequests[0]!.client_id! });
  assert.equal(theft.status, 400); assert.equal(d.provider.tokenRequests.at(-1)!.outcome, 'refresh-reuse-detected');
  assert.equal((await initialize(d.provider.url, await d.oauth.access(cal))).status, 401, 'the family is dead at the resource');
  advancePastDue();
  await assert.rejects(d.oauth.access(cal), /sign in/i, 'the next renewal is refused and the person is asked to sign in again');
  assert.equal(d.oauth.stored(cal), false, 'the dead grant is removed, not retried');
  const n = d.provider.tokenRequests.length;
  await assert.rejects(d.oauth.access(cal), /sign in/i); assert.equal(d.provider.tokenRequests.length, n, 'and nothing more is sent to the issuer');
  // Scope downgrade on refresh: the client never asks for more, and what it gets is enforced by the resource.
  await connect();
  const first = await d.oauth.access(cal);
  assert.equal((await rpcCall(d.provider.url, first, 'tools/list')).body.result.tools.length, 2);
  d.provider.controls.downgradeTo = 'read'; advancePastDue();
  const narrowed = await d.oauth.access(cal);
  assert.equal(refreshes().at(-1)!.fields.scope, undefined, 'a refresh request names no scope');
  assert.deepEqual((await rpcCall(d.provider.url, narrowed, 'tools/list')).body.result.tools.map((x: { name: string }) => x.name), ['whoami']);
  assert.equal((await rpcCall(d.provider.url, narrowed, 'tools/call', { name: 'post_note' })).status, 403, 'a tool outside the downgraded scope is refused at the resource');
  assert.equal(d.provider.mcpCalls.some(c => c.tool === 'post_note'), false);
  // Revoking: both tokens are sent to the issuer's revocation endpoint, the grant is removed locally first, and the resource stops accepting them.
  const grantTokens = [narrowed];
  await d.oauth.revoke(cal);
  assert.equal(d.oauth.stored(cal), false);
  assert.ok(d.provider.revocations.length >= 2 && grantTokens.every(a => d.provider.revocations.includes(a)), 'the issuer was told to revoke the refresh and the access token');
  assert.equal((await initialize(d.provider.url, narrowed)).status, 401);
  await assert.rejects(d.oauth.access(cal), /sign in/i);
  await d.oauth.revoke(cal); // revoking nothing is not an error
  assert.doesNotMatch(JSON.stringify(d.provider.tokenRequests), TOKEN_SHAPE);
});

// ------------------------------------------------------------------------- hosted broker
const person = (id: string, role: UserRecord['role'] = 'member'): UserRecord => ({ id, username: id, displayName: id, email: null, passwordHash: null, role, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });

async function hosted(t: TestContext) {
  const provider = await fakeOAuthProvider({ accessTtlMs: 3_600_000, codeTtlMs: 30_000 });
  const store = new SqliteServerStore(':memory:'), audit = new AuditLog(store), secrets = new ServerSecrets(store, createSecretBox(randomBytes(32)));
  const mcp = new HostedMcp({ store, secrets, audit, now: provider.clock, callbackUrl: () => 'http://127.0.0.1:9/api/mcp/callback', projectExists: async id => id === 'ops' });
  const admin = person('admin', 'admin'), ana = person('ana');
  await store.createUser(admin); await store.createUser(ana);
  await store.setProjectAccess({ projectId: 'ops', userId: 'ana', role: 'editor', memberId: null, grantedBy: 'admin', createdAt: '' });
  await mcp.setEnabled(admin, true);
  await mcp.defineConnection(admin, { id: 'crm', name: 'CRM', url: provider.url, workspaces: ['ops'] });
  t.after(async () => { provider.close(); await store.close(); });
  const begin = async (user = ana, session = 's-ana') => { const { url } = await mcp.beginConnect(user, { workspace: 'ops', connection: 'crm' }, session); return { url, state: new URL(url).searchParams.get('state')!, browse: () => provider.browse(url) }; };
  const connect = async () => { const b = await begin(), seen = await b.browse(); await mcp.completeConnect(ana, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-ana'); };
  const call = (tool = 'whoami') => mcp.call(ana, { workspace: 'ops', connection: 'crm', tool });
  return { provider, store, audit, mcp, admin, ana, begin, connect, call };
}

// Spec: MUS-SPEC-13-1293C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1293c)
test('SIMULATED OAuth issuer, hosted broker: a state from another session or person, a wrong issuer, an expired state or code and an injected code connect nothing and are never retried', async t => {
  const h = await hosted(t);
  const tokenRequests = () => h.provider.tokenRequests.length;
  // A sign-in completed from a different browser session than the one that began it.
  let b = await h.begin(), seen = await b.browse();
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-other-browser'), /not valid/i);
  // The state is spent by that attempt, even though it was refused: presenting it again, correctly, fails too.
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-ana'), /not valid/i);
  assert.equal(tokenRequests(), 0, 'neither attempt reached the issuer');
  // An invented state, and a state that is another person's.
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: 'made-up', code: 'x', iss: h.provider.base }, 's-ana'), /not valid/i);
  b = await h.begin(); seen = await b.browse();
  await assert.rejects(h.mcp.completeConnect(h.admin, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-ana'), /not valid/i);
  // A callback naming another issuer (mix-up).
  b = await h.begin(); seen = await b.browse();
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: b.state, code: seen.params.code!, iss: 'http://evil.example' }, 's-ana'), /not valid/i);
  assert.equal(tokenRequests(), 0, 'no code was ever sent to the issuer in these cases');
  // A sign-in left open longer than the server allows (ten minutes).
  b = await h.begin(); seen = await b.browse(); h.provider.advance(10 * 60_000 + 1000);
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-ana'), /not valid/i);
  assert.equal(tokenRequests(), 0);
  // A state that is still good but a code the issuer has let expire.
  b = await h.begin(); seen = await b.browse(); h.provider.advance(31_000);
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: b.state, code: seen.params.code!, iss: seen.params.iss! }, 's-ana'), /could not be completed/i);
  assert.equal(h.provider.tokenRequests.at(-1)!.outcome, 'code-expired');
  // Someone else's code delivered with our state: the verifier does not match.
  const mine = await h.begin(), theirs = await (await h.begin()).browse();
  await assert.rejects(h.mcp.completeConnect(h.ana, { state: mine.state, code: theirs.params.code!, iss: theirs.params.iss! }, 's-ana'), /could not be completed/i);
  assert.equal(h.provider.tokenRequests.at(-1)!.outcome, 'pkce-mismatch');
  await assert.rejects(h.call(), /sign in|connect/i, 'after all of that Ana has no grant');
  assert.equal(h.provider.mcpCalls.length, 0, 'and nothing was called as anyone');
  // And the honest flow still works after all the refused ones.
  await h.connect();
  assert.match(JSON.stringify(await h.call()), /private:ana/);
  assert.doesNotMatch(JSON.stringify(await h.store.iterateAudit()), TOKEN_SHAPE, 'no code, access or refresh token is in the audit log');
});

// Spec: MUS-SPEC-13-1293D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1293d)
test('SIMULATED OAuth issuer, hosted broker: renewals rotate the refresh token, a stolen old one drops the grant and asks for a new sign-in, a downgrade narrows what is usable, and disconnecting revokes at the issuer', async t => {
  const h = await hosted(t);
  await h.connect();
  const advancePastDue = () => h.provider.advance(3_600_000 - 299_000);
  const refreshes = () => h.provider.tokenRequests.filter(r => r.grant_type === 'refresh_token');
  for (let i = 0; i < 3; i++) { advancePastDue(); assert.match(JSON.stringify(await h.call()), /private:ana/); }
  assert.deepEqual(refreshes().map(r => r.outcome), ['rotated', 'rotated', 'rotated'], 'each renewal used the refresh token the last one issued');
  // Outage while the token is valid: stays connected. (The hosted broker renews at the due time and tells the caller to try later.)
  h.provider.controls.tokenStatus = 503; advancePastDue();
  await assert.rejects(h.call(), /could not be renewed|try again/i);
  h.provider.controls.tokenStatus = 0;
  assert.match(JSON.stringify(await h.call()), /private:ana/, 'the grant survived the outage');
  // Theft of an old refresh token: the family is revoked at the issuer; the next renewal ends the grant and says to sign in again.
  const old = [...h.provider.tokens.refresh.entries()].find(([, r]) => r.used)![0];
  assert.equal((await h.provider.replay({ grant_type: 'refresh_token', refresh_token: old, client_id: h.provider.authorizeRequests[0]!.client_id! })).status, 400);
  assert.equal(h.provider.tokenRequests.at(-1)!.outcome, 'refresh-reuse-detected');
  advancePastDue();
  await assert.rejects(h.call(), /sign in|connect/i);
  const n = h.provider.tokenRequests.length;
  await assert.rejects(h.call(), /sign in|connect/i);
  assert.equal(h.provider.tokenRequests.length, n, 'the dropped grant is not retried');
  // Scope downgrade on renewal: the read still works, the tool that needs the dropped scope does not, and it never reached the tool.
  await h.connect();
  const listed = await h.mcp.tools(h.ana, { workspace: 'ops', connection: 'crm' }) as unknown as Array<{ name: string }>;
  assert.deepEqual(listed.map(x => x.name), ['whoami', 'post_note']);
  h.provider.controls.downgradeTo = 'read'; advancePastDue();
  assert.match(JSON.stringify(await h.call()), /private:ana/);
  assert.equal(refreshes().at(-1)!.fields.scope, undefined, 'the renewal asked for no scope');
  await assert.rejects(h.call('post_note'), /could not complete/i);
  assert.equal(h.provider.mcpCalls.some(c => c.tool === 'post_note'), false, 'the downgraded token never ran the write tool');
  // Disconnecting: the grant goes first, then the issuer is told, and the token no longer works there.
  const live = [...h.provider.tokens.access.entries()].filter(([, t]) => !t.revoked).map(([a]) => a);
  await h.mcp.disconnect(h.ana, { workspace: 'ops', connection: 'crm' });
  await assert.rejects(h.call(), /sign in|connect/i);
  assert.ok(live.length > 0 && live.some(a => h.provider.revocations.includes(a)), 'the issuer was told to revoke');
  assert.equal((await initialize(h.provider.url, live.at(-1)!)).status, 401);
  assert.doesNotMatch(JSON.stringify(await h.store.iterateAudit()), TOKEN_SHAPE);
});

export type { FakeOAuthProvider };
