# Personal Google search in managed workspaces

A buyer can connect Gmail, Drive, or both. Each consent belongs to one Frappe site, employee, workspace and service. A reviewer or manager sees only the accounts they connected themselves. Search does not import messages, download files, copy attachments into a workspace, send mail or grant agent access.

| Service | Google scope | Returned information |
| --- | --- | --- |
| Gmail | `https://www.googleapis.com/auth/gmail.readonly` | Up to five matching messages with subject, available snippet and a Gmail link |
| Drive | `https://www.googleapis.com/auth/drive.metadata.readonly` | Up to ten files matched by name, with modification time and a Drive link |

Gmail's metadata-only scope does not allow the search query parameter. The Gmail read-only grant can read more than this app requests. Drive grants access to metadata across the selected account. Both scopes are restricted. Review Google's [Gmail scope rules](https://developers.google.com/workspace/gmail/api/auth/scopes) and [Drive scope rules](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) before deployment.

## Site administrator

1. Follow Google's [web-server OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server). Use separate Google Cloud projects for Gmail and Drive to keep project-level revocation independent. Enable only the respective API, configure each consent screen and create one Web application client per project. Use isolated test accounts during validation.
2. For both clients register the exact HTTPS redirect URI `https://site.example/api/method/muster_enterprise.google.callback`, substituting the site's canonical origin. Exclude callback query strings from request logs. Protect the Frappe encryption key and database backups.
3. Set the following keys in this site's protected site_config.json. Use real values from the secret manager. Omit both keys for a service you do not offer. The origin must omit the trailing slash. Keep credentials off client devices and out of Desk settings.

```json
{
  "muster_google_enabled": 1,
  "muster_google_origin": "https://site.example",
  "muster_google_gmail_client_id": "<Gmail OAuth web client ID>",
  "muster_google_gmail_client_secret": "<Gmail OAuth web client secret>",
  "muster_google_drive_client_id": "<Drive OAuth web client ID>",
  "muster_google_drive_client_secret": "<Drive OAuth web client secret>"
}
```

4. Migrate the Frappe app, reload the web processes and enable only the intended services in Muster Settings and the assigned workspace. A personal restriction can remove access. Do not grant roles direct permissions on Muster Connection. Enabling a service does not connect any account.

## Employee

Sign in to the same site as the same employee in your default browser before connecting. Choose the service in Muster, select the intended Google account and review its requested read access. Return to the workspace after consent and refresh the connection list. Search Gmail with a subject or Gmail query. Search Drive with part of the file name. If a source link opens the wrong Google session, switch the browser to the account you connected.

Disconnect to delete the local refresh credential and request revocation at Google. Google can revoke other grants for the same account in the same Cloud project, including other workspaces. Reconnect them individually if needed. If the service is disabled, or Google cannot confirm revocation, remove access from [Google Account connections](https://myaccount.google.com/connections). The connection indicator describes the stored grant. A grant revoked externally will fail its next refresh.

## Review and test

Consent starts from an authenticated workspace request. The callback checks the matching Frappe browser identity, site, client, workspace membership, service entitlement and five-minute single-use state. It consumes state before the code exchange. The PKCE verifier and refresh token use Frappe Password fields. Search refreshes access in memory and rechecks identity and eligibility before each read and before returning results. The service follows no HTTP redirects. Only fixed Google API endpoints receive requests. The client receives source links built from validated IDs.

Run `python3 -B tests/google_access.py` from this directory. Fixtures cover separate grants, manager isolation, replay, expiry, a mismatched site or user, changed client and scopes, refused consent, disconnect during search and a revocation outage. They do not establish live OAuth compatibility.

Before production, use disposable employees and Google test accounts to confirm the [Gmail list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) and [metadata read](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get) results against the source mailbox, then verify [Drive filename search](https://developers.google.com/workspace/drive/api/guides/search-files) against the selected Drive. Remove access while a search is running, verify no result appears and confirm disconnect in Google Account settings. Do not send supplier mail as a test.
