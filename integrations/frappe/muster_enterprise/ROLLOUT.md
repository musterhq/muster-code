# Roll out Muster to a team

Give employees one address, their own Frappe sign-in and a workspace that matches their job. Start with a small group before inviting everyone.

## 1. Prepare the site

- A site operator installs the [Frappe v16 companion](README.md#install-on-a-bench) once, then verifies the web service, scheduler and workers. Each independent organisation needs its own site. Keep personal installations separate.
- A System Manager opens **Muster Settings** in Desk. Check the organisation name, sign-in and the two public OAuth clients under **Sign-in**. Installation provisions **Muster Desktop** and **Muster Mobile**. Keep consent enabled. Employees only need the site's HTTPS origin, such as `https://erp.example.org`.
- Add the approved models and set the budget before enabling agent work. Follow [Set up Muster](ADMIN_SETUP.md): every integration and model is set up in **Muster Settings → Integrations**, with a Test connection button, on your own server or on Frappe Cloud. Use a low pilot budget and enable only the services needed. Do not distribute provider keys.

## 2. Give one team access

1. In **People**, verify each pilot user has an enabled Desk account and the intended Frappe roles and User Permissions. Test with a regular employee account.
2. In **Groups**, create a User Group and add just the pilot employees. Members can see existing team history, so keep differently scoped teams in separate groups.
3. Choose **Add a workspace**. Give it a name, select the group and set the work function and industry. For example, an Implementation workspace might allow team messages, private notes and an approved agent. An HR workspace should have a separate group. Guidance helps agents interpret work. It grants no additional access.
4. Set workspace tools, budgets and review permissions. Link ERP records only when the relevant apps are installed and the group needs them. Keep record editing off until server validations and user permissions have been tested. Site-level service switches must also be on. **Individual limits** can narrow a person's access.
5. Save, then use **Check access** on the workspace for one member and one non-member. Confirm the employee sees the correct tools and the outsider has no access. Verify a restricted document stays restricted when requested by name.

## 3. Connect a personal installation

| Device | Instructions |
| --- | --- |
| Existing desktop | **File → Open Organisation…** opens a separate work window. Keep your personal window open. |
| New desktop | Choose **Sign in to your organisation** on first launch. |
| Mobile | Open **Settings → Organisation** and sign in with the native app. |

Enter the site address without a Desk path or hosting dashboard URL. Continue in the system browser, confirm the correct employee identity and approve the request. Return to Muster and check the workspace name. Personal chats and provider logins are not imported. Each employee connects their own approved services separately.

## 4. Verify before expanding

- **Empty workspace list** — Check group membership, workspace activation and individual restrictions. Refresh the app. A successful sign-in alone grants no workspace.
- **Missing tool** — Check both site and workspace switches, employee permissions and personal consent. Check model availability and budget if an agent cannot start.
- **Memory** — Start in review-only mode. Assign independent reviewers and configure the [private Hindsight service](https://github.com/musterhq/muster-code/blob/agent-v0.3.22/integrations/frappe/hindsight/README.md) before publishing. Test one approved lesson and one rejected proposal. Only the approved, indexed revision should be recalled.
- **Offboarding** — Remove a test member, then retry from their already-open session. Confirm the next request is refused and the workspace disappears on refresh. Review any separate external grants.
- **Expand** — Bring in the next group only after sign-in, permitted work, denied access and revocation all pass. Send each person the same site URL. Never share an administrator session.
