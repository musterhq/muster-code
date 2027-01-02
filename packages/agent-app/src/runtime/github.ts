/**
 * GitHub layer for in-app pull requests. Every request goes through one transport, which by default is the
 * user's `gh` CLI (`gh api --include`): gh owns authentication; selected credentials are ephemeral.
 * Tests swap the transport with `setGitHubTransport`. Responses are cached briefly per repository and
 * every write invalidates that repository's cache.
 */
import {spawn} from 'node:child_process';
import {accountFor, routingEnabled} from './github-accounts.ts';
export {configureGitHubAccounts} from './github-accounts.ts';
import {promises as fs} from 'node:fs';
import {githubWebUrl, gitBranchName, gitStatus, pushGit, redactGitText, runGit} from './git-local.ts';
import type {
  PullLogPage, GitHubChecks, GitHubCheck, GitHubConversation, GitHubCreateDraft, GitHubIssueComment, GitHubMergeMethod, GitHubMergeResult,
  GitHubMergeRules, GitHubPullFile, GitHubPullFiles, GitHubPullRequest, GitHubRepo, GitHubReview, GitHubReviewEvent, GitHubReviewThread, GitHubIssueSummary,
  PullRequestActor, PullRequestChecksState, PullRequestInvolvement, PullRequestLabel, PullRequestListFilters, PullRequestListState,
  PullRequestMergeability, PullRequestReviewDecision, PullRequestRow, PullRequestSearchInput, PullRequestSearchResult,
} from '../shared/domains/github-protocol.ts';

export interface GitHubRequest {method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE'; path:string; body?:unknown}
export interface GitHubResponse {status:number; headers:Record<string,string>; body:unknown; login?:string}
export type GitHubTransport = (cwd:string, request:GitHubRequest) => Promise<GitHubResponse>;

export type GitHubErrorCode = 'unavailable'|'auth'|'rate_limit'|'not_found'|'forbidden'|'validation'|'conflict'|'not_mergeable'|'network'|'timeout'|'unknown';
/** Errors carry a short human message (shown as-is in the UI) plus a machine code. Never contains credentials. */
export class GitHubError extends Error {
  code:GitHubErrorCode; status?:number;
  constructor(code:GitHubErrorCode, message:string, status?:number) { super(message); this.name = 'GitHubError'; this.code = code; if (status !== undefined) this.status = status; }
}

// ---------------------------------------------------------------------------
// Transport

const MAX_OUTPUT = 12 * 1024 * 1024;

/** Split `gh api --include` output into status, lower-cased headers and parsed JSON body. */
export function parseIncluded(stdout:string):GitHubResponse {
  const split = /\r?\n\r?\n/.exec(stdout);
  const head = split ? stdout.slice(0, split.index) : stdout;
  const rest = split ? stdout.slice(split.index + split[0].length) : '';
  const lines = head.split(/\r?\n/);
  const status = Number(/^HTTP\/[\d.]+\s+(\d{3})/.exec(lines[0] ?? '')?.[1] ?? 0);
  const headers:Record<string,string> = {};
  for (const line of lines.slice(1)) { const at = line.indexOf(':'); if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim(); }
  let body:unknown = null;
  const text = rest.trim();
  if (text) { try { body = JSON.parse(text); } catch { body = text; } }
  return {status, headers, body};
}

/** The default transport: `gh api`, JSON body on stdin, prompts disabled, bounded output and time. */
export const ghTransport:GitHubTransport = async (cwd, request) => {
  if (!routingEnabled()) return send(cwd,request);
  let repo = /^repos\/([\w-]+\/[\w.-]+)(?:[/?]|$)/.exec(request.path)?.[1];
  if (request.path === 'graphql') {
    const target = await slug(cwd);
    repo = `${target.owner}/${target.name}`;
  }
  if (!repo) return send(cwd,request);
  const account = await accountFor(repo);
  if (!account) return send(cwd,request);
  const result = await send(cwd,request,account.token);
  if (![401,403,404].includes(result.status) || responseError(result).code === 'rate_limit') return result;
  const next = await accountFor(repo,true);
  if (!next || next.login === account.login) return {...result,login:account.login};
  return {...await send(cwd,request,next.token),login:next.login};
};

function send(cwd:string, request:GitHubRequest, token?:string):Promise<GitHubResponse> {
  return new Promise((resolve, reject) => {
  const args = ['api', '--include', '--method', request.method, '-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28', request.path];
  if (request.body !== undefined) args.push('--input', '-');
  const env:NodeJS.ProcessEnv = {...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0', GIT_TERMINAL_PROMPT: '0'};
  delete env.GH_DEBUG; delete env.DEBUG;
  if (token) {
    env.GH_TOKEN = token;
    args.push('--hostname','github.com');
  }
  const child = spawn('gh', args, {cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true});
  const timeoutMs = request.method === 'GET' ? 20_000 : 45_000;
  let stdout = '', stderr = '', size = 0, failure:GitHubError | undefined;
  const timer = setTimeout(() => { failure = new GitHubError('timeout', 'GitHub didn’t respond in time. Try again.'); child.kill('SIGKILL'); }, timeoutMs);
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk:string) => { size += chunk.length; if (size > MAX_OUTPUT) { failure = new GitHubError('unknown', 'GitHub returned more data than the app can show.'); child.kill('SIGKILL'); } else stdout += chunk; });
  child.stderr.on('data', (chunk:string) => { stderr = (stderr + chunk).slice(-4096); });
  child.stdin.on('error', () => undefined);
  child.once('error', (error:NodeJS.ErrnoException) => {
    clearTimeout(timer);
    reject(error.code === 'ENOENT' ? new GitHubError('unavailable', 'Install the GitHub CLI (gh) and run `gh auth login` to work with pull requests here.') : new GitHubError('unknown', redactGitText(error.message)));
  });
  child.once('close', () => {
    clearTimeout(timer);
    if (failure) return reject(failure);
    const response = parseIncluded(stdout);
    if (!response.status) return reject(stderrError(stderr));
    resolve(response);
  });
  if (request.body !== undefined) child.stdin.end(JSON.stringify(request.body)); else child.stdin.end();
  });
}

function stderrError(stderr:string):GitHubError {
  const text = stderr.trim();
  if (/auth login|not logged in|authentication required|no oauth token|gh auth/i.test(text)) return new GitHubError('auth', 'Sign in with `gh auth login` to work with pull requests here.');
  if (/could not resolve|connection refused|network is unreachable|timeout|dial tcp|no such host/i.test(text)) return new GitHubError('network', 'Can’t reach GitHub. Check your connection and try again.');
  const first = text.split('\n').find(line => line.trim()) ?? '';
  return new GitHubError('unknown', first ? redactGitText(first).slice(0, 200) : 'The GitHub CLI failed.');
}

let transport:GitHubTransport = ghTransport;
/** Test seam: replace the transport (undefined restores `gh`). Also clears every cache. */
export function setGitHubTransport(next?:GitHubTransport):void { transport = next ?? ghTransport; resetGitHubCache(); }

function apiMessage(body:unknown):string {
  if (body && typeof body === 'object') {
    const value = body as {message?:unknown; errors?:unknown};
    const detail = Array.isArray(value.errors) ? value.errors.map(item => item && typeof item === 'object' ? String((item as {message?:unknown}).message ?? (item as {code?:unknown}).code ?? '') : String(item)).filter(Boolean).join('; ') : '';
    const message = typeof value.message === 'string' ? value.message : '';
    return redactGitText([message, detail].filter(Boolean).join(': ')).slice(0, 300);
  }
  return typeof body === 'string' ? redactGitText(body).slice(0, 300) : '';
}

function resetTime(headers:Record<string,string>):string {
  const reset = Number(headers['x-ratelimit-reset']);
  const retry = Number(headers['retry-after']);
  const at = Number.isFinite(retry) && retry > 0 ? Date.now() + retry * 1000 : Number.isFinite(reset) && reset > 0 ? reset * 1000 : 0;
  if (!at) return 'Try again in a few minutes.';
  return `Try again after ${new Date(at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}.`;
}

/** Map an HTTP failure to a clear error. Rate limits (primary and secondary) are recognised by status, headers or message. */
export function responseError(response:GitHubResponse):GitHubError {
  if (response.login) {
    const error = responseError({...response,login:undefined});
    error.message = `As ${response.login}: ${error.message}`;
    return error;
  }
  const {status, headers, body} = response;
  const message = apiMessage(body);
  if (status === 429 || ((status === 403 || status === 429) && (headers['x-ratelimit-remaining'] === '0' || /rate limit/i.test(message))))
    return new GitHubError('rate_limit', `GitHub rate limit reached. ${resetTime(headers)}`, status);
  if (status === 401) return new GitHubError('auth', 'GitHub rejected the CLI’s credentials. Run `gh auth login` again.', status);
  if (status === 403) return new GitHubError('forbidden', message ? `GitHub refused: ${message}` : 'This account can’t do that on this repository.', status);
  if (status === 404) return new GitHubError('not_found', 'Not found on GitHub, or this account can’t see it.', status);
  if (status === 405) return new GitHubError('not_mergeable', message || 'This pull request can’t be merged yet.', status);
  if (status === 409) return new GitHubError('conflict', message || 'The pull request changed on GitHub. Refresh and try again.', status);
  if (status === 422) return new GitHubError('validation', message || 'GitHub rejected the request.', status);
  if (status >= 500) return new GitHubError('network', 'GitHub is having trouble right now. Try again shortly.', status);
  return new GitHubError('unknown', message || `GitHub returned HTTP ${status}.`, status);
}

async function request<T = unknown>(cwd:string, req:GitHubRequest):Promise<T> {
  const response = await transport(cwd, req);
  if (response.status < 200 || response.status >= 300) throw responseError(response);
  return response.body as T;
}

