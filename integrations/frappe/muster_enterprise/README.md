# Connect Muster to a Frappe site

This Frappe v16 app gives employees their assigned workspaces, team messages and private notes. On an ERPNext site it can also list purchase orders for a single project. It never imports the desktop profile. Messages stay in the site's database. Notes are filtered by author in Muster. Like any site record, they remain subject to server operator and backup access.

## Choose a database

Use PostgreSQL for a new, standalone Muster Frappe site. Use MariaDB for ERPNext. The [Frappe deployment guide](https://github.com/frappe/helm/blob/main/erpnext/README.md) explains the difference. No cross-database synchronization or database conversion is included. The Python app uses Frappe document and query APIs on both databases.

## Install on a bench

Back up the target site. From the bench root, set the two paths below. The source must stay installed for the lifetime of the site. Use a dedicated checkout pinned to the reviewed commit.

```sh
site=erp.example.org
source_dir=/absolute/path/to/muster-code/integrations/frappe/muster_enterprise
bench --site "$site" backup --with-files
test ! -e apps/muster_enterprise && ln -s "$source_dir" apps/muster_enterprise
./env/bin/python -m pip install -e apps/muster_enterprise
grep -qxF muster_enterprise sites/apps.txt || printf '%s\n' muster_enterprise >> sites/apps.txt
bench --site "$site" clear-cache
bench --site "$site" install-app muster_enterprise
bench --site "$site" list-apps
```

For a bench managed by uv, use `uv pip install --python env/bin/python -e apps/muster_enterprise` in place of pip. Reload the site's web and worker processes through its supervisor. For subsequent upgrades run `bench --site "$site" migrate` and reload the processes.

1. In Frappe Desk, open **Muster Settings** as a System Manager. Set the organisation name. The installer creates a public OAuth client named **Muster Desktop** with consent enabled and the exact loopback callback `http://127.0.0.1:41879/muster/callback`. Do not distribute a client secret. By default the client allows Desk users.
2. Open **User Group** and add only the employees who should share the workspace. Open **Muster Workspace**, give it a recognisable name and choose that group. Enable team messages and private notes as appropriate. Changing a group's membership changes who can see its existing team history.
3. For purchase orders, enable the option and supply the exact ERPNext Project ID. The person also needs permission to read that Project and Purchase Order. The order list uses Frappe's permission-filtered query and shows up to 50 records. No purchase order is created or submitted.
4. On a site that includes [Frappe's native MCP endpoint](https://docs.frappe.io/framework/guides-integration/mcp), administrators can enable it in System Settings. The app does not enable it globally. When advertised, Muster uses Streamable HTTP at `/api/v2/mcp` and the official `call_method` tool for four fixed methods. A failure never retries over another transport. An older site without MCP uses the same four methods directly over HTTPS. Flow is optional.
5. In Muster Desktop choose **Sign in to your organisation** or **File → Open Organisation** from an existing personal profile. Enter the site origin without a Desk path. Approve in the system browser. Only loopback testing supports HTTP. Access is rechecked on each request. The desktop refreshes after focus and periodically. Use **Sign out** to clear the in-memory session. A new launch or expired session requires signing in again.

## Verify as an employee

Use a separate OAuth profile for the official [frappectl](https://github.com/frappe/frappectl) client. It uses a different callback from the desktop app. No CLI secret is copied into Muster. Example for a site with dynamic client registration, from this directory:

```sh
uv venv .venv
uv pip install --python .venv/bin/python frappectl==0.29.1
.venv/bin/frappectl auth login https://erp.example.org --name work --oauth
.venv/bin/python verify.py work
```

If registration is unavailable, create a separate public Authorization Code client for the CLI with the callback `http://127.0.0.1:9876/callback`, scopes `openid all` and explicit consent. Add `--client-id PUBLIC_CLIENT_ID` to the login command. Verify that the requested permissions are appropriate for that employee. The check reads site compatibility, signed-in identity and the number of assigned workspaces. It rejects API key profiles and does not print conversation content or credentials.

## Acceptance checks

Run `python3 -B tests/access.py` and the desktop enterprise-entry tests. On two disposable sites, use two non-admin accounts in one test group. Send a team message and a private note. The second person should only see the message. Remove them in Desk while they are signed in and verify that their next read and write fail. A Desk session alone must receive HTTP 403 on the home method. Revoke the bearer and verify HTTP 401. Check the native MCP and direct method paths independently.

Tested locally with Frappe 16.68.0 on PostgreSQL and Frappe 16.5.0 plus ERPNext 16.5.0 on MariaDB. This first slice does not supply mobile sign-in, agent execution, connector grants, shared memory publication or full ERP document workflows.
