// Provisions a THROWAWAY local Mattermost (see docs in 16-real-mm/REPORT.md): admin, team, channels, humans, a guest, two bots.
// Writes ids and tokens to the 0600 file given as argv[3]; never prints a secret.
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const base = process.argv[2], out = process.argv[3];
const pw = () => `Aa1!${randomBytes(12).toString('hex')}`;
let adminToken = '';
async function api(path, { method = 'GET', body, token = adminToken } = {}) {
  const r = await fetch(`${base}/api/v4${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${text.slice(0, 200)}`);
  return { json, headers: r.headers };
}
const state = { base, users: {}, bots: {} };
const adminPw = pw();
await api('/users', { method: 'POST', token: '', body: { email: 'admin@example.invalid', username: 'h1222admin', password: adminPw } });
const login = await api('/users/login', { method: 'POST', token: '', body: { login_id: 'h1222admin', password: adminPw } });
adminToken = login.headers.get('token'); state.adminToken = adminToken; state.adminId = login.json.id;
await api('/config/patch', { method: 'PUT', body: { GuestAccountsSettings: { Enable: true }, ServiceSettings: { EnableBotAccountCreation: true, EnableUserAccessTokens: true }, TeamSettings: { EnableOpenServer: true } } });
const team = (await api('/teams', { method: 'POST', body: { name: 'h1222team', display_name: 'h1222 team', type: 'O' } })).json; state.teamId = team.id;
const mkChannel = async (name) => (await api('/channels', { method: 'POST', body: { team_id: team.id, name, display_name: name, type: 'O' } })).json.id;
state.channels = { support: await mkChannel('support'), other: await mkChannel('other-room'), quiet: await mkChannel('quiet-room') };
async function person(name, guest = false) {
  const password = pw();
  const u = (await api('/users', { method: 'POST', body: { email: `${name}@example.invalid`, username: name, password } })).json;
  // Guest accounts need a licensed edition (501 on team edition), so no guest is provisioned: see REPORT.md.
  await api(`/teams/${team.id}/members`, { method: 'POST', body: { team_id: team.id, user_id: u.id } });
  for (const c of Object.values(state.channels)) await api(`/channels/${c}/members`, { method: 'POST', body: { user_id: u.id } });
  const l = await api('/users/login', { method: 'POST', token: '', body: { login_id: name, password } });
  state.users[name] = { id: u.id, token: l.headers.get('token'), guest };
}
await person('alice'); await person('bob'); await person('carol');
async function bot(name) {
  const b = (await api('/bots', { method: 'POST', body: { username: name, display_name: name } })).json;
  const t = (await api(`/users/${b.user_id}/tokens`, { method: 'POST', body: { description: 'h1222 throwaway' } })).json;
  await api(`/teams/${team.id}/members`, { method: 'POST', body: { team_id: team.id, user_id: b.user_id } });
  for (const c of Object.values(state.channels)) await api(`/channels/${c}/members`, { method: 'POST', body: { user_id: b.user_id } });
  state.bots[name] = { id: b.user_id, token: t.token, tokenId: t.id };
}
await bot('muster-bot'); await bot('ci-bot');
writeFileSync(out, JSON.stringify(state), { mode: 0o600 });
console.log('provisioned', Object.keys(state.users).join(','), Object.keys(state.bots).join(','), Object.keys(state.channels).join(','));
