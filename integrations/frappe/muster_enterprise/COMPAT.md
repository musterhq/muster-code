# Frappe v15 and v16

One codebase installs on Frappe **v15.99.0 or later** and on **v16**. This page lists every difference between the two that the app meets, where it is used and how it is handled. `compat/frappe_api.py` re-checks the code against a real Frappe in CI (v15.99.0, the latest v15 and the latest v16), and `tests/flow_absent.py` runs the app with Frappe Flow absent.

Checked against Frappe `version-15` at 15.133.1, tag `v15.99.0` and `version-16` at 16.69.1 (2027-01-02), and ERPNext `v15.129.5` on a throwaway bench.

## Install requirements

| Item | v15 | v16 | In the app |
|---|---|---|---|
| Frappe range | `>=15.99.0` | `<17.0.0` | `pyproject.toml`: `frappe = ">=15.99.0,<17.0.0"` |
| Python | 3.10 up to v15.127, 3.11 from v15.128 (the frappe/erpnext v15 image and Frappe Cloud v15 use 3.11) | 3.14 | `requires-python = ">=3.10"`; CI runs the offline tests on 3.10, 3.11 and 3.14 |
| WeasyPrint | Frappe pins 59.0 up to v15.98, 68.0 from v15.99, 69.0 from v15.120, 70.0 from v15.125 | 70.0 | `weasyprint>=68,<71`, so v15.99.0 is the lowest Frappe whose pins resolve |
| Pillow | 11.3 (v15.99), 12.x, 13.0 (v15.128+) | 13.0 | `Pillow>=11,<14` |
| python-docx, XlsxWriter, pypdfium2, lxml, jsonschema | not pinned by Frappe | python-docx ~=1.1, xlsxwriter ~=3.2.9 | unchanged; `pip check` passes beside v15.99.0, v15.133.1 and v16.69.1 |
| Node | 18 or later (the v15 image ships 22) | 24 | `pptxgenjs` needs Node 16 or later; no Desk build step |
| MariaDB | supported | supported | no difference used |
| PostgreSQL | supported by the framework; ERPNext qualifies MariaDB | same | no difference used; the app uses document and query APIs only |

## Code differences

| Difference | v15 | v16 | Where used | Fix |
|---|---|---|---|---|
| Frappe Flow (`frappe.flow`, doctypes Flow Agent, Model, Provider, Run, Session, Tool) | absent | part of Frappe core (module "Flow") | `assigned_models.py`, `flow_bridge.py`, `flow_registry.py`, `native_flow.py`, `project_evidence.py:4`, `provider_catalog.py`, `thread_flow.py`, `workspace_catalog.py`, `muster_workspace.py` | `compat.flow_installed()` (Flow code and its tables) gates every Flow path; Flow imports sit in functions or a `try/except ImportError`; see the table below |
| `RedisWrapper.get_value(..., use_local_cache=False)` | no such keyword (TypeError) | keyword-only flag | `policy.py:139` (every access check), `device_sync.py:19`, `native_flow.py` | `compat.shared_value()` drops v15's per-request copy and reads with `expires=True` |
| `frappe.db.read_only()` | absent | read-only transaction | `flow_bridge.py:226` (Flow only) | `compat.read_only()`; a plain block where Frappe has no guard |
| `OAuthClient.is_public_client()` and `token_endpoint_auth_method` | absent; the token endpoint identifies the client by `client_id` and never checks a secret | public when the method is "None" | `api.py:32,35,59`, `always_on.py:164`, `thread_mcp.py:95`; `install.py:11` sets the field | `compat.public_client()`: every v15 client is public. The extra field is ignored on insert in v15 |
| Email Account `frappe_mail_site` | absent (Unknown column) | Frappe Mail accounts | `mailbox.py:40` | request it only when the doctype has it |
| DocField `mask` | absent (AttributeError) | masked fields | `site_records.py:96` | `f.get("mask")` |
| `frappe.db.add_unique` on PostgreSQL | joins column names unquoted, so `user` (reserved) is a syntax error and the site does not install | quotes them | `muster_model_assignment.py:9` | `compat.add_unique()` quotes them on v15 PostgreSQL |
| Desk form with a Link to a missing doctype | refuses to open ("Field flow_agent is referring to non-existing doctype Flow Agent") | Flow Agent exists | `Muster Workspace.flow_agent` | `compat.sync_flow_links()` (after install and migrate) shows the field as text through a Property Setter without Flow, and removes it once Flow is present |
| System Settings `enable_mcp` and `/api/v2/mcp` | absent; `get_system_settings` returns nothing | native MCP | `api.py:36` | no change: v15 advertises `mcp: false` and the desktop uses Frappe methods |
| OAuth PKCE, `frappe.integrations.oauth2.authorize` and `get_token` | present | present | desktop and mobile sign-in | no change |
| `frappe.enqueue(job_id=, deduplicate=)`, `frappe.cache.lock`, `hset`/`hget`, `frappe.db.after_commit`, `add_unique`, `savepoint`, `frappe.qb` with `Sum` | present | present | scheduler and locks | no change |

