# Work app branding and labels

<a id="mus-spec-02-1162ab"></a>
#### MUS-SPEC-02-1162AB: System Managers customize work labels without changing access or identity
- Precondition: Two sites use the original display labels and a workspace has an assigned agent.
- Action: Save translated labels as a System Manager, open the employee home, clear a label and try invalid or duplicate labels and an unauthorized change.
- Expected result: Only valid overrides appear in the authenticated site's home. Blank fields keep defaults. Agent names, account, permissions and identifiers stay unchanged. Only System Managers can write the fields and publish the two built-in team widgets. Both widgets start off and grant no additional permissions. Invalid stored configuration falls back to defaults without echoing unsafe input.
- Test: tests/branding.py::test_authenticated_home
- Environment: Synthetic Frappe accounts and isolated local databases.
- Known gaps: No production user accounts or deployment.
- Evidence: The original worktree lacked the tab and home fields and accepted invalid labels. On the working tree based on d7d504ff, `python -B tests/branding.py` passed all four workflows. The 57 isolated scripts passed 347 tests with zero skips and the tenant assertions.

## Local database verification

Both MariaDB and PostgreSQL synced the 33 optional labels and two default-off widget checkboxes on Muster Settings. The checks verified System Manager permissions, real saves and reloads, the home projection under a synthetic employee identity, Hindi, Tamil and Gujarati labels, duplicate and unsafe input rejection, clearing one override and switching off one widget independently. Original settings were verified unchanged after rollback. These tests did not contact an external server.
