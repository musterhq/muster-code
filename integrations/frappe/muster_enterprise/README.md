# Connect Muster to a Frappe site

This Frappe v16 app gives employees assigned workspaces, private agent conversations, team chat, notes, personal connections and reviewed guidance. On an ERPNext site it can also list purchase orders for a single project. It never imports the desktop profile. Messages stay in the site's database. Notes are filtered by author in Muster. Like any site record, they remain subject to server operator and backup access.

[Roll out Muster to your organisation](ROLLOUT.md) · [Desktop and mobile releases](https://github.com/musterhq/muster-code/releases)

## Choose a database

Prefer PostgreSQL for a new Muster site. The companion also supports an existing MariaDB bench. We exercised ERPNext on both, including company setup and draft purchase orders. The [upstream support statement](https://github.com/frappe/helm/blob/main/erpnext/README.md) specifies MariaDB for ERPNext. Qualify the other ERP modules your organisation uses before selecting PostgreSQL for production. No cross-database synchronization or database conversion is included. The Python app uses Frappe document and query APIs on both databases.

## Install on a bench

For a new install, use a Frappe v16 bench and replace the example hostname. Run the commands from the bench root. Fetch the app once per bench, then install it on each intended site.

```sh
site=erp.example.org
bench --site "$site" backup --with-files
bench get-app --branch deploy/frappe-enterprise-v16 https://github.com/musterhq/muster_enterprise.git
bench --site "$site" install-app muster_enterprise
bench --site "$site" list-apps
```

For a managed bench, use the same repository and branch in your host's app installer. The app identifier is `muster_enterprise`. The tag `v0.3.22` identifies the companion shipped with Muster Agent 0.3.22. Its Python package version is `0.1.0`. Compare the deployed Git commit when checking this release.

### Upgrade an existing installation

Back up every affected site with files. Verify which sites share this bench. Use the existing app registration. Update to the reviewed revision, run `bench --site "$site" migrate` for each affected site and restart web and worker processes through the supervisor. On a managed host, use its backed-up update and migration workflow. Check the installed revision and open **Muster Settings**. If an older installation tracks the deployment branch in the main client repository, keep that branch synchronized until the host supports changing origins in place. Never uninstall to change repositories.

## Sign in and assign access

1. In Frappe Desk, open **Muster Settings** as a System Manager. Set the organisation name. The installer creates a public OAuth client named **Muster Desktop** with consent enabled and the exact loopback callback `http://127.0.0.1:41879/muster/callback`. Do not distribute a client secret. By default the client allows Desk users.
2. Open **User Group** and add only the employees who should share the workspace. Open **Muster Workspace**, give it a recognisable name and choose that group. Enable team messages and private notes as appropriate. Changing a group's membership changes who can see its existing team history.
3. For purchase orders, enable the option and supply the exact ERPNext Project ID. The person also needs permission to read that Project and Purchase Order. The order list uses Frappe's permission-filtered query and shows up to 50 records. No purchase order is created or submitted.
4. On a site that includes [Frappe's native MCP endpoint](https://docs.frappe.io/framework/guides-integration/mcp), administrators can enable it in System Settings. The app does not enable it globally. When advertised, Muster uses Streamable HTTP at `/api/v2/mcp` and the official `call_method` tool for an explicit method allowlist. A failure never retries over another transport. An older site without MCP uses the same methods directly over HTTPS. Flow is optional.
5. In Muster Desktop choose **Sign in to your organisation** or **File → Open Organisation** from an existing personal profile. On mobile, open the organisation from Settings. The native mobile build uses a separate public PKCE client with the callback `muster://enterprise/callback`. Register the app with the operating system before signing in. Enter the site origin without a Desk path. Approve in the system browser. Only loopback testing supports HTTP. Access is rechecked on each request. The desktop refreshes after focus and periodically. Use **Sign out** to clear the in-memory session. A new launch or expired session requires signing in again.

## Verify as an employee

Use a separate OAuth profile for the official [frappectl](https://github.com/frappe/frappectl) client. It uses a different callback from the desktop app. No CLI secret is copied into Muster. Example for a site with dynamic client registration, from this directory:

```sh
uv venv .venv
uv pip install --python .venv/bin/python frappectl==0.29.1
.venv/bin/frappectl auth login https://erp.example.org --name work --oauth
.venv/bin/python verify.py work
```

In Muster Settings, select the CLI client under **Sign-in and site details** before running the check. Where registration is unavailable, create a separate public Authorization Code client for the CLI with the callback `http://127.0.0.1:9876/callback`, scopes `openid all` and explicit consent. Add `--client-id PUBLIC_CLIENT_ID` to the login command. Verify that the requested permissions are appropriate for that employee. The check reads site compatibility, signed-in identity and the number of assigned workspaces. It rejects API key profiles and does not print conversation content or credentials.

## Acceptance checks

Run `python3 -B tests/access.py` and the desktop enterprise-entry tests. On two disposable sites, use two non-admin accounts in one test group. Send a team message and a private note. The second person should only see the message. Remove them in Desk while they are signed in and verify that their next read and write fail. A Desk session alone must receive HTTP 403 on the home method. Revoke the bearer and verify HTTP 401. Check the native MCP and direct method paths independently.

### Isolated acceptance workflow

Administrator: on a disposable site only, set `"allow_tests": true` in its `site_config.json`, then run `../env/bin/python ../apps/muster_enterprise/tests/acceptance_site.py SITE` from `sites` on the PostgreSQL and the MariaDB bench. It uses synthetic in-memory workspaces, prints PASS or FAIL per case and rolls back. Never enable `allow_tests` on a production site.

End users: sign in to the test site with a synthetic account, confirm an unconfigured workspace shows plain chat only, then ask the administrator to deny one tool and refresh to confirm it disappears.

## One installation per tenant

Give each independent organisation its own Frappe site, HTTPS origin, database, OAuth clients, keys, worker configuration and Hindsight storage. A Frappe bench may serve multiple sites. A workspace, group, industry label or ERP company inside a shared site is not a tenant boundary. Pin the hostname-to-site mapping at the proxy and reject arbitrary site override headers. Do not clone a populated site as a second tenant. A restoration preserves its site ID, OAuth clients and data.

The employee signs in with a domain. Muster obtains group membership and workspace permissions from that site. Each workspace can carry an industry, otherwise the companion checks the visible ERPNext company domain and finally the site default. Each workspace also has a work function (General, Implementation, Engineering, HR, Administration, Site operations or Custom). Muster Settings › Work guidance maps industry and function names to extra agent instructions as JSON. Industry, function and guidance are context for the interface and agent, never an authorization grant. Personal display preferences stay local. The desktop keeps one active enterprise account in its managed window. Sign out to switch.

## Configure work in Frappe Desk

1. Open **Muster Settings**. Set the name and industry, the site-wide budget ceiling, model visibility and which services may be used. Grant only the capabilities you need per workspace. Disabling the site blocks managed data requests.
2. Open **Groups** to create a team. Under **Active workspaces**, select its group, the allowed tools, ERP project, agent and review group. Members receive that workspace on their next refresh. Use **Check access** to preview an employee's desktop capabilities without opening their conversations. ERPNext still controls individual documents.
3. Use **Individual limits** to disable access, deny tools or reduce a person's model budget. These rules cannot add a capability the group lacks.
4. Use a separately approved deployment profile per site. The site operator provisions executable paths, model gateways and secrets outside employee-accessible records. Frappe administrators assign models by name. An empty profile can run the enabled order and approved memory lookups without a language model.
5. For independent review and private index configuration, follow the [Hindsight guide](https://github.com/musterhq/muster-code/blob/agent-v0.3.22/integrations/frappe/hindsight/README.md). Enable the site scheduler and a worker. Pending or rejected lessons are excluded. Only approved revisions with an index receipt are eligible. Memory review and retrieval are currently bounded to one workspace.
6. For private Gmail and Drive search, follow [Google setup](GOOGLE.md). Both the site and the workspace must allow each service. Access also requires the employee's consent. A manager does not inherit these grants.

## Model profiles

To use an existing OmniRoute connection, open **Muster Settings → Flow providers**. Check the enabled provider uses Chat Completions over HTTPS. In **Flow models**, select its non-embedding model, check the permitted roles and use **Test Connection**. The upstream model name is the part after the provider prefix. For example, a model ID of `main/executor` on provider `main` sends `executor`.

In **Muster Settings → Agents & memory**, allow workspace agents. Set a positive site ceiling. Under **Workspaces → Agent**, offer a private agent conversation, choose **Agent setup → Choose model**, select the entry beginning with **Flow ·** and set a positive daily budget within that ceiling. Save and check access for the intended employee. The workspace stores the model name. Flow checks the signed-in employee’s access before resolving its provider credential. This does not grant record access or enable Flow tools. Disable the model or provider to revoke route access.


On a compatible Mac, compile the included model helper using `swiftc -parse-as-library LocalModel.swift -o /absolute/trusted/path/muster-model`. Keep the executable writable only by the operator. The worker account needs access to the on-device model. Another option is an operator-approved chat-completions endpoint. Configure only approved destinations under the site's protected configuration. Example values below are placeholders.

```json
{
  "muster_models": {
    "On this Mac": {"kind": "apple", "binary": "/absolute/trusted/path/muster-model"},
    "Company gateway": {"kind": "chat", "url": "https://model.example.org/v1/chat/completions", "key": "<private key>", "model": "<approved model>"}
  }
}
```

The gateway receives the submitted request, a short private history and permitted evidence. Configure one only if this transfer is authorised. Budget accounting reserves an upper bound before each call (the input's UTF-8 bytes divided by 3, an envelope and the full completion allowance) and settles to the provider's reported usage afterwards. Each person has two daily token limits per workspace, one for chat and one for background work (24/7 agents, wakes, summaries, team turns and automatic orders). Add each model's input and output price per 1M tokens under **Muster Settings → Model prices** to track cost; you can then set a daily chat allowance, a daily background allowance per person and a monthly cap per workspace in the site currency. A model without a price counts tokens only and its cost shows as unknown. When background work runs out, it waits for the next day and the person gets an Inbox notice. Limits set before token budgets carry over one to one (one old unit became one token). Failed provider calls can still incur costs. The agent has no general shell, ERP write or mail-sending permission.

## Tested scope

Two isolated local Frappe 16.68.0 sites with ERPNext 16.5.0, one on PostgreSQL 14 and one on MariaDB 10.11. The tests used synthetic people, projects and unsubmitted orders. The desktop ran real on-device inference and the test sites accepted mobile PKCE callbacks. The Hindsight API also passed real publication, recall and withdrawal checks with two isolated local instances. The Docker controller and third-party sign-in workflows used test doubles. A real device callback, always-on production workers, broader ERP workflows and a full external connector rollout need separate verification.

## Records, briefings and filled documents

Enable live records in Muster Settings, then in the workspace. Enter one approved DocType per line. Start with Project, Task, Issue, Purchase Order, Purchase Receipt and Daily brief. The brief uses the current site date to show overdue tasks, incomplete past-due submitted orders and unresolved issues. It returns up to 20 records per accessible category. Each entry opens a fresh, permission-checked view. Frappe remains the place to edit or submit.

**Own records (self-service).** Some record types belong to a person rather than a project. They are off by default. List them under *Own records (self-service)*, one DocType per line. If the type has more than one Employee link, name the field to use, for example `My Request: employee`. Muster shows each person only the records linked to their own single active Employee, in that Employee's company. The company must also match the workspace company if one is set. Frappe role, document, field and User Permission rules still apply. Muster does not give managers team-wide access, never submits documents and never bypasses workflows. If the user's Employee is missing, inactive, duplicated, has no company or belongs to another company, no records are shown.

Limitations: only records linked to the user's own Employee are supported, so team or approver views are not offered. Records are matched by the Employee link only, with no owner-based fallback. Editing uses the same draft-only, no-workflow rules as project records.

Additional supported projections include Purchase Invoice, Supplier Quotation, Sales Order, Delivery Note, Sales Invoice, Stock Entry and Project Update. Material Request, Request for Quotation and Quotation require an explicit project field on that site. A company-wide record is never inferred to belong to a project. New record types require a safe field projection and project filter before they can be made available.

Enable document preparation at site and workspace level and assign ERP purchase order access. Ask for an Excel delivery handover, a Word site materials schedule or a purchase order PDF. When there is more than one eligible order, select the source in Purchase orders. These are draft outputs, not posted ERP transactions. A site materials schedule does not assert physical progress. The seven-day reference is bound to the operator, site, workspace and content revision. Each preview and export re-reads the source. An edited source requires a new draft. Downloaded files are outside the live permission boundary.

PDF export requires WeasyPrint and its platform libraries, including Pango. The application does not load third-party URLs when rendering. Workbooks use formulas for quantities and calculated totals. The mobile app shares an explicit export through the operating system.

## Scheduled order checks

Enable scheduled checks for both the site and workspace. Select a workspace agent and permit order lookup. In Muster Settings → Schedules choose the employee, the site-local start time and the interval in hours. Frappe runs these checks through the scheduler and default worker queue. Keep both services online. Checks use the employee's current ERP rights and never use desktop credentials or send mail. An ineligible employee or a revoked workspace stops delivery. Each due interval produces at most one private update. This is a fixed read-only routine. It does not authorize unattended desktop control or general external actions.

## Where administrators make changes

Muster is a Frappe app. The signed-in site owns the records below. There is no second policy database in the managed desktop or phone client.

| Frappe DocType | What it controls |
| --- | --- |
| Muster Settings (Single) | Organisation identity and default industry, site-wide feature switches, maximum model budget, sign-in clients and memory mode |
| User, Role, User Permission, User Group | Employee identity, ERP access and membership |
| Muster Workspace | Group assignment, linked company and project, visible record types, agent icon and instructions, allowed sources and reviewer group |
| Muster Restriction | Per-employee blocks and lower limits within a workspace |
| Muster Routine | Scheduled private read-only updates |
| Muster Message | Site-owned messages, author, audience, tool references and completed model reservations |
| Muster Lesson and Muster Publication | Immutable proposal content and revision, independent decision, index receipt state and withdrawal |
| Muster Annotation | Private comments bound to the employee and exact document revision |
| Muster Connection | An individual's protected provider credentials bound to the workspace and service |

Save the change in Desk. The next request checks the saved site and workspace settings and current user rights. The UI refreshes on focus, on manual refresh and roughly every 30 seconds while active. It is not a live push. If someone uses a stale screen during this interval, the server still checks their permissions. Service operators and database administrators are part of the trust boundary.

In **Agents & memory**, select Review only to keep decisions in Frappe without publishing new data, Publish approved lessons to index without recall, or Publish and recall approved lessons to permit retrieval. A workspace also needs a reviewer group and explicit recall enabled. The Test connection button checks an authenticated request. Configuration for a protected endpoint and service key stays with the site operator. The optional site configuration map `muster_hindsight_profiles` maps approved destination names to objects with `url` and `key`. Never point two independent tenants at one credential. After publication history exists, migrating to another destination is an operator action.

See [GitHub and Autodesk Docs](PROVIDERS.md) for scoped repositories and drawing folders. Provider setup, permissions in the external service, an assigned resource and individual consent are separate requirements. An employee's display preferences cannot grant any of them.

## Task assignment summaries

Enable task assignment summaries for the site and workspace. Then add a Muster Task Wake opt-in for each employee and workspace. When a ToDo assigns an allowed record to that employee, Frappe queues one deduplicated job after commit. The job runs as the employee with their current ERP rights, the workspace's approved agent profile and their remaining daily quota. It checks eligibility and record access again before and after the model call. It writes one private, read-only summary to that employee's Inbox. It never reads the ToDo description and treats record text as data, not instructions. It sends no email, posts to no chat and does not write ERP records. A personal restriction with "Block task assignment summaries" stops new summaries and hides existing ones. Inbox items also show their origin and a sanitised sender name, under the same access checks.

Still to do before release:

- OAuth channel triggers: Gmail, Mattermost and WhatsApp events do not start summaries. Each needs a per-user grant check, sender verification and the same recheck-before-and-after flow.
- Agent delegation: summaries have no tools, actions, drafts or hand-off to other agents. Delegation needs its own approval, scope and audit design.
- Release: migrate on a disposable site, then test with a live Frappe site and RQ worker, including enqueue deduplication and the scheduler. The desktop and mobile Inbox render `origin` and `sender`, tested against mocked replies only. Only mocked unit tests cover this feature today.

## Mattermost mention summaries

Enable Mattermost mention summaries for the site and workspace (both also need Mattermost and agents allowed). Then add a Muster Mattermost Mention opt-in for each employee and workspace. The employee runs `muster_enterprise.mattermost_inbox.check` on demand with their workspace. It uses only that employee's own connected Mattermost grant and makes GET requests only. It reads the last 30 posts of channels that the workspace selected, that are open or private team channels and that the employee has joined. Direct and group messages are never read. Each post that @mentions the employee becomes at most one private, read-only Inbox summary, keyed by its post id, with at most 5 per run. Opt-in, grants, quota, channel membership and the post are checked again after the model call, and nothing is stored if any check fails. Post text is treated as data and can never approve, post, email or write anything. The sender and source are fixed when stored. A personal restriction with "Block Mattermost mention summaries" stops new summaries and hides existing ones. Gmail is not extended, because the sender of an email cannot be verified.

## Working drafts and office tools

Install the JavaScript document dependencies with `npm ci --omit=dev --ignore-scripts` in this app's root. Make Node and LibreOffice available to workers or configure absolute operator-owned executables in `muster_node_path` and `muster_soffice_path`. Build the Frappe assets for this app and restart web and queue workers. LibreOffice runs with a unique temporary profile for each conversion. Only application-generated documents are passed to it. No customer Office uploads or macros are executed.

Grant private drafts in both Muster Settings and Muster Workspace. An employee can start a letter, report, meeting record, unsent email, workbook or presentation. Saving appends a revision. Restoring a previous version creates another revision. A stale editor must reopen or save a copy. Private remarks never appear in the exported document. The phone supports text editing and export. Spreadsheet and presentation editing is desktop-only.

The purchase-order view supports what-if quantity changes and preserves the source amount. The workbook compares original and revised values with formulas, holding the original adjustments fixed. Changes made to this working copy affect its Excel download only. They do not issue, submit, approve or modify an ERP transaction. Word and PowerPoint print previews use the locally installed converter. PDF, Word, Excel and presentation annotations are private to the signed-in employee and the exact source revision.

## Drawings

Enable live records and drawing access at the site and workspace. Open an approved record with a directly attached, downloadable local PDF (up to 9 MiB). Choose **Open 3D workspace**, mark two endpoints of a known length, enter that length in metres and trace a closed outline. Give each part a name and measured or assumed height, then save. Only an employee's own geometry, page, calibration and version reference are stored. Changing the source content results in a different version. An exported OBJ uses metres with Y up. Area values are sums of traced polygons, not union areas or surveyed quantities. Verify the current revision and scale before using this information. The viewer does not infer structural details or approved quantities from a PDF.

## Approved websites and inbox

Enable the managed browser and list one exact HTTPS hostname per line in both site and workspace settings. Only their intersection is reachable. Approve required asset and identity provider hosts separately. The work pane uses a temporary, isolated browser profile. Leaving the pane, losing permission or signing out disposes the session. The desktop keeps the conversation in place while opening a site. A controlled HTTP loopback test site requires an explicit port.

Enable the inbox at both levels. Assigned Frappe notifications, linked tasks and eligible private agent responses are fetched as the employee, and rechecked when read status changes. Only the read receipt is stored separately. The Frappe hook emits a targeted invalidation after commit without content. Clients refresh on focus, manually and on an interval while active. This does not wake a sleeping device or send external notifications.

### Managed chat and company records

Migrate the Frappe app and restart its workers before opening the new client. Select a project and permitted record types in **Muster Workspace**. Records need a real link to Project. When more than one link exists, use the standard project field. Unmapped or ambiguous types are excluded. The site checks record visibility and field permissions again when an employee opens a document.

**Allow edits to native records** starts empty. Approve fields only when the site runs the applicable rules server-side. A draft needs an explicit native origin in source_system, custom_source_system, origin_system or custom_origin_system. Recognised values are Native, ERPNext and Frappe. Keep imported Highrise documents marked as such. Workflows, form scripts, submitted documents and unknown sources use the company form. Review installed app JavaScript and external validation paths before enrolling a type. Never mark imported records as native to enable editing. Configure a short, non-sensitive correction tip per type. Saves use the user's OAuth grant through MCP and compare the document revision. Frappe performs the save and all server-side checks.

The client checks the access version every 2.5 seconds when visible and idle, and performs a periodic full refresh. A committed change to an enrolled access policy invalidates the version. This is a presentation aid. Authorisation is enforced per request.

### Files, permissions and CAD

Enable **Allow files in private chats** only for an assigned model authorised to process the company's data. The client transmits selected files on send to the employee's Frappe site. The server supplies bounded text excerpts to the model. The conversation stores the names and answer. Avoid recording request bodies in infrastructure logs. Up to five files can total 5 MiB. Text, PDF, DOCX, XLSX, PPTX and text recognition for PNG, JPEG and WebP are supported. Image OCR requires the separate Tesseract executable on the worker. Scanned PDFs without text, unsupported formats, encrypted files and files with no extractable text can fail. Verify original documents before using quantities or prices. Never infer a visual inspection from extracted text.

The Frappe workspace sets the maximum chat access. Read only prevents agent draft generation. Other modes remain subject to the installed tools and site approvals. A permission choice cannot grant an unassigned tool, operate the host as administrator or bypass an ERP workflow.

With drawings enabled, **Open DWG or DXF** in the desktop composer reads selected files locally. ASCII DXF works directly. For DWG, install GNU LibreDWG separately and set MUSTER_DWG2DXF to the absolute path of dwg2dxf in the desktop launch environment. The default is /opt/homebrew/bin/dwg2dxf. Keep this external converter updated and use trusted drawings. The converter runs as the desktop user. The preview supports selected 2D model-space entities and counts unsupported objects. It cannot certify quantities, resolve external references or write back DWG files.

### Project messaging

Enable project WhatsApp search in **Muster Settings**. Map an existing Frappe message record type, its group ID field and text field. The record must have a project link. List permitted group IDs in each workspace. A personal restriction can block access. Search checks the latest 100 permitted group records in the project, returns up to ten matches and never sends a WhatsApp message. The customer's existing integration remains responsible for ingestion.

## Assign work skills

After updating the app, run the standard site migration to sync the new DocTypes and Desk sidebar. No skills or assignments are created automatically.

1. As a System Manager, open **Muster Enterprise → Skills → Skill library**. Add a name, a short description and the instructions employees can use in a work chat. Leave out credentials and sensitive data. Enable and save the skill.
2. Choose **Assign skill**. Select the workspace, then choose **User**, **User Group** or **Workspace**. A recipient must already have agent chat access in that workspace.
3. Review the personal options before enabling the assignment. Both start off. To allow only personal skills or plugins, create an assignment from **Skills → Skill assignments**, leave **Skill** blank and select the applicable options.
4. Enable the assignment and save. To withdraw it, disable the assignment. Check for other applicable assignments, including group and workspace grants. Disabling a library skill also suspends personal options on assignments that name that skill.

You can also open **Skills** from Muster Settings or a saved Muster Workspace. The workspace shortcut filters assignments to that workspace.

## Managed browsing and computer use

In **Muster Enterprise → Skills → Skill assignments**, choose a workspace and an audience. The following capabilities start off and can be assigned independently. Leave the library skill blank to grant a capability on its own. A linked skill must remain enabled. After an upgrade, migrate the site to install the updated assignment fields and the private computer usage ledger.

- **Allow public web** requires the site and workspace browser switches and current Agent access. The desktop uses this grant for public websites without adding individual domains to the existing managed host list.
- **Allow computer use** requires an assigned model, Full access on the workspace and Full access in the current private chat. A personal plugin grant cannot enable computer use.

Select a device tool for one private chat message. The desktop sends the usual authenticated `api.post` with `device_tools="browser"` or `device_tools="computer"`. The assigned chat model can request one action or answer normally. No extra model chooses the app. Only a fresh post can return `device_tool`. Chat history and a repeated request ID return no executable action.

The browser tool can request an approved HTTPS address, a public search when public browsing is enabled, or a review of the active page. Existing managed host permissions still work without a public web grant. Review any text before sending it in a follow-up.

For computer use, the chat model names a running app and describes a task. Review the selected window’s accessibility text before sharing it. The desktop can send up to 3,000 characters of that approved text through `api.computer_step` for the same conversation, request ID and task within five minutes. The same assigned model may propose a single click, a single-line text change or a final summary. Confirm the exact control and change in the desktop app before applying it. The server never executes a device action.

Both calls share the daily employee workspace budget. The ordinary chat stores the employee’s message and the assistant’s response. A separate private usage record tracks the one-use request key, workspace, date and units with ordinary document ownership metadata. It stores no accessibility text, task arguments or proposed action. Interrupted control requests may consume the full reservation. Avoid sharing credentials and disable request-body logging in the surrounding infrastructure. The assigned provider may have its own retention settings.
