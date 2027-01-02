import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The Frappe engine and oversight suites use an in-file Frappe stub; no site, network or sign-in.
const python = process.platform === 'win32' ? 'python' : 'python3';
const suite = (file: string, ...names: string[]) => execFileSync(python, ['-B', fileURLToPath(
  new URL(`../../../integrations/frappe/muster_enterprise/tests/${file}`, import.meta.url)), ...names], { stdio: 'pipe' });

// Spec: MUS-SPEC-13-1338A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338a)
test('only the owner, a project lead or a System Manager can retry, resume, cancel, approve or send back delegated work', () => {
  suite('project_delegation.py', 'Oversight.test_only_owner_project_lead_or_system_manager_may_act',
    'Oversight.test_retry_resume_and_cancel_move_the_work_and_wake_the_parent',
    'Oversight.test_people_approve_or_send_back_held_reviews');
});

// Spec: MUS-SPEC-13-1338B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338b)
test('temporary provider errors are retried three times with growing waits, then the work needs attention', () => {
  suite('project_delegation.py', 'Oversight.test_temporary_provider_errors_retry_three_times_with_backoff_then_need_a_person');
  suite('project_worker.py', 'Worker.test_only_temporary_provider_errors_are_retried',
    'Worker.test_failed_turn_retries_a_temporary_outage_and_pauses_anything_else');
});

// Spec: MUS-SPEC-13-1338C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338c)
test('a parent waits in its own state and a cancelled part no longer holds it', () => {
  suite('project_delegation.py', 'Oversight.test_waiting_parent_is_not_claimable_and_wakes_when_parts_settle');
  suite('project_worker.py', 'Worker.test_waiting_for_children');
});

// Spec: MUS-SPEC-13-1338D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338d)
// Spec: MUS-SPEC-13-1338E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338e)
test('every stuck or held item carries a plain reason', () => {
  suite('project_delegation.py', 'Oversight.test_errors_pause_with_a_plain_reason_and_held_reviews_wait_for_you');
  suite('project_worker.py', 'Worker.test_hold_or_invalid_output_stays_in_review');
});

// Spec: MUS-SPEC-13-1338F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338f)
test('admins and project leads read the delegation ledger as metadata only', () => {
  suite('project_delegation.py', 'Oversight.test_reports_are_scoped_metadata_for_system_managers_and_project_leads',
    'Oversight.test_desk_permission_hooks_open_the_ledger_read_only_to_admins_and_leads',
    'Controllers.test_doctype_definitions_are_private_and_keyed');
});

// Spec: MUS-SPEC-13-1338G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338g)
test('the Orchestrator feed shows the newest delegation events', () => {
  suite('project_delegation.py', 'Oversight.test_feed_shows_the_newest_events_oldest_first');
});

// Spec: MUS-SPEC-13-1338H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338h)
test('the Orchestrator room lists only the owner\'s stuck and held work with its reason', () => {
  suite('project_delegation.py', 'Oversight.test_orchestrator_rows_list_only_the_owners_stuck_and_held_work');
});

// Spec: MUS-SPEC-13-1338M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1338m)
test('the Python evidence checker gives the expected answer for every shared case', () => {
  suite('evidence_vectors.py');
});

test('the full Frappe delegation, worker and room suites pass', () => {
  suite('project_delegation.py');
  suite('project_worker.py');
  suite('project_room.py');
});