async function graphql<T = unknown>(cwd:string, query:string, variables:Record<string, unknown>):Promise<T> {
  const body = await request<{data?:T; errors?:Array<{message?:string; type?:string}>}>(cwd, {method: 'POST', path: 'graphql', body: {query, variables}});
  if (body?.errors?.length) {
    const first = body.errors[0]!;
    if (first.type === 'RATE_LIMITED' || /rate limit/i.test(first.message ?? '')) throw new GitHubError('rate_limit', 'GitHub rate limit reached. Try again in a few minutes.');
    if (first.type === 'FORBIDDEN') throw new GitHubError('forbidden', `GitHub refused: ${redactGitText(first.message ?? '')}`);
    if (first.type === 'NOT_FOUND') throw new GitHubError('not_found', 'Not found on GitHub, or this account can’t see it.');
    throw new GitHubError('validation', redactGitText(first.message ?? 'GitHub rejected the request.').slice(0, 300));
  }
  return body?.data as T;
}

// ---------------------------------------------------------------------------
// Cache

const cache = new Map<string, Map<string, {at:number; value:unknown}>>();
export function resetGitHubCache():void { cache.clear(); }
function invalidate(root:string, prefix?:string):void {
  const entries = cache.get(root); if (!entries) return;
  if (!prefix) { cache.delete(root); return; }
  for (const key of [...entries.keys()]) if (key.startsWith(prefix)) entries.delete(key);
}
async function cached<T>(root:string, key:string, ttl:number, refresh:boolean, load:() => Promise<T>):Promise<T> {
  let entries = cache.get(root);
  const hit = entries?.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttl) return hit.value as T;
  const value = await load();
  entries ??= new Map(); cache.set(root, entries);
  entries.set(key, {at: Date.now(), value});
  if (entries.size > 200) entries.delete(entries.keys().next().value!);
  return value;
}

// ---------------------------------------------------------------------------
// Repository

/** `owner`/`name`/`url` name the repository pull requests live in; `headOwner` owns the branch being pushed.
 *  They differ for a fork workflow (push to your fork, open the PR on `upstream`/`origin`), and then a PR's
 *  `head` must be `headOwner:branch`. */
interface Slug {owner:string; name:string; url:string; headOwner:string}
const splitWebUrl = (url:string) => url.replace('https://github.com/', '').split('/') as [string, string];
async function slug(root:string):Promise<Slug> {
  const status = await gitStatus(root);
  const url = status.remoteUrl;
  if (!url) throw new GitHubError('unavailable', 'This repository has no GitHub remote.');
  const [owner, name] = splitWebUrl(url);
  // A branch pushed to a fork remote opens its PR on the canonical repository: `upstream` (gh's convention), else `origin`.
  if (status.pushRemote) {
    for (const remote of ['upstream', 'origin']) {
      if (remote === status.pushRemote) break;
      const base = githubWebUrl((await localGit(root, ['config', '--get', `remote.${remote}.url`])).trim());
      if (base && base.toLowerCase() !== url.toLowerCase()) { const [baseOwner, baseName] = splitWebUrl(base); return {owner: baseOwner, name: baseName, url: base, headOwner: owner}; }
    }
  }
  return {owner, name, url, headOwner: owner};
}
/** The `head` a PR on `s` names for `branch`: `owner:branch` when the branch lives in another (fork) repository. */
export function pullHead(s:{owner:string; headOwner:string}, branch:string):string { return s.headOwner.toLowerCase() === s.owner.toLowerCase() ? branch : `${s.headOwner}:${branch}`; }
const repoPath = (s:Slug) => `repos/${encodeURIComponent(s.owner)}/${encodeURIComponent(s.name)}`;
const str = (value:unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const num = (value:unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const login = (value:unknown) => str((value as {login?:unknown} | null)?.login, 'ghost');

export async function repoInfo(root:string, refresh = false, viewer = false):Promise<GitHubRepo> {
  const real = await fs.realpath(root);
  const info = await cached<GitHubRepo>(real, 'repo', 5 * 60_000, refresh, async () => {
    const s = await slug(real);
    const raw = await request<Record<string, unknown>>(real, {method: 'GET', path: repoPath(s)});
    const methods:GitHubMergeMethod[] = [];
    if (raw.allow_merge_commit !== false) methods.push('merge');
    if (raw.allow_squash_merge !== false) methods.push('squash');
    if (raw.allow_rebase_merge !== false) methods.push('rebase');
    const permissions = raw.permissions as {push?:boolean; triage?:boolean; maintain?:boolean; admin?:boolean} | undefined;
    // #1331: the viewer's permissions gate the detail panel's controls; `allow_auto_merge` offers Auto-merge.
    const write = permissions?.push === true || permissions?.maintain === true || permissions?.admin === true;
    return {nameWithOwner: str(raw.full_name, `${s.owner}/${s.name}`), url: str(raw.html_url, s.url), defaultBranch: str(raw.default_branch, 'main'),
      mergeMethods: methods.length ? methods : ['merge'], viewerCanPush: permissions?.push !== false,
      ...(permissions ? {viewerPermissions: {merge: write, write, triage: write || permissions.triage === true}} : {}),
      ...(typeof raw.allow_auto_merge === 'boolean' ? {allowAutoMerge: raw.allow_auto_merge} : {})};
  });
  if (!viewer) return info;
  // #1317: the signed-in login (through this repository's account routing), so the PR pane can tell your own PR.
  // Read only when asked: it is a GraphQL POST, and background polling stays GET-only.
  const login = await cached(real, 'viewer', 30 * 60_000, refresh, () => graphql<{viewer?:{login?:unknown}}>(real, 'query{viewer{login}}', {}).then(data => str(data?.viewer?.login), () => ''));
  return login ? {...info, viewerLogin: login} : info;
}

// ---------------------------------------------------------------------------
// Pull requests

const MERGE_METHODS = new Set<GitHubMergeMethod>(['merge', 'squash', 'rebase']);
const mergeMethodOf = (value:unknown):GitHubMergeMethod => { const method = String(value ?? '').toLowerCase() as GitHubMergeMethod; return MERGE_METHODS.has(method) ? method : 'merge'; };
export function toPullRequest(raw:Record<string, unknown>):GitHubPullRequest {
  const head = (raw.head ?? {}) as Record<string, unknown>, base = (raw.base ?? {}) as Record<string, unknown>;
  const merged = raw.merged === true || !!raw.merged_at;
  const avatar = str((raw.user as {avatar_url?:unknown} | null)?.avatar_url);
  const headRepo = 'repo' in head ? head.repo === null ? null : str((head.repo as {full_name?:unknown} | undefined)?.full_name) || undefined : undefined;
  const autoMerge = raw.auto_merge as {merge_method?:unknown} | null | undefined;
  return {
    number: num(raw.number), nodeId: str(raw.node_id), title: str(raw.title), body: str(raw.body), url: str(raw.html_url),
    state: merged ? 'merged' : raw.state === 'closed' ? 'closed' : 'open', draft: raw.draft === true, author: login(raw.user),
    headRef: str(head.ref), headSha: str(head.sha), baseRef: str(base.ref),
    mergeable: typeof raw.mergeable === 'boolean' ? raw.mergeable : null, mergeableState: str(raw.mergeable_state, 'unknown'),
    additions: num(raw.additions), deletions: num(raw.deletions), changedFiles: num(raw.changed_files), commits: num(raw.commits),
    ...(Array.isArray(raw.labels) ? {labels:raw.labels.map(label=>str(label?.name)).filter(Boolean)} : {}),
    requestedReviewers: Array.isArray(raw.requested_reviewers) ? raw.requested_reviewers.map(login) : [],
    ...(Array.isArray(raw.requested_teams) ? {requestedTeams: requestedTeams(raw.requested_teams, base)} : {}),
    createdAt: str(raw.created_at), updatedAt: str(raw.updated_at),
    ...(avatar ? {avatarUrl: avatar} : {}), ...(headRepo !== undefined ? {headRepo} : {}), ...(str(base.sha) ? {baseSha: str(base.sha)} : {}),
    ...('auto_merge' in raw ? {autoMerge: autoMerge ? {method: mergeMethodOf(autoMerge.merge_method)} : null} : {}),
  };
}

/** #1331: teams asked to review, as `org/slug` (a team belongs to the base repository's organization). */
function requestedTeams(teams:unknown[], base:Record<string, unknown>):string[] {
  const org = str(((base.repo as {owner?:{login?:unknown}} | undefined)?.owner)?.login);
  return teams.map(team => str((team as {slug?:unknown} | null)?.slug)).filter(Boolean).map(slug => org ? `${org}/${slug}` : slug);
}

function prNumber(value:unknown):number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1e9) throw new GitHubError('validation', 'Choose a pull request.');
  return value;
}
function text(value:unknown, label:string, max = 65_000, required = true):string {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) throw new GitHubError('validation', `Enter ${label}.`);
  if (result.length > max) throw new GitHubError('validation', `The ${label} is too long.`);
  return result;
}

/** Repository activity, independent of the checked-out branch. Never send PR descriptions in the list. */
export async function pullRequestLog(root:string, page:number, refresh=false):Promise<PullLogPage> {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) throw new GitHubError('validation','Invalid pull request page.');
  const real=await fs.realpath(root);
  const remote=await slug(real);
  const repo=`${remote.owner}/${remote.name}`;
  return cached(real,`pull-log:${repo}:${page}`,30_000,refresh,async()=>{
    const rows=await request<Record<string,unknown>[]>(real,{method:'GET',path:`${repoPath(remote)}/pulls?state=all&sort=updated&direction=desc&per_page=30&page=${page}`});
    if(!Array.isArray(rows)) throw new GitHubError('unknown','Could not read the pull request list.');
    return {repo,more:rows.length===30,items:rows.map(raw=>{
      const {number,title,state,draft,author,headRef,headSha,baseRef,url,updatedAt}=toPullRequest(raw);
      return {number,title,state,draft,author,headRef,headSha,baseRef,url,updatedAt};
    })};
  });
}

