# Per-user workspace models

<a id="mus-spec-02-1162ae"></a>
#### MUS-SPEC-02-1162AE: Route only the intended user's authorized workspace chat
- Precondition: Two people can use the same workspace model. One has a lower personal budget and an enabled assignment for a second model.
- Action: Read workspace settings and resolve a chat as each person. Revoke model access, disable the assignment and deny the workspace capability.
- Expected result: Only an exact active assignment changes the model. An unavailable assigned provider blocks that chat without silently using the default. Inactive assignments restore normal workspace routing. No assignment creates workspace membership, raises the budget or overrides a denial. Only System Managers can maintain assignments and changes invalidate access after commit.
- Test: tests/model_assignments.py::test_model_routing
- Environment: Synthetic Frappe grants, roles and providers. No model traffic.
- Known gaps: No production deployment.
- Evidence: Main returned the workspace default instead of the assigned model. The bench environment passed both tests in `python -B tests/model_assignments.py` and 336 existing tests across 55 offline scripts including tenant assertions. Disposable MariaDB and PostgreSQL sites passed schema sync, System Manager permissions, unique user/workspace pairs, budget and membership checks, provider revocation and restoration of the default. All four synthetic records per site were rolled back.
