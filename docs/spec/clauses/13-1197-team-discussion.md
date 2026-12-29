# 13-1197 Team Discussion in Projects

<a id="mus-spec-13-1197a"></a>
#### MUS-SPEC-13-1197A: Team discussion keeps the draft on failure, refreshes live and never duplicates a committed post

- Precondition: A signed-in employee has an open shared Discussion in a workspace with team access.
- Action: Send a Team post whose delivery times out after the server commits it. Let a teammate post. Then send a post that fails and retry it.
- Expected result: The workspace and Discussion stay open. The draft stays with an alert. The committed post appears once and its failure clears. The teammate message appears within 4 seconds without reopening. A retry reuses the same `request_id`. Only the current server contracts are used: `home`, `messages` and `post` with `visibility: 'Team'`.
- Test: `packages/agent-app/src/enterprise/WorkDiscussion.test.ts::Team discussion keeps the draft on failure, refreshes live and never duplicates a committed post`
- Environment: Local isolated workflow test in headless Chromium (`MUSTER_SIM_CHROME`).
- Known gaps: No live employee account. Not run in the authoring sandbox because Chromium aborts there.
- Evidence: pending local run.