export async function getPullRequest(root:string, number:number, refresh = false):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  return cached(real, `pr:${n}:head`, 15_000, refresh, async () => {
    const s = await slug(real);
    return toPullRequest(await request<Record<string, unknown>>(real, {method: 'GET', path: `${repoPath(s)}/pulls/${n}`}));
  });
}

/** #1331: the few issue facts a Linked items row shows. One REST read (`GET /repos/{o}/{r}/issues/{n}`), cached like a PR
 *  head. Kept small on purpose: the issues screen extends it. The same endpoint answers for a pull request number. */
export function toIssueSummary(raw:Record<string, unknown>):GitHubIssueSummary {
  const reason = str(raw.state_reason);
  return {
    number: num(raw.number), title: str(raw.title), url: str(raw.html_url), state: raw.state === 'closed' ? 'closed' : 'open',
    ...(reason === 'completed' || reason === 'not_planned' || reason === 'reopened' || reason === 'duplicate' ? {stateReason: reason} : {}),
    author: login(raw.user), comments: num(raw.comments), updatedAt: str(raw.updated_at),
    ...(raw.pull_request ? {isPullRequest: true} : {}),
  };
}
export async function getIssueSummary(root:string, number:number, refresh = false):Promise<GitHubIssueSummary> {
  const real = await fs.realpath(root);
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > 1e9) throw new GitHubError('validation', 'Choose an issue.');
  return cached(real, `issue:${number}:summary`, 30_000, refresh, async () => {
    const s = await slug(real);
    return toIssueSummary(await request<Record<string, unknown>>(real, {method: 'GET', path: `${repoPath(s)}/issues/${number}`}));
  });
}

function checkFromRun(run:Record<string, unknown>):GitHubCheck {
  const startedAt = str(run.started_at) || undefined, completedAt = str(run.completed_at) || undefined;
  const status = run.status === 'completed' ? 'completed' : run.status === 'in_progress' ? 'in_progress' : 'queued';
  const duration = startedAt && completedAt ? Date.parse(completedAt) - Date.parse(startedAt) : undefined;
  return {id: `check:${num(run.id)}`, name: str(run.name, 'Check'), kind: 'check', status, conclusion: status === 'completed' ? str(run.conclusion, 'neutral') : null,
    ...(startedAt ? {startedAt} : {}), ...(completedAt ? {completedAt} : {}), ...(duration !== undefined && duration >= 0 ? {durationMs: duration} : {}),
    ...(str(run.details_url) || str(run.html_url) ? {url: str(run.details_url) || str(run.html_url)} : {})};
}
function checkFromStatus(status:Record<string, unknown>):GitHubCheck {
  const state = str(status.state, 'pending');
  const pending = state === 'pending';
  const startedAt = str(status.created_at) || undefined, completedAt = pending ? undefined : str(status.updated_at) || undefined;
  const duration = startedAt && completedAt ? Date.parse(completedAt) - Date.parse(startedAt) : undefined;
  return {id: `status:${num(status.id)}`, name: str(status.context, 'Status'), kind: 'status', status: pending ? 'in_progress' : 'completed', conclusion: pending ? null : state,
    ...(startedAt ? {startedAt} : {}), ...(completedAt ? {completedAt} : {}), ...(duration !== undefined && duration >= 0 ? {durationMs: duration} : {}),
    ...(str(status.target_url) ? {url: str(status.target_url)} : {})};
}
export function summarizeChecks(items:GitHubCheck[]):GitHubChecks['summary'] {
  const summary = {passed: 0, failed: 0, pending: 0, skipped: 0};
  for (const item of items) {
    if (item.status !== 'completed') summary.pending++;
    else if (item.conclusion === 'success') summary.passed++;
    else if (item.conclusion === 'skipped' || item.conclusion === 'neutral' || item.conclusion === 'stale') summary.skipped++;
    else summary.failed++;
  }
  return summary;
}

/** The workflow behind a GitHub Actions check suite: a check is one job of one workflow for one trigger. */
export interface SuiteWorkflow {workflowId:string; name:string; event:string}
const idOf = (value:unknown):string => { const id = (value as {id?:unknown} | null | undefined)?.id; return typeof id === 'number' || typeof id === 'string' ? String(id) : ''; };
/** True when one check name shows up in more than one check suite: only then is it worth asking which workflow each suite ran. */
export function suitesShareNames(runs:Record<string, unknown>[]):boolean {
  const suites = new Map<string, string>();
  for (const run of runs) { const name = str(run.name), suite = idOf(run.check_suite), seen = suites.get(name); if (seen === undefined) suites.set(name, suite); else if (seen !== suite) return true; }
  return false;
}
export function workflowsBySuite(rows:unknown):Map<string, SuiteWorkflow> {
  const map = new Map<string, SuiteWorkflow>();
  for (const row of Array.isArray(rows) ? rows as Record<string, unknown>[] : []) {
    const suite = row.check_suite_id, workflow = row.workflow_id;
    if ((typeof suite === 'number' || typeof suite === 'string') && (typeof workflow === 'number' || typeof workflow === 'string')) map.set(String(suite), {workflowId: String(workflow), name: str(row.name), event: str(row.event)});
  }
  return map;
}
/** Which workflow each check suite ran, read only when a check name is shared across suites (one request, never on the common path); undefined when unread. */
export async function suiteWorkflows(cwd:string, base:string, sha:string, runs:Record<string, unknown>[]):Promise<Map<string, SuiteWorkflow> | undefined> {
  if (!suitesShareNames(runs)) return undefined;
  return request<{workflow_runs?:Record<string, unknown>[]}>(cwd, {method: 'GET', path: `${base}/actions/runs?head_sha=${sha}&per_page=100&exclude_pull_requests=true`}).then(body => workflowsBySuite(body?.workflow_runs), () => undefined);
}
/**
 * The newest check run of each check (#646). Re-runs, and a workflow that runs again on the same commit, replace the older run; same-named jobs of
 * different workflows, triggers or apps are separate checks, and carry the workflow's name (and trigger) when their names would otherwise read the same.
 * Without workflow facts (no name is shared across suites, or Actions could not be read) each check suite counts as its own, so no check is ever lost.
 */
export function latestCheckRuns(runs:Record<string, unknown>[], workflows?:Map<string, SuiteWorkflow>):GitHubCheck[] {
  const latest = new Map<string, {run:Record<string, unknown>; workflow?:SuiteWorkflow}>();
  for (const run of runs) {
    const name = str(run.name), suite = idOf(run.check_suite), workflow = workflows?.get(suite);
    // A suite Actions did not list (another app, or past the first 100 workflow runs) is keyed by app, but an Actions one keeps its own suite.
    const byApp = workflows && str((run.app as {slug?:unknown} | null | undefined)?.slug) !== 'github-actions';
    const key = workflow ? `workflow\0${workflow.workflowId}\0${workflow.event}\0${name}` : byApp ? `app\0${idOf(run.app)}\0${name}` : `suite\0${suite}\0${name}`;
    const prior = latest.get(key);
    if (!prior || num(run.id) > num(prior.run.id)) latest.set(key, {run, ...(workflow ? {workflow} : {})});
  }
  const kept = [...latest.values()].map(entry => ({...entry, check: checkFromRun(entry.run)}));
  const repeats = (label:(entry:typeof kept[number]) => string) => { const seen = new Map<string, number>(); for (const entry of kept) seen.set(label(entry), (seen.get(label(entry)) ?? 0) + 1); return (entry:typeof kept[number]) => (seen.get(label(entry)) ?? 0) > 1; };
  const sameName = repeats(entry => entry.check.name);
  for (const entry of kept) if (sameName(entry) && entry.workflow?.name) entry.check.name = `${entry.workflow.name} / ${entry.check.name}`;
  const sameLabel = repeats(entry => entry.check.name);
  for (const entry of kept) if (sameLabel(entry) && entry.workflow?.event) entry.check.name = `${entry.check.name} (${entry.workflow.event})`;
  return kept.map(entry => entry.check);
}

/** `headSha`: #1331 pins the checks to the head the pane shows while a newer push waits to be loaded; without it, the latest head. */
export async function listChecks(root:string, number:number, refresh = false, headSha?:unknown):Promise<GitHubChecks> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const pinned = typeof headSha === 'string' && /^[0-9a-f]{7,64}$/i.test(headSha) ? headSha : undefined;
  const head = pinned ?? (await getPullRequest(real, n, refresh)).headSha;
  return cached(real, `pr:${n}:checks:${head}`, 10_000, refresh, async () => {
    const s = await slug(real);
    const sha = encodeURIComponent(head);
    // Check runs page at 100: a monorepo PR can carry more, and a failure on page 2 must not read as "all passed".
    const checkRuns = async () => {
      const all:Record<string, unknown>[] = [];
      for (let page = 1; page <= 10; page++) {
        const body = await request<{total_count?:number; check_runs?:Record<string, unknown>[]}>(real, {method: 'GET', path: `${repoPath(s)}/commits/${sha}/check-runs?per_page=100&page=${page}`});
        const rows = Array.isArray(body?.check_runs) ? body.check_runs : [];
        all.push(...rows);
        if (rows.length < 100 || (typeof body?.total_count === 'number' && all.length >= body.total_count)) break;
      }
      return {check_runs: all};
    };
    const [runs, combined] = await Promise.all([
      checkRuns(),
      request<{statuses?:Record<string, unknown>[]}>(real, {method: 'GET', path: `${repoPath(s)}/commits/${sha}/status?per_page=100`}).catch(error => { if (error instanceof GitHubError && error.code === 'not_found') return {statuses: []}; throw error; }),
    ]);
    // Check runs of one workflow that ran more than once on this commit (a workflow_run trigger, a reopened pull request) are told apart by workflow, not suite.
    const runRows = runs?.check_runs ?? [];
    const items = [...latestCheckRuns(runRows, await suiteWorkflows(real, repoPath(s), sha, runRows)), ...(combined?.statuses ?? []).map(checkFromStatus)];
    const order = (check:GitHubCheck) => check.status !== 'completed' ? 1 : check.conclusion === 'success' ? 3 : check.conclusion === 'skipped' || check.conclusion === 'neutral' ? 4 : 0;
    items.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
    return {headSha: head, items, summary: summarizeChecks(items)};
  });
}

