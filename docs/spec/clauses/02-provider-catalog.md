# Discover models from a saved Flow Provider

<a id="mus-spec-02-1162ag"></a>
#### MUS-SPEC-02-1162AG: query only a permitted saved model catalogue
- Precondition: A System Manager has read and write access to an enabled Flow Provider.
- Action: Discover models for Chat Completions, Responses, Anthropic and Gemini, including already registered models. Try a denied user, a non-public destination, a redirect and an invalid response.
- Expected result: Fetch only a verified public HTTPS catalogue. The caller can supply only the provider record name. Return a bounded list of valid model IDs and readable Flow Model names. Reject forbidden destinations and report failures without disclosing credentials or upstream details. Do not create a model or claim an unavailable list is complete.
- Test: tests/provider_catalog.py::test_discover
- Environment: Scripted DNS, TLS transport and saved provider data. No live provider.
- Known gaps: A provider can refuse model listing while still allowing a manually registered deployment.
- Evidence: Before implementation, the discovery module was absent. On the working tree based on 06078e69, `python -B tests/provider_catalog.py` passed six tests. Disposable MariaDB and PostgreSQL sites verified real Flow Provider and Flow Model lookups, exact registration linking, invalid ID filtering and private address refusal with synthetic DNS and HTTP responses. Both sites confirmed the temporary records were rolled back.

## Supported responses

Custom providers declare Chat Completions, Responses, Anthropic Messages or Gemini. Flow’s own model endpoints supply defaults for supported built-ins. The request uses the saved provider's credentials only. Azure deployment lists and unsupported endpoints require manual registration. An unavailable or paginated catalogue produces a generic message. A valid empty catalogue returns an empty list.

A single response is limited to 1 MiB and 1,000 entries. Only canonical IDs that fit the Flow Model field are eligible. Redirects, compression and private or mixed-address destinations are blocked. The original hostname is retained for HTTPS certificate verification while the transport connects to the checked address. Discovery does not issue model prompts or modify registrations.
