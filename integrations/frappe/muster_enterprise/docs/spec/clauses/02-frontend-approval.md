# Approved local frontend builds

<a id="mus-spec-02-1162ac"></a>
#### MUS-SPEC-02-1162AC: approve one local frontend by exact digest
- Precondition: A site uses the built-in desktop frontend. A System Manager has reviewed a local frontend build.
- Action: Save its display name and lowercase SHA-256 digest, enable it, then revoke approval and change sites.
- Expected result: Only System Managers can approve an exact build. The authenticated home exposes a name and digest for the current active approval only. Disabled, missing or malformed approval returns null. Changes invalidate the access version after commit. URLs, paths, commands and arbitrary options are never part of the approval.
- Test: tests/frontend_approval.py::test_scoped_frontend
- Environment: Isolated site identities and local Frappe databases.
- Known gaps: Verifying folder bytes and loading the frontend are desktop responsibilities.
- Evidence: The initial tests found no frontend fields or home approval. After the change, `python -B tests/frontend_approval.py` passed all three tests on the working tree based on 06078e69.

<a id="mus-spec-02-1162ad"></a>
#### MUS-SPEC-02-1162AD: advertise Flow approvals only to eligible employee identities
- Precondition: The same workspace provides read tools and change proposals. Administrator and an employee both have workspace access.
- Action: Read the home and catalogue for both principals, then request pending approvals through the authenticated desktop and model transport.
- Expected result: Administrator retains permitted reads. Tools requiring employee approval are omitted for both registered and built-in functions. Direct approval requests from blocked identities and model or other clients remain forbidden. Eligible employees retain the direct desktop path.
- Test: tests/flow_review_access.py::test_approval_capability
- Environment: Synthetic role, model and workspace fixtures.
- Known gaps: No production sign-in or approval writes.
- Evidence: Initially Administrator received a built-in write tool and a registered change tool despite being forbidden to list approvals. After the change, `python -B tests/flow_review_access.py` passed, as did all nine existing decision tests and five registry tests.

## Verification

All 59 offline scripts passed 351 tests with zero skips and the tenant assertions. Local MariaDB and PostgreSQL synced the fields, verified System Manager permissions, saved a valid approval, refused malformed digests and revoked access. Both verified that Administrator could not list Flow approvals while an employee could query a synthetic empty workspace. These database checks stubbed the authenticated identity, desktop transport and workspace binding. Both restored the original settings after rollback. No production site was changed.