const FILE_PAGES = 3;
const FILE_STATUSES = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']);
export async function listFiles(root:string, number:number, refresh = false, headSha?:unknown):Promise<GitHubPullFiles> {
  const real = await fs.realpath(root); const n = prNumber(number);
  // #1317: the pane keeps the head the user reviewed after a push; a head's files never change, so a kept read serves it.
  const kept = typeof headSha === 'string' && headSha ? cache.get(real)?.get(`pr:${n}:files:${headSha}`) : undefined;
  if (kept && !refresh) return kept.value as GitHubPullFiles;
  const pr = await getPullRequest(real, n, refresh);
  return cached(real, `pr:${n}:files:${pr.headSha}`, 5 * 60_000, refresh, async () => {
    const s = await slug(real);
    const items:GitHubPullFile[] = [];
    let more = false;
    for (let page = 1; page <= FILE_PAGES; page++) {
      const rows = await request<Record<string, unknown>[]>(real, {method: 'GET', path: `${repoPath(s)}/pulls/${n}/files?per_page=100&page=${page}`});
      for (const row of Array.isArray(rows) ? rows : []) {
        const status = str(row.status, 'modified');
        items.push({path: str(row.filename), ...(str(row.previous_filename) ? {previousPath: str(row.previous_filename)} : {}),
          status: (FILE_STATUSES.has(status) ? status : 'modified') as GitHubPullFile['status'], additions: num(row.additions), deletions: num(row.deletions),
          ...(typeof row.patch === 'string' ? {patch: row.patch} : {}), ...(str(row.sha) ? {sha: str(row.sha)} : {})});
      }
      if (!Array.isArray(rows) || rows.length < 100) break;
      if (page === FILE_PAGES) more = true;
    }
    // A full last page only means "maybe more": the PR's own file count decides (exactly 300 files is complete).
    const truncated = more && (pr.changedFiles > 0 ? pr.changedFiles > items.length : true);
    return {headSha: pr.headSha, items, truncated};
  });
}

