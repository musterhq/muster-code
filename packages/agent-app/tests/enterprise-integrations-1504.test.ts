import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Each case runs named Python unittest cases of the vendored Frappe app (standard library only; the provider fakes
// in integrations/frappe/muster_enterprise/tests/fakes run in-process on 127.0.0.1). A failing case exits non-zero.
const python = process.platform === 'win32' ? 'python' : 'python3';
const tests = new URL('../../../integrations/frappe/muster_enterprise/tests/', import.meta.url);
const run = (file: string, ...cases: string[]) =>
  execFileSync(python, ['-B', fileURLToPath(new URL(file, tests)), ...cases], { stdio: 'pipe', timeout: 120_000 });

// Spec: MUS-SPEC-13-1504A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504a)
test('a new Gmail message wakes the agent into the private Inbox once, through the real readers and model call', () => {
  run('integrations_fakes.py', 'WakeLoop.test_new_gmail_message_wakes_the_agent_into_the_private_inbox');
});

// Spec: MUS-SPEC-13-1504B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504b)
test('a burst of Gmail or Google Chat messages is summarised oldest first with no gaps and no duplicates', () => {
  run('integrations_fakes.py', 'WakeLoop.test_a_burst_of_mail_is_read_oldest_first_with_no_gaps_and_no_duplicates',
    'WakeLoop.test_a_burst_of_google_chat_messages_is_read_oldest_first');
});

// Spec: MUS-SPEC-13-1504C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504c)
test('a revoked Google grant backs off, leaves one content-free admin Error Log and causes no retry storm', () => {
  run('integrations_fakes.py', 'WakeLoop.test_a_revoked_grant_backs_off_logs_once_for_the_admin_and_does_not_storm');
});

// Spec: MUS-SPEC-13-1504D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504d)
test('one dead grant does not delay the same employee\'s other watches', () => {
  run('integrations_fakes.py', 'WakeLoop.test_one_dead_grant_does_not_delay_the_employees_other_watches');
});

// Spec: MUS-SPEC-13-1504E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504e)
test('prompt injection in an email reaches no tool and sends nothing, even with a gullible model', () => {
  run('integrations_fakes.py', 'UntrustedContent.test_prompt_injection_in_mail_reaches_no_tool_and_sends_nothing');
});

// Spec: MUS-SPEC-13-1504F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504f)
test('employee A\'s mail never reaches employee B, B\'s agent or B\'s Inbox', () => {
  run('integrations_fakes.py', 'Isolation.test_employee_a_mail_never_reaches_employee_b_or_b_agent');
});

// Spec: MUS-SPEC-13-1504G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504g)
test('a model outage costs one call per Mattermost mention run and backs the job off', () => {
  run('integrations_fakes.py', 'MattermostStorm.test_model_outage_costs_one_call_and_backs_the_job_off');
});

// Spec: MUS-SPEC-13-1504H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504h)
test('a delegated report that quotes an address is accepted, and only a line-leading tag is refused', () => {
  run('project_delegation.py', 'Delegation.test_a_report_that_quotes_an_address_is_accepted_but_a_leading_tag_is_not');
});

// Spec: MUS-SPEC-13-1504I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504i)
test('the Orchestrator feed keeps the newest events when a project is over the limit', () => {
  run('project_delegation.py', 'Delegation.test_feed_keeps_the_newest_events_when_over_the_limit');
});

// Spec: MUS-SPEC-13-1504J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504j)
test('a resident backs off during a provider outage, and a budget pause is logged for the admin', () => {
  run('resident.py', 'ResidentCase.test_provider_outage_backs_off_and_a_budget_pause_is_logged');
});

// Spec: MUS-SPEC-13-1504K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504k)
test('a parent\'s wake after approval is queued before the commit so the closing rollback cannot drop it', () => {
  run('project_worker.py', 'Worker.test_parent_wake_is_queued_before_the_commit_so_the_closing_rollback_cannot_drop_it');
});

// Spec: MUS-SPEC-13-1504L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504l)
test('dispatch, capacity and budget queries get composite indexes on install and every migrate', () => {
  run('scheduler_indexes.py');
});

// Spec: MUS-SPEC-13-1504M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1504m)
test('a wake job left started by a dead worker is released and queued again', () => {
  run('event_watch.py', 'EventWatch.test_a_wake_left_started_by_a_dead_worker_is_released_and_requeued');
});
