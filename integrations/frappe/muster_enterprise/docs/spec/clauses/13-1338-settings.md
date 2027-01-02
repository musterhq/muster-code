# Clause 13-1338 — Every integration is set up in Muster Settings (Frappe backend)

Part of #1338. Administrators who aren't technical set up every integration in Frappe Desk, on a self-hosted site or on Frappe Cloud, without editing a config file. Muster Settings is the one place: an **Integrations** tab with one section per integration, a status, a Test connection button and, where a value still comes from `site_config.json`, a "Copy into settings" action. Models are added in the same tab, with or without the Flow app (Frappe v15 has no Flow).

Modules: `config.py` (the one reader), `setup.py` (status, tests, copying), `settings_models.py` (the Models table and router), the `Muster Model` child DocType and the patch `patches/settings_from_site_config.py`.

### MUS-SPEC-13-1338A — One reader: Muster Settings first, then site_config
Every `muster_*` setting is read through `config.get`. A value saved in Muster Settings wins. An empty field falls back to the same key in site_config, so existing installs keep working. Switches are On, Off or empty (empty means "keep the file's value"). Secrets are Password fields, read only through `config.secret` on the server; `config.get` refuses secret keys, so no ordinary setting ever comes from the password store. Secrets inside JSON settings are replaced by `<name>_encrypted` on save. The readers decrypt them on the server; only a Hindsight destination's `key` is handed back as plain text, and readers that check exact keys get exactly their keys. The loopback test switches and `muster_models` are read only from site_config. No module reads `frappe.conf` directly any more (Frappe's own `disable_mcp_server` excepted).
Tests in tests/settings.py (test_settings_then_site_config, test_secrets_come_from_password_fields, test_json_secrets_are_encrypted_at_rest_and_usable, test_loopback_switches_never_come_from_the_form, test_no_direct_site_config_reads_remain).

### MUS-SPEC-13-1338B — A plain form, one section per integration
The Integrations tab has Before you start (site address and the shared sign-in switch), Google (Gmail, Drive, Chat), Mattermost, Work email and Outlook, WhatsApp, Jira and Confluence, GitHub, Autodesk Docs, Shared memory (Hindsight), Models, Automatic orders, 24/7 agents and a collapsed Advanced section for pilot features. Every setting has a field with a plain label (no key names) and a description saying where to get the value. Secrets are Password fields, JSON settings are Code fields, switches are On/Off selects.
Tests in tests/settings.py (test_every_setting_has_a_plain_field).

### MUS-SPEC-13-1338C — Each section shows Not set up, Ready or Problem
`setup.overview` (System Manager only) returns each section's state and one plain sentence saying what is missing, such as "Add the GitHub app secret." It makes no network call.
Tests in tests/settings.py (test_not_set_up_ready_problem).

### MUS-SPEC-13-1338D — Test connection: one harmless read, 10 seconds, a plain answer, no secret
`setup.test_connection(section)` is whitelisted for System Managers only. It makes one harmless read per configured client: an OAuth token request with a made-up code (the provider says whether it knows the client ID and secret), a Mattermost ping, the Hindsight bank list or the model list. All requests share one 10-second deadline and never follow redirects. The answer is a sentence such as "Connected. Google accepted the sign-in details for Gmail." or "Google rejected the Gmail client secret. Copy them again from Google Cloud Console → APIs & Services → Credentials." Provider text, exceptions and secrets are never returned.
Tests in tests/settings.py (test_google_accepts_and_rejects, test_github_and_hindsight, test_times_out, test_unknown_section_and_unreachable, test_secrets_never_reach_a_response).

### MUS-SPEC-13-1338E — Values still in site_config are named, with "Copy into settings"
Each section lists the fields whose value still comes from site_config, by label and never by value. "Copy into settings" copies that section's values into empty fields only.
Tests in tests/settings.py (test_site_config_note_names_fields_never_values, test_copy_one_section).

### MUS-SPEC-13-1338F — Migration copies site_config once, never overwrites, never deletes
On `bench migrate`, the patch copies site_config values into empty Muster Settings fields, secrets into Password fields. It is idempotent, skips a field an administrator has set, skips two keys that disagree for one field, and never removes anything from site_config. `muster_models` chat profiles move into the Models table with the same label, their keys into the API key field. On-device profiles stay in site_config.
Tests in tests/settings.py (test_copies_once_and_never_overwrites_or_deletes, test_disagreeing_addresses_stay_in_site_config).

### MUS-SPEC-13-1338G — The Models table is the main model source
Each row has a name people see, connection type (OpenAI-compatible), address, model ID, API key (Password), allowed roles (empty means everyone with workspace access), enabled, and input and output prices per million tokens. Resolution order: Muster Settings rows, then site_config `muster_models`, then Flow models. Names can't start with "Flow ·" or contain a slash, so they never collide with Flow or router labels. The resolved config holds no key. The key is read on the server just before the call, after the row is checked again. Addresses must be https, or http to 127.0.0.1 or ::1.
Tests in tests/settings.py (test_resolution_order_and_roles, test_agent_uses_the_key_only_at_call_time, test_model_config_holds_no_key, test_labels_and_addresses_are_checked).

### MUS-SPEC-13-1338H — Add models from a router
The administrator saves a router address and key and presses Fetch models. The router's `/models` list is split into chat and other models with the workspace-catalog filter. Ticked models become rows, with the router key copied into each row's encrypted key. IDs are checked against a fresh list, never trusted from the browser.
Tests in tests/settings.py (test_router_fetch_and_add).

### MUS-SPEC-13-1338I — Test one model
Each row's Test button sends one tiny chat request (5 tokens) and reports in plain words: answered, key rejected, unknown model, out of credit or unreachable.
Tests in tests/settings.py (test_row_test_in_plain_words).

### MUS-SPEC-13-1338J — Flow is optional
Without Flow, the form shows no Flow section, button, link or text, nothing imports `frappe.flow`, and Flow lookups return nothing. With Flow, an "Also offer Flow models" switch (on by default) lists Flow models after the others. Turning it off hides them and stops workspaces using them. Every model case runs twice, with Flow installed and absent.
Tests in tests/settings.py (test_form_needs_no_flow, test_flow_can_be_turned_off, test_no_flow_import, and the ModelsWithoutFlow, StatusWithoutFlow and MigrationWithoutFlow classes).

### MUS-SPEC-13-1338K — A workspace router catalog can come from Muster Settings
"Enable provider catalog" on a workspace accepts a Muster Settings model as its source. Its router's chat models are offered as `router/<model>`, called with the source row's key, and checked again before each call. A Flow-sourced catalog keeps working on sites with Flow and offers nothing without it.
Tests in tests/settings.py (test_workspace_router_catalog_from_settings, test_no_flow_import).

Evidence: UNVERIFIED (offline suite only; see the pull request for the run).