const THREAD_FIELDS = `id isResolved isOutdated path line originalLine diffSide viewerCanResolve viewerCanUnresolve viewerCanReply comments(first:100){pageInfo{hasNextPage endCursor} nodes{id databaseId body createdAt url author{login}}}`;
const THREADS_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{${THREAD_FIELDS}}}}}}`;
const THREAD_COMMENTS_QUERY = `query($id:ID!,$after:String){node(id:$id){... on PullRequestReviewThread{comments(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{id databaseId body createdAt url author{login}}}}}}`;
/** Page caps: 20 × 100 threads and 20 × 100 comments per thread — far past any real review, bounded against runaways. */
const THREAD_PAGES = 20, COMMENT_PAGES = 20;
type Page = {pageInfo?:{hasNextPage?:boolean; endCursor?:string | null}; nodes?:Record<string, unknown>[]};
const nextCursor = (page:Page | undefined) => page?.pageInfo?.hasNextPage === true && typeof page.pageInfo.endCursor === 'string' ? page.pageInfo.endCursor : undefined;
export async function listThreads(root:string, number:number, refresh = false):Promise<{items:GitHubReviewThread[]}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  return cached(real, `pr:${n}:threads`, 15_000, refresh, async () => {
    const s = await slug(real);
    const nodes:Record<string, unknown>[] = [];
    let after:string | undefined;
    for (let page = 0; page < THREAD_PAGES; page++) {
      const data = await graphql<{repository?:{pullRequest?:{reviewThreads?:Page}}}>(real, THREADS_QUERY, {owner: s.owner, name: s.name, number: n, ...(after ? {after} : {})});
      const threads = data?.repository?.pullRequest?.reviewThreads;
      nodes.push(...(threads?.nodes ?? []));
      after = nextCursor(threads);
      if (!after) break;
    }
    // Long threads: follow each thread's own comment cursor.
    for (const node of nodes) {
      const comments = node.comments as Page | undefined;
      let cursor = nextCursor(comments);
      if (!cursor || typeof node.id !== 'string') continue;
      const all = [...(comments?.nodes ?? [])];
      for (let page = 1; cursor && page < COMMENT_PAGES; page++) {
        const data = await graphql<{node?:{comments?:Page}}>(real, THREAD_COMMENTS_QUERY, {id: node.id, after: cursor});
        all.push(...(data?.node?.comments?.nodes ?? []));
        cursor = nextCursor(data?.node?.comments);
      }
      node.comments = {nodes: all};
    }
    return {items: nodes.map(node => ({
      id: str(node.id), path: str(node.path), line: typeof node.line === 'number' ? node.line : typeof node.originalLine === 'number' ? node.originalLine : null,
      side: node.diffSide === 'LEFT' ? 'LEFT' as const : 'RIGHT' as const, isResolved: node.isResolved === true, isOutdated: node.isOutdated === true,
      viewerCanResolve: node.viewerCanResolve === true, viewerCanUnresolve: node.viewerCanUnresolve === true, viewerCanReply: node.viewerCanReply !== false,
      comments: (((node.comments as {nodes?:Record<string, unknown>[]} | undefined)?.nodes) ?? []).map(comment => ({
        id: str(comment.id), databaseId: num(comment.databaseId), author: login(comment.author), body: str(comment.body), createdAt: str(comment.createdAt), url: str(comment.url),
      })),
    }))};
  });
}

/** Page number of a Link header relation (`rel="last"`, `rel="next"`), if present. */
export function linkPage(link:string | undefined, rel:string):number | undefined {
  for (const part of (link ?? '').split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="([^"]+)"/.exec(part.trim());
    if (match && match[2]!.split(/\s+/).includes(rel)) { const page = Number(/[?&]page=(\d+)/.exec(match[1]!)?.[1]); if (Number.isInteger(page) && page > 0) return page; }
  }
  return undefined;
}

/** A chronological (oldest-first) REST list, read so the NEWEST rows are never dropped: when there are more than
 *  `maxPages` pages, the last `maxPages` are read (via the Link header's `rel="last"`), not the first. */
async function newestPages(real:string, path:string, maxPages = 5):Promise<Record<string, unknown>[]> {
  const sep = path.includes('?') ? '&' : '?';
  const get = async (page:number) => {
    const response = await transport(real, {method: 'GET', path: `${path}${sep}per_page=100&page=${page}`});
    if (response.status < 200 || response.status >= 300) throw responseError(response);
    return {rows: Array.isArray(response.body) ? response.body as Record<string, unknown>[] : [], link: response.headers.link};
  };
  const first = await get(1);
  const last = linkPage(first.link, 'last');
  if (last !== undefined) {
    const from = Math.max(2, last - maxPages + 1);
    const pages = await Promise.all(Array.from({length: Math.max(0, last - from + 1)}, (_, i) => get(from + i)));
    const rows = [...(from === 2 ? first.rows : []), ...pages.flatMap(page => page.rows)];
    return rows.slice(-maxPages * 100);
  }
  // No Link header: walk forward while pages are full, keeping only the newest window.
  let rows = first.rows, page = 1, current = first;
  while (current.rows.length >= 100 && page < 50) { current = await get(++page); rows = [...rows, ...current.rows].slice(-maxPages * 100); }
  return rows;
}

const toIssueComment = (row:Record<string, unknown>):GitHubIssueComment => ({id: num(row.id), author: login(row.user), body: str(row.body), createdAt: str(row.created_at), url: str(row.html_url)});
export async function conversation(root:string, number:number, refresh = false):Promise<GitHubConversation> {
  const real = await fs.realpath(root); const n = prNumber(number);
  return cached(real, `pr:${n}:conversation`, 15_000, refresh, async () => {
    const s = await slug(real);
    const [comments, reviews] = await Promise.all([
      newestPages(real, `${repoPath(s)}/issues/${n}/comments`),
      newestPages(real, `${repoPath(s)}/pulls/${n}/reviews`),
    ]);
    return {
      comments: (Array.isArray(comments) ? comments : []).map(toIssueComment),
      reviews: (Array.isArray(reviews) ? reviews : []).map((row):GitHubReview => ({id: num(row.id), author: login(row.user), state: str(row.state), body: str(row.body), submittedAt: str(row.submitted_at) || null}))
        .filter(review => review.state !== 'PENDING'),
    };
  });
}

// ---------------------------------------------------------------------------
// Writes (each invalidates the PR's cache)

export async function addComment(root:string, number:number, body:unknown):Promise<GitHubIssueComment> {
  const real = await fs.realpath(root); const n = prNumber(number); const s = await slug(real);
  const row = await request<Record<string, unknown>>(real, {method: 'POST', path: `${repoPath(s)}/issues/${n}/comments`, body: {body: text(body, 'a comment')}});
  invalidate(real, `pr:${n}:`);
  return toIssueComment(row);
}

export async function addReviewComment(root:string, number:number, input:{path:unknown; line:unknown; side:unknown; body:unknown}):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const path = text(input.path, 'a file', 4096);
  if (typeof input.line !== 'number' || !Number.isInteger(input.line) || input.line < 1) throw new GitHubError('validation', 'Choose a line to comment on.');
  const side = input.side === 'LEFT' ? 'LEFT' : 'RIGHT';
  const pr = await getPullRequest(real, n, true); const s = await slug(real);
  await request(real, {method: 'POST', path: `${repoPath(s)}/pulls/${n}/comments`, body: {body: text(input.body, 'a comment'), commit_id: pr.headSha, path, line: input.line, side}});
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

export async function replyToThread(root:string, number:number, threadId:unknown, body:unknown):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  await graphql(real, `mutation($id:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id,body:$body}){comment{id}}}`, {id: text(threadId, 'a thread', 200), body: text(body, 'a reply')});
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

export async function resolveThread(root:string, number:number, threadId:unknown, resolved:boolean):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const mutation = resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
  await graphql(real, `mutation($id:ID!){${mutation}(input:{threadId:$id}){thread{id isResolved}}}`, {id: text(threadId, 'a thread', 200)});
  invalidate(real, `pr:${n}:threads`);
  return {ok: true};
}

export async function markReady(root:string, number:number):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const pr = await getPullRequest(real, n, true);
  if (!pr.draft) return pr;
  await graphql(real, `mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id isDraft}}}`, {id: pr.nodeId});
  invalidate(real, `pr:${n}:`);
  return getPullRequest(real, n, true);
}

export async function requestReviewers(root:string, number:number, reviewers:unknown):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const names = (Array.isArray(reviewers) ? reviewers : []).map(value => typeof value === 'string' ? value.trim().replace(/^@/, '') : '').filter(Boolean);
  if (!names.length || names.length > 15 || names.some(name => !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9._-]{1,100})?$/.test(name))) throw new GitHubError('validation', 'Enter GitHub usernames (or org/team) to request reviews from.');
  const users = names.filter(name => !name.includes('/')), teams = names.filter(name => name.includes('/')).map(name => name.split('/')[1]!);
  const s = await slug(real);
  await request(real, {method: 'POST', path: `${repoPath(s)}/pulls/${n}/requested_reviewers`, body: {reviewers: users, ...(teams.length ? {team_reviewers: teams} : {})}});
  invalidate(real, `pr:${n}:`);
  return getPullRequest(real, n, true);
}

/** A review lands on the head the reader was shown (`expectedHeadSha`, #1331): GitHub takes it as `commit_id`, and a head
 *  that moved since is refused here, so a review is never sent against commits nobody saw. Without it, the current head. */
/** `comments`: #1331 part 6's pending line comments (already shaped for GitHub by github-pr-code.ts), sent in this same
 *  review. With comments the summary is optional. */
export async function submitReview(root:string, number:number, event:unknown, body:unknown, expectedHeadSha?:unknown, comments?:ReadonlyArray<Record<string, unknown>>):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  if (event !== 'APPROVE' && event !== 'REQUEST_CHANGES' && event !== 'COMMENT') throw new GitHubError('validation', 'Choose Approve, Request changes or Comment.');
  const summary = text(body, 'a review summary', 65_000, event !== 'APPROVE' && !comments?.length);
  const expected = expectedHeadSha === undefined || expectedHeadSha === null || expectedHeadSha === '' ? undefined : text(expectedHeadSha, 'the head commit', 64);
  const pr = await getPullRequest(real, n, true); const s = await slug(real);
  if (expected !== undefined && pr.headSha.toLowerCase() !== expected.toLowerCase()) {
    invalidate(real, `pr:${n}:`);
    throw new GitHubError('conflict', `New commits were pushed to this pull request since you loaded it. The head is now ${pr.headSha.slice(0, 7)}, not ${expected.slice(0, 7)}. Load the new commits and review them first.`, 409);
  }
  await request(real, {method: 'POST', path: `${repoPath(s)}/pulls/${n}/reviews`, body: {event: event as GitHubReviewEvent, commit_id: expected ?? pr.headSha, ...(summary ? {body: summary} : {}), ...(comments?.length ? {comments} : {})}})
    .catch((error:unknown) => { throw reviewError(error); });
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

/** #1317: GitHub's 422 review refusals ("Unprocessable Entity: Can not approve your own pull request") in plain words. */
export function reviewError(error:unknown):unknown {
  if (!(error instanceof GitHubError) || error.code !== 'validation') return error;
  const text = error.message;
  const plain = /approve your own/i.test(text) ? 'You can’t approve your own pull request. Leave a comment instead.'
    : /request changes on your own/i.test(text) ? 'You can’t request changes on your own pull request. Leave a comment instead.'
    : /pending review/i.test(text) ? 'You already have a pending review on this pull request. Submit or discard it on GitHub, then try again.'
    : 'GitHub didn’t accept this review. Refresh the pull request and try again.';
  return new GitHubError('validation', plain, error.status);
}

/** Merge with the head SHA the user saw: GitHub refuses (409) if someone pushed since, so nothing unseen lands. */
export async function mergePullRequest(root:string, number:number, method:unknown, expectedHeadSha:unknown):Promise<GitHubMergeResult> {
  const real = await fs.realpath(root); const n = prNumber(number);
  if (method !== 'merge' && method !== 'squash' && method !== 'rebase') throw new GitHubError('validation', 'Choose a merge method.');
  const sha = text(expectedHeadSha, 'the head commit', 64);
  const repo = await repoInfo(real);
  if (!repo.mergeMethods.includes(method)) throw new GitHubError('validation', `This repository doesn’t allow ${method} merges.`);
  const s = await slug(real);
  const result = await request<Record<string, unknown>>(real, {method: 'PUT', path: `${repoPath(s)}/pulls/${n}/merge`, body: {merge_method: method, sha}})
    .catch((error:unknown) => {
      // #1317: 409 means the head moved past the one the user reviewed.
      if (error instanceof GitHubError && error.code === 'conflict') throw new GitHubError('conflict', 'New commits were pushed to this pull request since you loaded it. Load the new commits and review them before you merge.', error.status);
      throw error;
    });
  invalidate(real);
  return {merged: result?.merged === true, sha: str(result?.sha), message: str(result?.message, 'Merged.')};
}

// ---------------------------------------------------------------------------
// #1331: the pull request detail panel (rename, describe, close/reopen, draft, update branch, delete branch, auto-merge)

/** The PR as the detail panel reads it: how far the head is behind its base, what the viewer may do and what the
 *  repository allows. REST only (GET), so the panel's background poll never sends a POST. */
export async function getPullRequestDetail(root:string, number:number, refresh = false):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const [pr, repo] = await Promise.all([getPullRequest(real, n, refresh), repoInfo(real)]);
  let behindBy:number|null = null;
  if (pr.state === 'open' && pr.baseRef && pr.headSha) {
    behindBy = await cached(real, `pr:${n}:behind:${pr.baseSha ?? pr.baseRef}:${pr.headSha}`, 60_000, refresh, async () => {
      const s = await slug(real);
      const body = await request<{behind_by?:unknown}>(real, {method: 'GET', path: `${repoPath(s)}/compare/${encodeURIComponent(pr.baseRef)}...${encodeURIComponent(pr.headSha)}?per_page=1`});
      return typeof body?.behind_by === 'number' ? body.behind_by : null;
    }).catch(() => null);
  }
  const write = repo.viewerPermissions ?? {merge: repo.viewerCanPush, write: repo.viewerCanPush, triage: repo.viewerCanPush};
  return {...pr, behindBy, viewerPermissions: write,
    capabilities: {mergeMethods: repo.mergeMethods, autoMerge: repo.allowAutoMerge === true, updateBranch: true, deleteBranch: true}};
}

const RULES_QUERY = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){baseRef{branchProtectionRule{requiresConversationResolution}} reviewThreads(first:100){nodes{isResolved}}}}}`;
/** Whether the base branch's rules keep this PR from merging while conversations are unresolved. */
export async function mergeRules(root:string, number:number, refresh = false):Promise<GitHubMergeRules> {
  const real = await fs.realpath(root); const n = prNumber(number);
  return cached(real, `pr:${n}:rules`, 60_000, refresh, async () => {
    const s = await slug(real);
    type Rules = {repository?:{pullRequest?:{baseRef?:{branchProtectionRule?:{requiresConversationResolution?:boolean}|null}|null; reviewThreads?:{nodes?:{isResolved?:boolean}[]}}}};
    const data = await graphql<Rules>(real, RULES_QUERY, {owner: s.owner, name: s.name, number: n});
    const pull = data?.repository?.pullRequest;
    const requires = pull?.baseRef?.branchProtectionRule?.requiresConversationResolution === true;
    const unresolved = (pull?.reviewThreads?.nodes ?? []).filter(node => node?.isResolved !== true).length;
    return {requiresConversationResolution: requires, unresolvedThreads: unresolved, unresolvedThreadsBlockMerge: requires && unresolved > 0};
  });
}

/** `PATCH /pulls/{n}`: a new title or description, close or reopen (`state`), or a new base branch. */
export async function updatePullRequest(root:string, number:number, input:{title?:unknown; body?:unknown; state?:unknown; base?:unknown}):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const patch:Record<string, string> = {};
  if (input.title !== undefined) patch.title = text(input.title, 'a title', 256);
  if (input.body !== undefined) patch.body = text(input.body, 'a description', 65_000, false);
  if (input.state !== undefined) {
    if (input.state !== 'open' && input.state !== 'closed') throw new GitHubError('validation', 'Choose open or closed.');
    patch.state = input.state;
  }
  if (input.base !== undefined) patch.base = text(input.base, 'a base branch', 255);
  if (!Object.keys(patch).length) throw new GitHubError('validation', 'Nothing to change.');
  const s = await slug(real);
  const raw = await request<Record<string, unknown>>(real, {method: 'PATCH', path: `${repoPath(s)}/pulls/${n}`, body: patch});
  invalidate(real, `pr:${n}:`);
  return toPullRequest(raw);
}

export async function convertToDraft(root:string, number:number):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const pr = await getPullRequest(real, n, true);
  if (pr.draft || pr.state !== 'open') return pr;
  await graphql(real, `mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id isDraft}}}`, {id: pr.nodeId});
  invalidate(real, `pr:${n}:`);
  return getPullRequest(real, n, true);
}

/** GitHub's update-branch refusals in plain words: a head that moved, or a base that doesn't merge cleanly. */
export function updateBranchError(error:unknown):unknown {
  if (!(error instanceof GitHubError) || (error.code !== 'validation' && error.code !== 'conflict')) return error;
  const message = /expected.{0,20}(?:head|oid)|head.{0,12}(?:sha|ref|oid).{0,40}(?:match|changed)/i.test(error.message)
    ? 'New commits were pushed to this pull request since you loaded it. Load the new commits, then update the branch.'
    : /conflict|could not (?:be )?merge|not mergeable|merge.{0,10}failed/i.test(error.message)
      ? 'The base branch can’t be merged into this branch cleanly. Resolve the conflicts first.'
      : 'GitHub couldn’t update this branch. Refresh the pull request and try again.';
  return new GitHubError(error.code, message, error.status);
}

