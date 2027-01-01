# Open the source of an Inbox reply

<a id="mus-spec-02-1162h"></a>
#### MUS-SPEC-02-1162H: open only the recipient’s visible source conversation
- Precondition: An employee has private Agent replies, a legacy chat and task notifications.
- Action: Read Inbox and refresh a receipt after a chat becomes unavailable.
- Expected result: Only direct replies from currently visible chats have a public conversation ID or legacy destination. Look up candidate chats together within the current site, user and workspace. Never expose a stored thread key or guess a link from the reply text. Leave scheduled events, mentions and record receipts unchanged.
- Test: tests/inbox_chat_link.py::test_source_chat
- Environment: Synthetic Frappe rows and permission decisions.
- Known gaps: No live site or user data.
- Evidence: Before the change, the test received no chat links for three eligible replies. After the change, `python -B tests/inbox_chat_link.py` passed. The offline regression run on the working tree based on 597a3945 passed 331 tests across 53 scripts including tenant assertions, with zero skips. The live-site acceptance and operator reconciliation scripts were excluded.
