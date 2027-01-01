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

Custom providers declare Chat Completions, Responses, Anthropic Messages or Gemini. Flow’s own model endpoints supply defaults for supported built-ins. The request uses the saved provider's credentials only. Azure deployment lists and unsupported endpoints require manual registration. An unavailable or paginated catalogue reports a fixed failure stage or an HTTP status. A valid empty catalogue returns an empty list.

A single response is limited to 1 MiB and 1,000 entries. Only canonical IDs that fit the Flow Model field are eligible. Redirects and private or mixed-address destinations are blocked. Both the incoming bytes and the decoded JSON must fit the size limit. Identity, gzip and deflate encodings are supported. The original hostname is retained for HTTPS certificate verification while the transport connects to the checked address. Discovery does not issue model prompts or modify registrations.

<a id="mus-spec-02-1162ah"></a>
#### MUS-SPEC-02-1162AH: recover discovery across public addresses and older HTTP clients
- Precondition: The saved HTTPS endpoint has IPv4 and IPv6 addresses and one route is unavailable.
- Action: Discover with a failed connection, an older response reader, compressed JSON and an oversized or rejected response. Simulate an ambiguous model POST separately.
- Expected result: Validate all addresses before credentials are accessed. Discovery can change to another checked address only on a connection failure. Keep TLS verification, bounded input and output, no redirects, and no repeated model POST. Errors expose only a fixed stage or numeric HTTP status.
- Test: tests/provider_catalog.py::test_discovery_compatibility
- Environment: Synthetic resolver, HTTP responses and saved provider record.
- Known gaps: No live host diagnostics.
- Evidence: Before the change, a failing first public route and a legacy client returned a generic failure, as did an HTTP 403. On the working tree based on fa4e7980, `python -B tests/provider_catalog.py` passed nine cases, including a real urllib3 response object with and without its read1 method. All five provider transport and two assigned model tests also passed. These fixtures do not establish which failure occurred on a remote host.

Discovery tries up to three addresses from the original validated DNS answer within one eight-second transport budget, beginning with IPv4 when available. Only a failed connection permits a second address. HTTP rejections, certificate failures, malformed responses and timeouts after connection do not trigger another attempt. Model POSTs always use one address and one dispatch.

<a id="mus-spec-02-1162AJ"></a>
#### MUS-SPEC-02-1162AJ: Browse large provider catalogs without unbounded rendering

- Precondition: A System Manager has a saved HTTPS provider.
- Action: Fetch 1,501 models, an alternative models envelope, an invalid response and a list over the hard limit.
- Expected result: Return bounded validated IDs once, with the correct registered label. Search the full set while rendering 100 rows at a time. Fail closed on unrelated JSON or excessive input.
- Test: tests/provider_catalog.py::test_large_catalog
- Environment: Isolated DNS and provider fixtures.
- Known gaps: No arbitrary next-page URL is followed.
- Evidence: Local provider fixtures failed on the original 1,501-entry response. The corrected reader passed 10 tests including nested and oversized lists, malformed data and redirects.