/** Bring the base into the head with a merge commit (`PUT update-branch`) or a rebase (GraphQL), pinned to the head shown. */
export async function updateBranch(root:string, number:number, method:unknown, expectedHeadSha:unknown):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  if (method !== 'merge' && method !== 'rebase') throw new GitHubError('validation', 'Choose merge or rebase.');
  const sha = text(expectedHeadSha, 'the head commit', 64);
  const s = await slug(real);
  const run = method === 'rebase'
    ? getPullRequest(real, n).then(pr => graphql(real, `mutation($id:ID!,$sha:GitObjectID!){updatePullRequestBranch(input:{pullRequestId:$id,expectedHeadOid:$sha,updateMethod:REBASE}){pullRequest{id}}}`, {id: pr.nodeId, sha}))
    : request(real, {method: 'PUT', path: `${repoPath(s)}/pulls/${n}/update-branch`, body: {expected_head_sha: sha}});
  await run.catch((error:unknown) => { throw updateBranchError(error); });
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

/** Delete the head branch on the host, only once the pull request is merged or closed. */
export async function deleteBranch(root:string, number:number):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const pr = await getPullRequest(real, n, true);
  if (pr.state === 'open') throw new GitHubError('validation', 'Merge or close the pull request before deleting its branch.');
  if (pr.headRepo === null) throw new GitHubError('not_found', 'The repository that held this branch was deleted.');
  const s = await slug(real);
  const repo = pr.headRepo ? `repos/${pr.headRepo.split('/').map(encodeURIComponent).join('/')}` : repoPath(s);
  const ref = pr.headRef.split('/').map(encodeURIComponent).join('/');
  await request(real, {method: 'DELETE', path: `${repo}/git/refs/heads/${ref}`}).catch((error:unknown) => {
    if (error instanceof GitHubError && error.code === 'validation') throw new GitHubError('validation', 'This branch was already deleted.', error.status);
    throw error;
  });
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

/** Arm or disarm auto-merge (GraphQL): the host merges once the branch rules pass. */
export async function setAutoMerge(root:string, number:number, enable:boolean, method?:unknown, expectedHeadSha?:unknown):Promise<{ok:true}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const pr = await getPullRequest(real, n, true);
  if (enable) {
    if (method !== undefined && method !== 'merge' && method !== 'squash' && method !== 'rebase') throw new GitHubError('validation', 'Choose a merge method.');
    const sha = typeof expectedHeadSha === 'string' && expectedHeadSha ? expectedHeadSha : undefined;
    await graphql(real, `mutation($id:ID!,$method:PullRequestMergeMethod,$sha:GitObjectID){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:$method,expectedHeadOid:$sha}){pullRequest{id}}}`,
      {id: pr.nodeId, method: String(method ?? 'merge').toUpperCase(), ...(sha ? {sha} : {})});
  } else {
    await graphql(real, `mutation($id:ID!){disablePullRequestAutoMerge(input:{pullRequestId:$id}){pullRequest{id}}}`, {id: pr.nodeId});
  }
  invalidate(real, `pr:${n}:`);
  return {ok: true};
}

/** Fetch a pull request's head into `refs/remotes/<remote>/pr/<n>` and name the branch to check it out on: the head
 *  branch's own name for a branch of this repository, `pr-<n>-<branch>` for a fork's. */
