# Centrally assigned work skills

<a id="mus-spec-02-1162s"></a>
#### MUS-SPEC-02-1162S: list only skills assigned to the authenticated employee
- Precondition: A site administrator assigns content to a workspace, a user group and individual employees. An employee has live Agent access.
- Action: Read skills under different identities, revoke a group or workspace, disable a skill and try a malformed assignment.
- Expected result: Each request checks the active bearer, current workspace and group memberships. Only enabled, applicable instructions and explicitly granted personal options are returned. A missing grant gives no permissions. No audience, employee or plugin execution details are returned. Only administrators can maintain valid assignments. A change invalidates the workspace access version after commit.
- Test: tests/enterprise_skills.py::test_scoped_catalog
- Environment: Synthetic Frappe users and roles, plus two disposable local Frappe databases. No provider calls.
- Known gaps: No deployed tenant or live login.
- Evidence: Before implementation, the catalogue and assignment controllers were absent. On the working tree based on d817a705, `python -B tests/enterprise_skills.py` passed all four cases using the authenticated `api.skills` entry point. All 55 offline scripts passed, including 336 unit tests with zero skips and the tenant assertions.

## Local database checks

MariaDB and PostgreSQL both loaded the two DocTypes with System Manager permissions. Both exercised real workspace, group and assignment queries, including duplicate grants, unassigned workspaces, a group member without workspace access, assignment revocation and disabled skills. Each database rolled back all 11 temporary records and verified their absence. The transport identity, site settings and model resolver were simulated for these database checks. The unit suite separately exercises bearer rejection and employee restrictions.
