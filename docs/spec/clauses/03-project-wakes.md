### MUS-SPEC-03-1171A — Scoped project teams and private scheduled agents
Given an approved Flow project, opening Projects must expose the same board, roster and work threads as other projects without requiring an ERPNext installation. A task absent from the current employee's authorized tool response must be rejected. With a nonzero site and workspace quota, a named employee can create, pause, resume and remove a private agent. A scheduled interval delivers once, stops on revocation and cannot expose another employee's turns. Guest and the shared Administrator identity cannot own background jobs.
Tests: tests/implementation_room.py, tests/resident.py

### MUS-SPEC-03-1171B — Linked employee inbox
A permitted employee can use their own linked incoming mailbox. Recheck the user, mailbox, provider and communication rights before each read, deny shared identities and keep server-owned credentials out of Muster. Test with tests/mailbox.py.

### MUS-SPEC-03-1171C — Scoped Atlassian accounts
With the connector configured on the server and enabled on the assigned workspace, each named employee authorizes their own account. Reject a missing site, tenant mismatch, scope change, replay or denied grant. Search only the configured Jira project and optional Confluence space. Test with tests/atlassian.py.

### MUS-SPEC-03-1171D — Company-hosted Frappe Mail
An approved employee with an individual Frappe Mail account starts OAuth only at the HTTPS server from that account. Reject mismatched authorization URLs, credentials in URLs, lookalike hosts and dependencies on a different user's grant. Tests in tests/mailbox.py.

### MUS-SPEC-03-1171E — Mattermost MCP on an approved workspace
Use only the configured Mattermost HTTPS origin, signed-in user's access token and approved channel. Read the channel or thread through MCP. Enforce membership before and after reading. Reject wrong response IDs and error replies. Keep the existing unique post ID for writes and never substitute an organisation token. Test with tests/mattermost.py.