export async function fetchPullHead(root:string, number:number):Promise<{sha:string; branch:string; exists:boolean}> {
  const real = await fs.realpath(root); const n = prNumber(number);
  const [pr, s] = await Promise.all([getPullRequest(real, n, true), slug(real)]);
  const remotes = (await runGit(real, ['remote'])).split('\n').map(line => line.trim()).filter(Boolean);
  let remote = remotes.includes('origin') ? 'origin' : remotes[0];
  for (const name of remotes) {
    const url = githubWebUrl((await runGit(real, ['config', '--get', `remote.${name}.url`]).catch(() => '')).trim());
    if (url && url.toLowerCase() === s.url.toLowerCase()) { remote = name; break; }
  }
  if (!remote) throw new GitHubError('unavailable', 'This repository has no GitHub remote.');
  await runGit(real, ['fetch', '--quiet', '--no-tags', remote, `+refs/pull/${n}/head:refs/remotes/${remote}/pr/${n}`], 120_000)
    .catch((error:unknown) => { throw new GitHubError('network', `Couldn’t fetch the pull request: ${redactGitText(error instanceof Error ? error.message : String(error)).slice(0, 200)}`); });
  const sha = (await runGit(real, ['rev-parse', `refs/remotes/${remote}/pr/${n}`])).trim();
  const fork = !!pr.headRepo && pr.headRepo.toLowerCase() !== `${s.owner}/${s.name}`.toLowerCase();
  const branch = await gitBranchName(real, fork ? `pr-${n}-${pr.headRef}` : pr.headRef);
  const exists = await runGit(real, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
  return {sha, branch, exists};
}

/** Check the pull request out in this folder: its branch is created at the head, or switched to and fast-forwarded. */
export async function checkoutHere(root:string, number:number):Promise<{branch:string}> {
  const real = await fs.realpath(root);
  const head = await fetchPullHead(real, number);
  const fail = (error:unknown) => { throw new GitHubError('validation', redactGitText(error instanceof Error ? error.message : String(error)).split('\n').find(line => line.trim())?.slice(0, 240) || 'Git refused to switch branches.'); };
  if (!head.exists) { await runGit(real, ['switch', '-c', head.branch, head.sha], 60_000).catch(fail); return {branch: head.branch}; }
  await runGit(real, ['switch', head.branch], 60_000).catch(fail);
  await runGit(real, ['merge', '--ff-only', '--quiet', head.sha], 60_000).catch(() => {
    throw new GitHubError('conflict', `Switched to ${head.branch}, but it has commits the pull request doesn’t, so it wasn’t updated.`);
  });
  return {branch: head.branch};
}

// ---------------------------------------------------------------------------
// Create

function localGit(root:string, args:string[]):Promise<string> {
  return new Promise(resolve => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    const child = spawn('git', ['-C', root, ...args], {env: {...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0'}, stdio: ['ignore', 'pipe', 'ignore']});
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.stdout.setEncoding('utf8'); child.stdout.on('data', (chunk:string) => { if (out.length < 512 * 1024) out += chunk; });
    child.once('error', () => { clearTimeout(timer); resolve(''); });
    child.once('close', code => { clearTimeout(timer); resolve(code === 0 ? out : ''); });
  });
}

/** Title and body from the branch's own commits (those not on the base): one commit → its message, several → a bullet list. */
export async function prefillFromCommits(root:string, head:string, base:string, remote?:string):Promise<{title:string; body:string}> {
  const candidates = [...(remote ? [`refs/remotes/${remote}/${base}`] : []), `refs/heads/${base}`];
  let range = '';
  for (const ref of candidates) if ((await localGit(root, ['rev-parse', '--verify', '--quiet', ref])).trim()) { range = `${ref}..HEAD`; break; }
  const log = await localGit(root, ['log', '--no-merges', '--format=%s%x1f%b%x1e', '-n', '50', ...(range ? [range] : ['-n', '1', 'HEAD'])]);
  const commits = log.split('\x1e').map(entry => entry.trim()).filter(Boolean).map(entry => { const [subject = '', body = ''] = entry.split('\x1f'); return {subject: subject.trim(), body: body.trim()}; });
  const humanBranch = head.replace(/^[^/]+\//, '').replace(/[-_]+/g, ' ').trim();
  if (!commits.length) return {title: humanBranch ? humanBranch[0]!.toUpperCase() + humanBranch.slice(1) : head, body: ''};
  if (commits.length === 1) return {title: commits[0]!.subject, body: commits[0]!.body};
  return {title: humanBranch ? humanBranch[0]!.toUpperCase() + humanBranch.slice(1) : commits[commits.length - 1]!.subject,
    body: commits.slice().reverse().map(commit => `- ${commit.subject}`).join('\n')};
}

export async function createDraft(root:string, base?:unknown):Promise<GitHubCreateDraft> {
  const real = await fs.realpath(root);
  const status = await gitStatus(real);
  const head = status.detached ? '' : status.branch;
  const compare = status.remoteUrl && head ? `${status.remoteUrl}/compare/${encodeURIComponent(head)}?expand=1` : undefined;
  const unavailable = (reason:string):GitHubCreateDraft => ({available: false, reason, head, base: '', bases: [], title: '', body: '', needsPush: false, ...(compare ? {compareUrl: compare} : {})});
  if (status.detached) return unavailable('Check out a branch to create a pull request.');
  if (status.unborn || !head) return unavailable('Commit before creating a pull request.');
  if (!status.remoteUrl) return unavailable('This repository has no GitHub remote.');
  let repo:GitHubRepo, branches:string[] = [], existing:GitHubCreateDraft['existing'];
  try {
    repo = await repoInfo(real);
    const s = await slug(real);
    const [rows, open] = await Promise.all([
      cached(real, 'branches', 60_000, false, () => request<Record<string, unknown>[]>(real, {method: 'GET', path: `${repoPath(s)}/branches?per_page=100`})),
      request<Record<string, unknown>[]>(real, {method: 'GET', path: `${repoPath(s)}/pulls?state=open&head=${encodeURIComponent(`${s.headOwner}:${remoteBranch(status)}`)}&per_page=1`}),
    ]);
    branches = (Array.isArray(rows) ? rows : []).map(row => str(row.name)).filter(name => name && name !== head);
    const found = Array.isArray(open) ? open[0] : undefined;
    if (found) existing = {number: num(found.number), url: str(found.html_url), title: str(found.title)};
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : String(error));
  }
  const chosen = typeof base === 'string' && base.trim() ? base.trim() : repo.defaultBranch;
  const bases = [repo.defaultBranch, ...branches.filter(name => name !== repo.defaultBranch).sort()].filter((name, index, all) => all.indexOf(name) === index);
  const {title, body} = await prefillFromCommits(real, head, chosen, status.pushRemote);
  const needsPush = !status.upstream || (status.ahead ?? 0) > 0;
  return {available: true, head, base: chosen, bases, title, body, needsPush, ...(status.pushRemote ? {pushRemote: status.pushRemote} : {}), ...(existing ? {existing} : {}), ...(compare ? {compareUrl: compare} : {})};
}

/** The branch name on the push remote (a branch may track a differently named upstream). */
function remoteBranch(status:{branch:string; upstream?:string; pushRemote?:string}):string {
  return status.upstream && status.pushRemote && status.upstream.startsWith(`${status.pushRemote}/`) ? status.upstream.slice(status.pushRemote.length + 1) : status.branch;
}

/** Push the branch when needed (same locked path as the card's Push), then open the pull request. */
export async function createPullRequest(root:string, input:{base:unknown; title:unknown; body?:unknown; draft?:unknown; push?:unknown}):Promise<GitHubPullRequest> {
  const real = await fs.realpath(root);
  const title = text(input.title, 'a title', 256);
  const body = text(input.body, 'a description', 65_000, false);
  const base = text(input.base, 'a base branch', 255);
  let status = await gitStatus(real);
  if (status.detached || !status.branch) throw new GitHubError('validation', 'Check out a branch to create a pull request.');
  if (base === status.branch) throw new GitHubError('validation', 'Choose a base branch other than the one you’re on.');
  if (!status.upstream || (status.ahead ?? 0) > 0) {
    if (input.push === false) throw new GitHubError('validation', 'Push this branch before creating the pull request.');
    status = await pushGit(real, status.revision);
  }
  const s = await slug(real);
  const raw = await request<Record<string, unknown>>(real, {method: 'POST', path: `${repoPath(s)}/pulls`, body: {title, head: pullHead(s, remoteBranch(status)), base, body, draft: input.draft === true}});
  invalidate(real);
  return toPullRequest(raw);
}

// ---------------------------------------------------------------------------
// Pull request search (#1331): the Pull requests screen reads every folder's repository at once. The query terms, the
// row fields and their mapping are ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md).

export interface PullRequestSearchTarget {root:string; folderId:string}
/** Rows per repository: GitHub serves a hundred per request, so asking for ninety-nine costs one round trip. */
export const PULL_SEARCH_PAGE = 99;
const SEARCH_TTL = 30_000;
const SEARCH_REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const REVIEW_QUALIFIERS = {approved: 'approved', 'changes-requested': 'changes_requested', 'review-required': 'required', none: 'none'} as const;
/** Labels and logins cannot hold quotes; strip them so a value never injects a qualifier. */
const qualifierValue = (value:string) => `"${value.replaceAll('"', '').trim()}"`;
/** Qualifiers that would widen a search past the listed repositories, or away from pull requests. */
const SCOPE_QUALIFIER = /^-?(?:repo|org|user|owner|is|type|in:\w*repo|archived|fork|sort):/i;

/** The person's words with every qualifier that would reach past the listed repositories dropped. */
export function searchTerms(q:unknown):string {
  const raw = typeof q === 'string' ? q.slice(0, 200) : '';
  // Keep `is:draft` and the like out too: state and draft come from the menus, so the words only narrow.
  return raw.split(/\s+/).filter(term => term && !SCOPE_QUALIFIER.test(term)).join(' ');
}

/** `is:pr repo:o/r [state] [involvement] [filters] sort:updated-desc` + the person's words. */
export function buildPullRequestQuery(input:{repository:string; q?:unknown; state:PullRequestListState; involvement:PullRequestInvolvement; filters?:PullRequestListFilters}):string {
  if (!SEARCH_REPOSITORY.test(input.repository)) throw new GitHubError('validation', 'This repository name can’t be searched.');
  const filters = input.filters ?? {};
  const words = searchTerms(input.q);
  return [
    'is:pr',
    `repo:${input.repository}`,
    ...(input.state === 'open' ? ['is:open'] : []),
    ...(input.state === 'closed' ? ['is:closed', 'is:unmerged'] : []),
    ...(input.state === 'merged' ? ['is:merged'] : []),
    ...(input.involvement === 'authored' ? ['author:@me'] : []),
    ...(input.involvement === 'reviewing' ? ['review-requested:@me'] : []),
    ...(filters.labels ?? []).filter(label => typeof label === 'string' && label.trim()).slice(0, 10).map(label => `label:${qualifierValue(label)}`),
    ...(typeof filters.author === 'string' && filters.author.trim() ? [`author:${qualifierValue(filters.author.replace(/^@/, ''))}`] : []),
    ...(filters.draft === 'only' || filters.draft === 'hide' ? [`draft:${filters.draft === 'only'}`] : []),
    ...(filters.review && filters.review in REVIEW_QUALIFIERS ? [`review:${REVIEW_QUALIFIERS[filters.review]}`] : []),
    ...(filters.checks === 'passing' || filters.checks === 'failing' ? [`status:${filters.checks === 'passing' ? 'success' : 'failure'}`] : []),
    'sort:updated-desc',
    ...(words ? [words] : []),
  ].join(' ');
}

const ROW_FIELDS = `number title url state isDraft mergeable reviewDecision createdAt updatedAt additions deletions viewerDidAuthor headRefName baseRefName
  author{login avatarUrl ... on User{name}} labels(first:10){nodes{name color description}}
  reviewRequests(first:10){nodes{requestedReviewer{... on User{login}}}}
  commits(last:1){nodes{commit{statusCheckRollup{state}}}} repository{nameWithOwner}`;

/** One GraphQL request for a group of repositories: an aliased `search` per repository, so each pages and fails on its own. */
export function pullRequestSearchQuery(count:number):string {
  const vars = Array.from({length: count}, (_, i) => `$q${i}:String!,$a${i}:String`).join(',');
  const fields = Array.from({length: count}, (_, i) => `r${i}:search(query:$q${i},type:ISSUE,first:$first,after:$a${i}){pageInfo{hasNextPage endCursor} nodes{...Row}}`).join(' ');
  return `query($first:Int!,${vars}){viewer{login} ${fields}} fragment Row on PullRequest{${ROW_FIELDS}}`;
}

const enumOf = <T extends string>(value:unknown, map:Record<string, T>):T|undefined => typeof value === 'string' ? map[value] : undefined;
const CHECKS:Record<string, PullRequestChecksState> = {SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'pending', EXPECTED: 'pending'};
const MERGEABLE:Record<string, PullRequestMergeability> = {MERGEABLE: 'mergeable', CONFLICTING: 'conflicting', UNKNOWN: 'unknown'};
const DECISION:Record<string, PullRequestReviewDecision> = {APPROVED: 'approved', CHANGES_REQUESTED: 'changes-requested', REVIEW_REQUIRED: 'review-required'};
const nodesOf = (value:unknown):Record<string, unknown>[] => ((value as {nodes?:unknown} | null)?.nodes as unknown[] | undefined ?? []).filter((node):node is Record<string, unknown> => !!node && typeof node === 'object');

/** A GraphQL search node as a list row. Null for anything that is not a pull request. */
export function toPullRequestRow(node:Record<string, unknown>, folderId:string, viewer:string, host = 'github.com'):PullRequestRow|null {
  if (typeof node.number !== 'number' || typeof node.url !== 'string') return null;
  const author = node.author && typeof node.author === 'object' ? node.author as Record<string, unknown> : null;
  const rollup = (nodesOf(node.commits)[0]?.commit as {statusCheckRollup?:{state?:unknown}} | undefined)?.statusCheckRollup?.state;
  const requested = nodesOf(node.reviewRequests).map(request => str((request.requestedReviewer as {login?:unknown} | null)?.login).toLowerCase()).filter(Boolean);
  const mergeability = enumOf(node.mergeable, MERGEABLE), reviewDecision = enumOf(node.reviewDecision, DECISION), checksState = enumOf(rollup, CHECKS);
  return {
    folderId, host, repository: str((node.repository as {nameWithOwner?:unknown} | null)?.nameWithOwner), number: node.number, title: str(node.title), url: node.url,
    state: node.state === 'MERGED' ? 'merged' : node.state === 'CLOSED' ? 'closed' : 'open', isDraft: node.isDraft === true,
    ...(mergeability ? {mergeability} : {}), ...(reviewDecision ? {reviewDecision} : {}), ...(checksState ? {checksState} : {}),
    createdAt: str(node.createdAt), updatedAt: str(node.updatedAt), additions: num(node.additions), deletions: num(node.deletions),
    author: author ? {login: str(author.login, 'ghost'), avatarUrl: str(author.avatarUrl) || null, ...(typeof author.name === 'string' ? {name: author.name} : {})} : null,
    labels: nodesOf(node.labels).map(label => ({name: str(label.name), color: str(label.color) || null, ...(typeof label.description === 'string' ? {description: label.description} : {})})).filter(label => label.name),
    viewerReviewRequested: !!viewer && requested.includes(viewer.toLowerCase()),
    viewerDidAuthor: node.viewerDidAuthor === true,
    headBranch: str(node.headRefName), baseBranch: str(node.baseRefName),
  };
}

/** Repositories of one search request: the account `gh` routes a GraphQL call by is the owner of the cwd's repository. */
export interface SearchRepo {repository:string; folderId:string; root:string}

/** What one aliased search request gives back: rows, the next cursor per repository, per-repository errors, the viewer. */
export interface AliasedSearchAnswer<Row> {rows:Row[]; cursors:Record<string, string>; errors:Array<{folderId:string; repository:string; message:string}>; viewer:string}

/** One GraphQL request for a group of repositories, an aliased `search` (`r<i>`) per repository, so each pages and fails on
 *  its own. A whole-request failure fails every repository of the group; a failed alias only its own. */
export async function runAliasedSearch<Row>(group:SearchRepo[], query:string, variables:Record<string, unknown>, toRow:(node:Record<string, unknown>, repo:SearchRepo, viewer:string) => Row | null):Promise<AliasedSearchAnswer<Row>> {
  const cwd = group[0]!.root;
  const result:AliasedSearchAnswer<Row> = {rows: [], cursors: {}, errors: [], viewer: ''};
  let body:{data?:Record<string, unknown> | null; errors?:Array<{message?:string; type?:string; path?:unknown[]}>};
  try {
    body = await request(cwd, {method: 'POST', path: 'graphql', body: {query, variables}});
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const repo of group) result.errors.push({folderId: repo.folderId, repository: repo.repository, message});
    return result;
  }
  const data = body?.data ?? {};
  const failed = new Map<number, string>();
  for (const error of body?.errors ?? []) {
    const alias = typeof error.path?.[0] === 'string' ? /^r(\d+)$/.exec(error.path[0] as string) : null;
    const message = error.type === 'RATE_LIMITED' || /rate limit/i.test(error.message ?? '') ? 'GitHub rate limit reached. Try again in a few minutes.'
      : error.type === 'NOT_FOUND' ? 'Not found on GitHub, or this account can’t see it.' : redactGitText(error.message ?? 'GitHub rejected the search.').slice(0, 300);
    if (alias) failed.set(Number(alias[1]), message);
    else group.forEach((_, i) => { if (!data[`r${i}`]) failed.set(i, message); });
  }
  result.viewer = str((data.viewer as {login?:unknown} | null)?.login);
  group.forEach((repo, i) => {
    const page = data[`r${i}`] as Page | null | undefined;
    if (failed.has(i) || !page) { result.errors.push({folderId: repo.folderId, repository: repo.repository, message: failed.get(i) ?? 'GitHub didn’t answer for this repository.'}); return; }
    for (const node of page.nodes ?? []) { const row = node && toRow(node, repo, result.viewer); if (row) result.rows.push(row); }
    const next = nextCursor(page);
    if (next) result.cursors[repo.repository] = next;
  });
  return result;
}

async function searchGroup(group:SearchRepo[], input:PullRequestSearchInput, first:number):Promise<PullRequestSearchResult> {
  const variables:Record<string, unknown> = {first};
  group.forEach((repo, i) => {
    variables[`q${i}`] = buildPullRequestQuery({repository: repo.repository, q: input.q, state: input.state, involvement: input.involvement, ...(input.filters ? {filters: input.filters} : {})});
    const after = input.cursors?.[repo.repository];
    variables[`a${i}`] = typeof after === 'string' && after ? after : null;
  });
  const answer = await runAliasedSearch(group, pullRequestSearchQuery(group.length), variables, (node, repo, viewer) => toPullRequestRow(node, repo.folderId, viewer));
  return {rows: answer.rows, cursors: answer.cursors, errors: answer.errors, openOnly: [], viewers: answer.viewer ? {'github.com': answer.viewer} : {}};
}

/** The folders' repositories, once each (the first folder on a repository is the one its rows open through), in groups that
 *  share one GraphQL request: accounts are chosen per owner, so repositories of one owner share a request. With cursors
 *  (Load more), only the repositories that said they had more. Shared by the pull request and issue searches. */
export async function searchRepositoryGroups(targets:PullRequestSearchTarget[], cursors:Record<string, string>|undefined, errors:Array<{folderId?:string; repository?:string; message:string}>, resolved?:Map<string, string>):Promise<SearchRepo[][]> {
  const repos = new Map<string, SearchRepo>();
  const read = await Promise.all(targets.map(async target => {
    try {
      const real = await fs.realpath(target.root);
      const s = await slug(real);
      return {target, real, repository: `${s.owner}/${s.name}`};
    } catch (error) {
      return {target, error: error instanceof Error ? error.message : String(error)};
    }
  }));
  for (const entry of read) {
    if ('error' in entry) {
      // A folder that is no repository, or has no GitHub remote, simply has nothing to list.
      if (!/no GitHub remote|not a git repository/i.test(entry.error!)) errors.push({folderId: entry.target.folderId, message: entry.error!});
      continue;
    }
    resolved?.set(entry.target.folderId, entry.repository);
    const key = entry.repository.toLowerCase();
    if (!repos.has(key)) repos.set(key, {repository: entry.repository, folderId: entry.target.folderId, root: entry.real});
  }
  const wanted = [...repos.values()].filter(repo => !cursors || Object.keys(cursors).length === 0 || typeof cursors[repo.repository] === 'string')
    .sort((a, b) => a.repository.localeCompare(b.repository));
  const groups = new Map<string, SearchRepo[]>();
  for (const repo of wanted) {
    const key = routingEnabled() ? repo.repository.split('/')[0]!.toLowerCase() : '';
    groups.set(key, [...(groups.get(key) ?? []), repo]);
  }
  return [...groups.values()];
}

/** A cached read that is kept only when `keep` says so: a failed repository is not kept, and the next read asks again. */
async function cachedIf<T>(root:string, key:string, ttl:number, refresh:boolean, load:() => Promise<T>, keep:(value:T) => boolean):Promise<T> {
  const hit = cache.get(root)?.get(key);
  if (!refresh && hit && Date.now() - hit.at < ttl) return hit.value as T;
  const value = await load();
  if (keep(value)) await cached(root, key, ttl, true, async () => value);
  return value;
}

/** Pull requests across many folders. Folders on one repository are read once; one request per account, cached 30 s. */
export async function searchPullRequests(targets:PullRequestSearchTarget[], input:PullRequestSearchInput):Promise<PullRequestSearchResult> {
  const result:PullRequestSearchResult = {rows: [], cursors: {}, errors: [], openOnly: [], viewers: {}};
  const first = Math.min(PULL_SEARCH_PAGE, Math.max(1, Number.isInteger(input.first) ? input.first! : PULL_SEARCH_PAGE));
  const groups = await searchRepositoryGroups(targets, input.cursors, result.errors);
  const answers = await Promise.all(groups.map(async group => {
    const root = group[0]!.root;
    const key = `pr-search:${JSON.stringify({repos: group.map(repo => repo.repository), q: searchTerms(input.q), state: input.state, involvement: input.involvement, filters: input.filters ?? {}, cursors: group.map(repo => input.cursors?.[repo.repository] ?? ''), first})}`;
    return cachedIf(root, key, SEARCH_TTL, input.refresh === true, () => searchGroup(group, input, first), answer => !answer.errors.length);
  }));
  for (const answer of answers) {
    result.rows.push(...answer.rows);
    Object.assign(result.cursors, answer.cursors);
    result.errors.push(...answer.errors);
    Object.assign(result.viewers, answer.viewers);
  }
  return result;
}

const LABELS_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){labels(first:100,orderBy:{field:NAME,direction:ASC}){nodes{name color description}}}}`;
const AUTHORS_QUERY = `query($owner:String!,$name:String!,$q:String){repository(owner:$owner,name:$name){mentionableUsers(first:30,query:$q){nodes{login name avatarUrl}}}}`;
/** The repository's labels for the list's Labels filter. Cached 5 minutes. */
export async function repoLabels(root:string, refresh = false):Promise<PullRequestLabel[]> {
  const real = await fs.realpath(root);
  return cached(real, 'labels', 5 * 60_000, refresh, async () => {
    const s = await slug(real);
    const data = await graphql<{repository?:{labels?:unknown}}>(real, LABELS_QUERY, {owner: s.owner, name: s.name});
    return nodesOf(data?.repository?.labels).map(label => ({name: str(label.name), color: str(label.color) || null, ...(typeof label.description === 'string' ? {description: label.description} : {})})).filter(label => label.name);
  });
}
/** People who can be named as an author in the repository, matching `q`. Cached 5 minutes per search. */
export async function repoAuthors(root:string, q?:unknown, refresh = false):Promise<PullRequestActor[]> {
  const real = await fs.realpath(root);
  const query = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  return cached(real, `authors:${query}`, 5 * 60_000, refresh, async () => {
    const s = await slug(real);
    const data = await graphql<{repository?:{mentionableUsers?:unknown}}>(real, AUTHORS_QUERY, {owner: s.owner, name: s.name, q: query || null});
    return nodesOf(data?.repository?.mentionableUsers).map(user => ({login: str(user.login), avatarUrl: str(user.avatarUrl) || null, name: typeof user.name === 'string' ? user.name : null})).filter(user => user.login);
  });
}

/** Shared plumbing for sibling GitHub modules (github-ci.ts: CI logs, the repair loop, repository triggers):
 *  the same transport, error mapping and per-repository cache, so tests mock one seam (`setGitHubTransport`). */
export const githubApi = {
  request: <T = unknown>(cwd:string, req:GitHubRequest):Promise<T> => request<T>(cwd, req),
  slug: (root:string) => slug(root),
  repoPath: (s:{owner:string; name:string}) => repoPath(s as Slug),
  cached: <T>(root:string, key:string, ttl:number, refresh:boolean, load:() => Promise<T>):Promise<T> => cached(root, key, ttl, refresh, load),
  /** #1331: a cached read kept only when `keep` accepts it (a failed search is never kept). */
  cachedIf: <T>(root:string, key:string, ttl:number, refresh:boolean, load:() => Promise<T>, keep:(value:T) => boolean):Promise<T> => cachedIf(root, key, ttl, refresh, load, keep),
  /** #1331: a GraphQL read or write with the same error mapping as the pull request reads. */
  graphql: <T = unknown>(cwd:string, query:string, variables:Record<string, unknown>):Promise<T> => graphql<T>(cwd, query, variables),
  /** #1331: drop a repository's cached reads whose key starts with `prefix`. */
  invalidate: (root:string, prefix?:string):void => invalidate(root, prefix),
  prNumber: (value:unknown):number => prNumber(value),
};
