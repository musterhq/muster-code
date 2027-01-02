import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ManagedSession } from '../src/main/enterprise/session.ts';
import { allowanceLine, allowanceSentence, allowanceSpent, allowanceUsage } from '../src/enterprise/allowance.ts';

const python = process.platform === 'win32' ? 'python' : 'python3';
const frappeTest = (file: string, ...cases: string[]) => execFileSync(python, ['-B',
  fileURLToPath(new URL(`../../../integrations/frappe/muster_enterprise/tests/${file}`, import.meta.url)), ...cases]);

// Spec: MUS-SPEC-17-1338A (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338a)
test('#1338 a model call reserves a token bound and settles to the reported usage', () => {
  frappeTest('token_budgets.py', 'Budgets.test_reserve_then_settle_to_reported_usage', 'Budgets.test_provider_errors_are_sorted_for_retry');
});

// Spec: MUS-SPEC-17-1338B (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338b)
test('#1338 chat and background work have separate daily allowances', () => {
  frappeTest('token_budgets.py', 'Budgets.test_chat_and_background_are_separate_daily_allowances');
});

// Spec: MUS-SPEC-17-1338C (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338c)
test('#1338 cost comes from the per-model price table, with money allowances and a monthly workspace cap', () => {
  frappeTest('token_budgets.py', 'Budgets.test_cost_per_model_and_money_allowances', 'Budgets.test_workspace_monthly_cap');
});

// Spec: MUS-SPEC-17-1338D (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338d)
test('#1338 every budget check runs inside the budget lock and the meter shows tokens or money', () => {
  frappeTest('token_budgets.py', 'Budgets.test_every_check_runs_inside_the_budget_lock', 'Budgets.test_display_counter_keeps_tokens_and_adds_money');
  const tokens = { used: 8100, limit: 10000, day: '2027-01-02' };
  assert.equal(allowanceSentence(tokens, 'en-IN'), "You've used 8,100 of your 10,000 daily chat tokens");
  assert.equal(allowanceLine(tokens, 'en-IN'), 'Daily chat allowance · 8,100 of 10,000 tokens used');
  assert.equal(allowanceUsage(tokens), 81);
  const money = { ...tokens, used: 100, spent: 420, allowance: 500, currency: 'INR' };
  assert.equal(allowanceSentence(money, 'en-IN'), "You've used ₹420 of your ₹500 daily chat allowance");
  assert.equal(allowanceLine(money, 'en-IN'), 'Daily chat allowance · ₹420 of ₹500 used');
  assert.equal(allowanceUsage(money), 84);
  assert.equal(allowanceSpent({ ...money, spent: 500 }), true);
  assert.equal(allowanceSpent(money), false);
});

// Spec: MUS-SPEC-17-1338G (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338g)
test('#1338 the desktop keeps a complete money pair and passes the plain allowance sentence through', async () => {
  let payload: unknown;
  let refusal = '';
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop', mcp: true } };
    if (url.endsWith('.get_token')) return { access_token: 'synthetic' };
    const { method, params, id } = JSON.parse(String(init.body));
    if (method === 'initialize') return { id, result: { protocolVersion: '2025-11-25' } };
    if (method === 'notifications/initialized') return {};
    const call = params.arguments.method;
    if (call.endsWith('.post')) return { id, result: { isError: true, content: [{ type: 'text', text: refusal + ' [private trace]' }] } };
    const data = call.endsWith('.home') ? { user: 'employee', workspaces: [{ id: 'work', name: 'Work', agent: true }] } : { rows: [], budget: payload };
    return { id, result: { structuredContent: { result: { site_id: 'north', ...data } } } };
  });
  const start = await session.begin('https://studio.example');
  await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  const args = { workspace: 'work', visibility: 'Agent', conversation: crypto.randomUUID() };
  const base = { day: '2027-01-02', used: 100, limit: 10000 };
  payload = { ...base, spent: 420, allowance: 500, currency: 'INR' };
  assert.deepEqual((await session.call('messages', args) as any).budget, payload);
  for (payload of [{ ...base, spent: 420, allowance: 500 }, { ...base, spent: 420, allowance: 0, currency: 'INR' },
    { ...base, spent: -1, allowance: 500, currency: 'INR' }, { ...base, spent: 420, allowance: 500, currency: 'rupees' }])
    assert.deepEqual((await session.call('messages', args) as any).budget, base);
  for (refusal of ["You've used ₹420 of your ₹500 daily chat allowance.", "You've used 8,100 of your 10,000 daily chat tokens.",
    'This workspace has used ₹9,800 of its ₹10,000 monthly allowance.'])
    await assert.rejects(session.call('post', { ...args, body: 'hi', request_id: crypto.randomUUID() }),
      (e: Error) => e.message === refusal);
});

// Spec: MUS-SPEC-17-1338E (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338e)
test('#1338 a 24/7 agent out of background allowance waits for the next day and tells its owner', () => {
  frappeTest('token_budgets.py', 'Residents');
});

// Spec: MUS-SPEC-17-1338F (docs/spec/clauses/17-usage-cost-and-ledger.md#mus-spec-17-1338f)
test('#1338 byte-based rows stay readable and today carries over at one unit per token', () => {
  frappeTest('token_budgets.py', 'Migration');
  frappeTest('patches.py');
});

// Spec: MUS-SPEC-14-1338A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338a)
test('#1338 automatic orders run one deduplicated job per rule on the long queue', () => {
  frappeTest('automatic_order_jobs.py', 'Jobs.test_tick_enqueues_one_long_job_per_rule', 'Jobs.test_awaiting_approval_is_not_reprocessed');
});

// Spec: MUS-SPEC-14-1338B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338b)
test('#1338 temporary provider and code host errors retry with backoff; only refusals block', () => {
  frappeTest('automatic_order_jobs.py', 'Jobs.test_only_real_refusals_block', 'Jobs.test_temporary_errors_retry_with_backoff_and_log_ids_only');
});

// Spec: MUS-SPEC-14-1338C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338c)
test('#1338 nothing merges to the default branch without a person unless an admin opts the rule out', () => {
  frappeTest('automatic_order_jobs.py', 'Jobs.test_model_review_then_a_person_before_merge', 'Gate');
});

// Spec: MUS-SPEC-14-1338D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1338d)
test('#1338 the merge request reaches the rule owner on the existing Inbox approval card', async () => {
  frappeTest('automatic_order_jobs.py', 'InboxCard');
  const root = new URL('../', import.meta.url);
  const outfile = fileURLToPath(new URL('dist/tests/enterprise-merge-approval-1338-dom.mjs', root));
  await build({
    entryPoints: [fileURLToPath(new URL('tests/enterprise-merge-approval-1338-dom.tsx', root))],
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', loader: { '.css': 'empty' }, jsx: 'automatic',
  });
  assert.equal(spawnSync(process.execPath, [outfile], { stdio: 'inherit' }).status, 0);
});

test('#1338 the Frappe suites that now reserve and settle on the token ledger still pass', () => {
  for (const file of ['chat_budget.py', 'task_wake.py', 'event_watch.py', 'resident.py', 'project_worker.py', 'discussion.py',
    'project_messages.py', 'device_tools.py', 'mattermost_inbox.py', 'mattermost_routing.py', 'provider_transport.py',
    'automatic_orders.py', 'flow_review_access.py', 'work_guidance.py'])
    frappeTest(file);
});
