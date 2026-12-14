/**
 * A stand-in `gh` for the shell GitHub-account workflows (MUS-SPEC-08-911C..H). Driven by environment, never by the
 * real gh or real tokens:
 *   FAKE_GH_ACCOUNTS    JSON [{login, host, token, active, id, name}]
 *   FAKE_GH_ACCESS      JSON {"host/owner": ["login-with-push", "other-login"]}; the first entry can push
 *   FAKE_GH_API_STATUS  JSON {"login/repos/owner/repo": 403} forces a refusal for that account
 *   FAKE_GH_LOG         file each call is appended to: the command and the account it ran as, never a token
 */
import {appendFileSync} from 'node:fs';

const accounts = JSON.parse(process.env.FAKE_GH_ACCOUNTS ?? '[]');
const access = JSON.parse(process.env.FAKE_GH_ACCESS ?? '{}');
const statuses = JSON.parse(process.env.FAKE_GH_API_STATUS ?? '{}');
const args = process.argv.slice(2);
const flag = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN ?? '';
const who = accounts.find((item) => item.token === token);
const note = (line) => { if (process.env.FAKE_GH_LOG) appendFileSync(process.env.FAKE_GH_LOG, `${line}\n`); };

if (args[0] === 'auth' && args[1] === 'status') {
  note('auth status');
  const hosts = {};
  for (const account of accounts) (hosts[account.host] ??= []).push({login: account.login, active: account.active === true, state: 'success'});
  process.stdout.write(JSON.stringify({hosts}));
} else if (args[0] === 'auth' && args[1] === 'token') {
  const account = accounts.find((item) => item.login === flag('-u') && (!flag('-h') || item.host === flag('-h')));
  if (!account) { process.stderr.write('no such account\n'); process.exit(1); }
  process.stdout.write(account.token);
} else if (args[0] === 'api') {
  const path = args.filter((arg) => !arg.startsWith('-') && arg !== 'api').at(-1) ?? '';
  note(`api ${who?.login ?? 'none'} ${path}`);
  if (statuses[`${who?.login ?? 'none'}/${path}`]) { process.stderr.write(`HTTP ${statuses[`${who?.login}/${path}`]}\n`); process.exit(1); }
  if (path === 'user') {
    if (!who) process.exit(1);
    process.stdout.write(JSON.stringify({login: who.login, id: who.id, name: who.name, email: null}));
  } else {
    const match = /^repos\/([^/]+)\/([^/]+)$/.exec(path);
    const allowed = match ? access[`${who?.host}/${match[1]}`] ?? [] : [];
    if (!who || !allowed.includes(who.login)) { process.stderr.write('HTTP 404: Not Found\n'); process.exit(1); }
    process.stdout.write(JSON.stringify({permissions: {push: allowed[0] === who.login, pull: true}}));
  }
} else {
  note(`other ${who?.login ?? 'none'} ${args.join(' ')}`);
}
