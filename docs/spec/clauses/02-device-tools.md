# Optional device tools in private Agent chat

<a id="mus-spec-02-1162u"></a>
#### MUS-SPEC-02-1162U: authorize each device capability independently
- Precondition: An employee has live Agent access and a workspace policy with specific assignments.
- Action: Change the active audience, personal plugin flag, browser switches and access ceiling.
- Expected result: Computer use requires an active matching grant and Full access. Public browsing separately requires an explicit assignment and both browser switches. Existing exact-host browser access remains available.
- Test: tests/device_tools.py::test_scoped_opt_in
- Environment: Synthetic Frappe users and workspace grants.
- Known gaps: No production account.
- Evidence: The independent grant flags were absent. On the working tree based on 58741f9a, `python -B tests/device_tools.py` passed all seven tests.

<a id="mus-spec-02-1162v"></a>
#### MUS-SPEC-02-1162V: request a tool only from the normal private turn
- Precondition: The desktop employee selects one device tool for a private Agent post.
- Action: Send the turn over MCP, replay the request and read history.
- Expected result: The assigned model sees the existing conversation and one tool. Only the fresh post returns the validated transient request. The normal ledger records the turn once. A replay or a history read never executes work or returns tool arguments.
- Test: tests/device_tools.py::test_private_post_and_replay
- Environment: Synthetic desktop bearer and scripted model.
- Known gaps: The desktop separately validates its own execution permissions.
- Evidence: The existing chat post rejected device_tools. On the working tree based on 58741f9a, `python -B tests/device_tools.py` passed all seven tests.

<a id="mus-spec-02-1162w"></a>
#### MUS-SPEC-02-1162W: inspect only an approved control after choosing the app in chat
- Precondition: A fresh computer request identifies an existing app and task.
- Action: Provide approved control text for that task, then retry, alter the request, revoke access or exceed the shared budget.
- Expected result: The same model can propose one click, single-line value or completion only for a matching request. The step cannot choose an app. No screen text or action arguments enter the usage ledger or history.
- Test: tests/device_tools.py::test_one_correlated_step
- Environment: Synthetic workspaces and responses.
- Known gaps: No native device execution.
- Evidence: The correlated step was unavailable. A separate negative test caught value changes targeting buttons. On the working tree based on 58741f9a, `python -B tests/device_tools.py` passed all seven tests.

## Verification

All 56 isolated scripts passed, covering 343 tests with zero skips and the tenant assertions. Disposable MariaDB and PostgreSQL sites synced both grant fields and the private usage ledger. Both verified normal Agent posts, a single correlated control request, repeated requests without another action, browser search, permission revocation, shared usage accounting and cross-employee and workspace isolation. After rollback, all 18 synthetic records on each database were confirmed absent. The database exercises used real ORM reads and writes, simulated authentication and model responses and an outer rollback-only transaction. They did not run native controls or browse remote sites.
