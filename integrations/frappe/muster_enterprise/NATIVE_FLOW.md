# Interactive Flow in Muster Enterprise

Use the desktop work pane when a Flow agent needs to read the employee's current view, request a password, or use a daemon tool. Use the MCP catalog for ordinary registered Python tool calls. The two routes have separate authorization checks.

## Site setup

1. Update the Muster Enterprise Frappe app and run a site migration. This adds the native run ledger and administrator controls on Muster Workspace.
2. Provision and start the Frappe Flow daemon for this bench. Check the site's Flow provider, model and employee roles. The daemon must be able to reach the bench callback URL with its site-specific authentication. Keep its socket and callback secret private.
3. In Flow Agent, select the tools intended for this group. Source tools can inspect the app source and public files allowed by Frappe's daemon. Give them only to employees authorized for those roots. Network tools contact outside services. Check the same boundaries for each specialist.
4. In Muster Workspace, select the employee group and enable records, agents and Frappe Flow. Choose the Flow Agent, then follow its enabled tools or set an explicit allowlist. Enable **Open interactive Flow in Muster**. Choose a positive per-run allowance no larger than the workspace's daily allocation. Each new run reserves its allocation. The daemon uses its own shared token budget for the run and its specialists.
5. For password requests, enable change review and Inbox, then list the exact Password fields under **Allowed password destinations**, one per line, such as `Pilot Connection.access_key`. Leave blank to disable. Only the employee can authorize a pending prompt. Frappe checks record and field write rights before saving.

## Employee workflow

Open **Conversation tools → Frappe Flow**. The pane opens beside the workspace. Enter the task and review any requested actions.

- **Screen.** Preview text from the visible Muster work area. Remove anything confidential before sharing. This is a text preview of the main workspace, not an image of the whole desktop or a browser automation session. Declining sends no page text.
- **Password.** Confirm the record and field. Type into the dedicated password box only. Never put credentials in regular messages. The value goes directly to the Frappe Password field over the employee's authenticated connection. Flow receives a decision and save status.
- **Daemon actions.** Inspect the path, query, URL or delegation brief. Allow once or decline. Stop interrupts the run. Closing the pane keeps its session available when reopened in the same window.

If a tool disappears, check live role, group, workspace, model, agent, allowlist and budget settings. After revocation start a new turn under the fresh policy. If a save is interrupted, verify the destination before repeating it.

## Verification

The isolated Electron runs used Frappe 16.68.0, the installed Flow daemon, a local scripted model endpoint and disposable employee accounts on PostgreSQL and MariaDB. The scripts selected the tool calls. The daemon, authentication, screen approvals, database writes, file operations, web requests and child agent sessions were real. The tests did not validate natural-language tool selection by a paid provider or third-party site extensions. Separate deployment and acceptance checks are needed for a customer site.
