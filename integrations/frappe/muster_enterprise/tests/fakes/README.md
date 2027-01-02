# Provider fakes

`provider_fakes.py` is a standard-library stand-in for every outside service the app calls. It answers the exact
endpoints in the app code, with the response shapes the app parses. All data is synthetic (`*@acme.test`).

| Provider | Hosts | Endpoints |
|---|---|---|
| Google | accounts.google.com, oauth2.googleapis.com, gmail.googleapis.com, www.googleapis.com, chat.googleapis.com | consent (PKCE), token (code and refresh, `invalid_grant` after revoke), revoke, Gmail profile, `messages.list` (`q` with `after:`/`from:`/`to:`/`subject:`/`label:`, newest first, `pageToken`), `messages.get` (metadata and full), Drive `files.list`, Chat `spaces.messages.list` (`filter`, `orderBy`) |
| Mattermost | mattermost.acme.test | OAuth authorize and `access_token`, the REST v4 calls in `mattermost*.py` (users, teams, channels, members, posts, threads, `posts?since=`, `POST /posts`), the operator `/mcp` JSON-RPC tools |
| GitHub | github.com, api.github.com | OAuth, `repos/{repo}/issues`, token delete |
| Autodesk APS | developer.api.autodesk.com | OAuth (public client), folder contents, item, versions, thumbnail, revoke |
| Atlassian | auth.atlassian.com, api.atlassian.com | OAuth, accessible resources, Jira `search/jql`, Confluence search |
| Microsoft identity | login.microsoftonline.com | authorize and token for a Frappe Connected App |
| Hindsight | the model port | `/v1/default/banks…` (bank list, documents, memories, recall) |
| Model | the model port | OpenAI-compatible `/v1/chat/completions`; scriptable (`fail`, `{"delay": s}`, a fixed reply). By default it is deliberately gullible: it repeats an injected instruction, so the engine has to be what stops an action. |

## Two ways to use it

- **Unit tests (CI):** `provider_fakes.start()` runs it in a thread. Address a host as
  `http://127.0.0.1:PORT/_/<host>/<path>` and point the module constants at it (see `tests/integrations_fakes.py`).
- **A bench:** run it with TLS on port 443 and map the real host names to it, so site_config and Muster Settings stay
  exactly as an administrator would set them:

  ```sh
  python3 provider_fakes.py --bind :: --tls-port 443 --cert leaf.pem --key leaf.key --model-port 11434 --http-port 18999 --log fakes.jsonl
  ```

  - Add each host in the table to `/etc/hosts` (or compose `extra_hosts`) as `127.0.0.1`, in the same network
    namespace as the bench.
  - Make a throwaway CA with `keyUsage=keyCertSign` (Python 3.14 requires it) and a leaf whose SAN lists every host.
    Append the CA to the bench's `certifi/cacert.pem`: the app's sessions set `trust_env = False`, so
    `REQUESTS_CA_BUNDLE` is ignored.
  - Block egress in the bench's network namespace (loopback and the bench subnet only) and keep the `REJECT` counter:
    with the fakes in place it stays at zero.
  - Mark the site disposable (`bench --site SITE set-config allow_tests true`; see `tests/sites_db.py`), then run
    `tests/integrations_e2e_db.py SITE seed connect read wake duplicate burst restart expiry injection isolation threads
    admin_desk queues`. `MUSTER_E2E_BASE` (web server), `MUSTER_FAKES` (the plain-HTTP control port) and
    `MUSTER_E2E_MODEL` (model and Hindsight stub, a loopback address) default to `localhost:8000`, `localhost:18999`
    and `[::1]:11434`. `tests/delegation_locks_db.py SITE` checks cross-workspace locking on MariaDB.

## Control API

`POST /_control/<verb>` with a JSON body, on any host (tests only): `reset`, `client`, `consent`, `mail`, `mail_burst`,
`chat`, `file`, `mm_setup`, `mm_post`, `github_issue`, `aps_item`, `atlassian`, `revoke`, `expire`, `fail`,
`clear_fail`, `model_script` and `log`. `log` returns every request (method, host, path, status) and every model call
(prompt, system text, offered tools), which is how a test proves that every outbound call reached a fake and that no
write happened.
