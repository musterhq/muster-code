# GitHub and Autodesk Docs connections

A site administrator enables each service, assigns one resource to a workspace, and can deny access to individual employees. Each employee then consents in their own browser. A manager cannot use another person's grant. Removing workspace membership or changing its assigned resource blocks subsequent reads, including the release of results already in flight.

| Service | Approved resource | Search |
| --- | --- | --- |
| GitHub | One GitHub.com repository | Match title or number among the 100 most recently updated [issues and pull requests](https://docs.github.com/en/rest/issues/issues#list-repository-issues). |
| Autodesk Docs | One Autodesk Construction Cloud project and folder | Match file names, including DWG extensions, among the first 200 [direct folder items](https://aps.autodesk.com/en/docs/data/v2/reference/http/projects-project_id-folders-folder_id-contents-GET/). |

Each search returns up to ten source links. Search text is matched locally. Autodesk results can show the latest version thumbnail and up to 20 version entries. The client rechecks the folder and current version on refresh. Repository code search, recursive traversal and native AutoCAD editing are unavailable. Search results are never added to shared workspace memory.

## Register the clients

Use a dedicated HTTPS origin for the Frappe site. Register the same exact callback on both providers, replacing the example hostname.

```text
https://site.example/api/method/muster_enterprise.providers.callback
```

1. Register a [GitHub App with user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app). Give the app read-only Issues, Pull requests and Metadata permissions, with no other permissions or write access. Install it only on approved repositories. Enable expiring user tokens. The browser visits `https://github.com/login/oauth/authorize` with PKCE S256 and `offline_access`. This scope requests [refreshable user credentials](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens). Resource access is the intersection of the user's rights and the installed app's permissions.
2. Register an Autodesk Platform Services **public client** for the [three-legged authorization code flow with PKCE](https://aps.autodesk.com/en/docs/oauth/v2/tutorials/get-3-legged-token-pkce/). Enable the Data Management API and authorize the integration for the intended ACC account. Use only `data:read`. The browser visits `https://developer.api.autodesk.com/authentication/v2/authorize`. This flow uses the public client ID without a client secret.

## Configure the site

Keep the client settings in the site's protected site_config.json. Omit credentials for unused providers. Never put application secrets in workspace fields. Exclude authorization codes, callback query strings and authentication headers from request logs.

```json
{
  "muster_providers_enabled": 1,
  "muster_providers_origin": "https://site.example",
  "muster_github_client_id": "<GitHub App client ID>",
  "muster_github_client_secret": "<GitHub App client secret>",
  "muster_autodesk_client_id": "<APS public client ID>"
}
```

Migrate the app and reload the site's processes. Keep Muster Connection inaccessible to direct role reads and writes. In Muster Settings enable the intended services. In the workspace enable each required provider and enter its exact resource.

- **GitHub repository** uses the form `owner/repository`. Enter no URL, branch or wildcard.
- **Autodesk project** accepts a project UUID with or without the `b.` prefix. **Autodesk folder** takes the decoded `folderUrn` from the [ACC file URL](https://aps.autodesk.com/en/docs/dx-sdk/v1/tutorials/sdk-without-ui/retrieve-data-exchanges). It must start with `urn:adsk.wipprod:fs.folder:co.`. This adapter supports the acc.autodesk.com host.

Use a personal restriction to remove access. Enabling a provider alone does not create consent. A changed resource or client ID requires new consent. Disconnect before changing resources to request revocation of the old token.

## Connect, search and disconnect

Sign in to Frappe in the default browser as the employee using Muster. Start the connection from the assigned workspace, authorize the correct provider account and return to Muster. The callback checks the same site, user, workspace, client and resource. The state expires in five minutes and is consumed once. Frappe encrypts the PKCE verifier and both provider tokens. Token rotation is serialized per connection.

On disconnect, Muster removes the local credentials and then requests [GitHub token revocation](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token) or [APS refresh-token revocation](https://aps.autodesk.com/en/docs/oauth/v2/reference/http/revoke-POST/). If the provider is unavailable or the client changed, `revoked: false` means the provider did not confirm revocation. Remove the grant in the provider's account settings if necessary. A stored connection can also stop working when the provider revokes access externally.

## Verify

Run `python3 -B tests/providers.py` and `python3 -B tests/google_access.py` from this directory. The tests use simulated endpoints and isolated records. Before production, use disposable provider accounts and separate Frappe employees to verify both live consent callbacks, token rotation, repository and folder boundaries, source links and disconnect. Include a DWG whose display name omits its extension and change the assigned resource during search. Confirm the old result never reaches the client.


Autodesk revision inspection uses the [item versions API](https://aps.autodesk.com/en/docs/data/v2/reference/http/projects-project_id-items-item_id-versions-GET/) and [Model Derivative thumbnail](https://aps.autodesk.com/en/docs/model-derivative/v2/reference/http/urn-thumbnail-GET/). Enable both services for the registered app. Previews require an existing derivative. Muster never starts a translation job. No provider token is sent to the drawing viewer.

## Mattermost

Mattermost is an Inbox source, not a search provider. An employee reads recent posts and threads only in channels that are approved for the site, selected for the workspace and where the employee is currently a member. Muster posts only when the employee presses Send. Reading never posts.

1. In Mattermost, enable OAuth 2.0 service providers and register a **confidential** OAuth app. Use the same callback as the other providers, for example `https://site.example/api/method/muster_enterprise.providers.callback`. Leave the app untrusted so each employee consents personally.
2. Add the server and client to site_config.json alongside the provider settings above. The origin must be an exact `https://` host with an optional port and no path.

```json
{
  "muster_mattermost_origin": "https://chat.example",
  "muster_mattermost_client_id": "<Mattermost OAuth app ID>",
  "muster_mattermost_client_secret": "<Mattermost OAuth app secret>"
}
```

3. Migrate the app and reload the site's processes. In Muster Settings enable Mattermost and list the approved 26-character channel IDs, one per line. The provider panel shows **Configured** only when the origin, client and secret are present.
4. In each workspace enable Inbox and Mattermost, then select up to ten of the site-approved channel IDs. A workspace with Inbox off, more than ten channels or an unapproved ID offers no Mattermost access. Use the personal restriction **Block Mattermost** to remove one employee.

Consent binds the site, employee, workspace, server origin and channel list. Changing any of them requires new consent. Every read and send rechecks channel membership and that a thread root belongs to the selected channel. Mattermost does not let an OAuth session deauthorize its own app, so disconnect deletes the local credentials and reports `revoked: false`. The employee can remove the app from Mattermost's account settings.

Run `python3 -B tests/mattermost.py` from this directory. It uses simulated Mattermost responses and opens no connection. Before production, verify live consent, membership loss, a changed channel mapping and disconnect with disposable accounts.