Every other `frappe.*` name, import and call keyword the app uses resolves the same on v15.99.0, v15.133.1 and v16.69.1 (see `compat/frappe_api.py`).

### Doctypes, hooks and Desk

- **Field types and doctype options**: every field type (including Long Int, Tab Break and Password) and option (`placeholder`, `non_negative`, `show_title_field_in_link`, naming rules) exists in v15.
- **Link to Flow Agent** (`Muster Workspace.flow_agent`): migrate skips link validation on import, but Desk refuses to open a form whose Link names a missing doctype, so on v15 a Property Setter shows it as text (see the table). Desk shows "Use Frappe Flow in this workspace" read-only with the note "Available when Frappe Flow is installed." and its dependent fields stay hidden.
- **Hooks**: `has_permission`, `permission_query_conditions`, cron `scheduler_events`, `doc_events`, `after_install`, `after_migrate` and `boot_session` behave the same. `flow_tools` is read only by Flow, so v15 ignores it.
- **Desk scripts**: `frappe.ui.form.on`, `add_custom_button`, `set_df_property`, `set_query`, `frappe.call`, `frappe.prompt`, `frappe.ui.Dialog`, Autocomplete `set_data` and the `templates/web.html` page all exist in v15. Forms read `frappe.boot.muster_flow_installed` (set by `compat.boot`) to hide Flow settings.

## Frappe Flow

Frappe Flow ships inside Frappe v16 (`frappe/flow`, module "Flow"). It is not a separate app, and it does not exist for v15, so Frappe Cloud v15 benches never have it and Frappe Cloud v16 benches always do. On a site without Flow:

| Feature | On a site without Flow (v15) |
|---|---|
| Install, migrate, Desk, sign-in, workspaces, team chat, notes, inbox, records, drafts, documents, mail and connected services | work as on v16 |
| Models | site model profiles (`muster_models` in site config) and the Muster Settings models list once it lands. Flow models, the gateway catalog and "Browse models" are hidden, with "Available when Frappe Flow is installed." |
| What agents may do (Muster Settings) | Muster's own tools, each with an on/off switch and allowed roles. The Flow tools list shows "Available when Frappe Flow is installed." |
| Project evidence check | a plain function (`project_evidence.inspect_evidence`); registered as a Flow tool only on v16 |
| Flow tools in chat, the Flow approval list and Flow receipts | not offered; the approval list is empty |
| Interactive Flow in Muster (Flow sessions and runs) | hidden; its methods refuse |
| `@muster flow` commands in Mattermost threads | reply "Flow tools aren't available in this thread." |
| Workspace "Use Frappe Flow" | read-only with the note; saving it on is refused |

## Frappe Cloud

- Frappe Cloud reads `[tool.bench.frappe-dependencies]` from the branch you add and rejects a branch whose range does not include the bench group's Frappe version ([versioning](https://docs.frappe.io/cloud/custom-apps/app-versioning/versioning)). The range `>=15.99.0,<17.0.0` is valid for both; the docs do not say whether one branch may span two major versions, so publish one branch per major version at the same commit.
- Add the app from GitHub to the bench group (authorise the GitHub app for a private repository), pick the branch, deploy, then install it on the site.
- Site settings: use the site's configuration page in the Frappe Cloud dashboard for keys such as `muster_models`; the Muster Settings models list removes the need for it.
- A v15 bench group needs Frappe v15.99.0 or later: update the bench group first if it is older.

## How this was checked

- `compat/frappe_api.py` installs nothing itself; CI installs the app beside a real Frappe and runs it. It fails on a missing module, name or call keyword, a Flow import outside a guarded Flow module, or an app module that does not import.
- `tests/flow_absent.py` runs every module with Frappe Flow absent and checks each gated feature.
- A throwaway frappe/erpnext v15.129.5 bench (Frappe 15.133.1, Python 3.11) with a MariaDB site (ERPNext) and a PostgreSQL site: install, migrate, the bench's dependency check, the `*_db.py` tests and `acceptance_site.py` on both sites, the desktop's PKCE sign-in, home and one agent chat turn against a local synthetic model, and Desk. Before this change, the same bench installed the app with only a warning, then failed sign-in (`is_public_client`), every access check (`use_local_cache`) and the project evidence import.
