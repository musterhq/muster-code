# Managed model transports

<a id="mus-spec-02-1162af"></a>
#### MUS-SPEC-02-1162AF: Send a work request through the assigned Flow API without switching identities or destinations

- Precondition: A signed-in employee has a permitted, enabled Flow Model and saved Flow Provider. Native Flow resolves credentials for that model.
- Action: Complete a private request and propose a single permitted tool through Chat Completions, Responses, Anthropic Messages and Gemini. Repeat after a change of employee, role, model, endpoint or credentials and with invalid usage or a redirect.
- Expected result: The API receives only its expected fields, the server-side credential, tools and capped output budget. Frappe credentials, redirects and caller overrides are never used. Only one offered function can be proposed. Unsupported, revoked or mismatched routes fail closed. Malformed usage keeps the full reservation.
- Test: tests/provider_transport.py::test_employee_completion_and_tools
- Test: tests/provider_transport.py::test_revocation_and_destinations
- Test: tests/provider_transport.py::test_invalid_usage_and_output
- Test: tests/provider_transport.py::test_builtin_defaults_and_inflight_revocation
- Test: tests/provider_transport.py::test_gateway_and_deployment
- Environment: Scripted Flow configuration, DNS and TLS responses, no live provider.
- Known gaps: No real credentials, external networking or production deployment.
- Evidence: Local bench Python, `python -B tests/provider_transport.py`, 5 passed, 0 failed, 0 skipped on the working tree based on 06078e69478b9a03e61ba10fcabad16546f6f70e. The assignment, model list, chat budget, device, project worker, order and guidance suites passed 37 more checks.
