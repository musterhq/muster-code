# Enterprise model assignment

<a id="mus-spec-01-1157a"></a>
#### MUS-SPEC-01-1157A: reuse the existing Flow provider
- Precondition: A system manager has a chat model and an employee has the required roles.
- Action: Choose the model and submit a private request.
- Expected result: Resolve credentials only on the server. The gateway receives the model id without its provider prefix. No credentials are returned in the selector.
- Test: tests/assigned_models.py::test_select_and_use
- Environment: Frappe v16 contract and isolated local bench.
- Known gaps: Provider operation depends on the host.
- Evidence: UNVERIFIED

<a id="mus-spec-01-1157b"></a>
#### MUS-SPEC-01-1157B: fail closed after an access change
- Precondition: A workspace previously used an assigned model.
- Action: Revoke access, disable the provider or replace its endpoint.
- Expected result: No chat request goes to an unapproved destination. Existing operator profiles remain available.
- Test: tests/assigned_models.py::test_revocation
- Environment: Isolated server fixtures.
- Known gaps: No production records.
- Evidence: UNVERIFIED
