# Set up Muster for your organisation

This guide is for the person who runs your Frappe site. You don't need to edit any file. Everything is in **Muster Settings**, in Frappe Desk. It works the same on your own server and on Frappe Cloud.

You need the **System Manager** role.

## How the Integrations tab works

Open **Muster Settings** and choose the **Integrations** tab. It has one section for each service. Each section shows:

- **A status.** *Not set up* means nothing is filled in yet. *Ready* means Muster has what it needs. *Problem* tells you, in one sentence, what is missing.
- **Test connection.** Save first, then press it. Muster makes one harmless check with the service and tells you the result, for example "Connected. Google accepted the sign-in details for Gmail." or "Google rejected the Gmail client secret." It gives up after 10 seconds.
- **A note about the server settings file**, only on older sites. If a value is still kept in the site's `site_config.json`, the section says so and offers **Copy into settings**. Nothing breaks if you leave it: Muster reads the file when the form is empty. A value you type in the form always wins.

Secrets (client secrets, keys) are stored encrypted. After you save, the form shows dots. Muster never shows a secret again, and never sends one to employees' computers or phones.

Turning a service on here doesn't give anyone access by itself. Each workspace still chooses which services it offers, and each employee connects their own account.

## 1. Before you start

1. In **This site's web address**, type the address people use to open your site, for example `https://erp.example.com`. Use `https` and put nothing after the name.
2. If you'll offer GitHub, Jira, Confluence, Autodesk or Mattermost, set **Let employees connect GitHub, Jira, Confluence, Autodesk and Mattermost** to **On**.
3. Save.

Several services ask you for a "redirect" or "callback" address. Use these, with your own site address in front:

- Google: `https://YOUR-SITE/api/method/muster_enterprise.google.callback`
- GitHub, Jira and Confluence, Autodesk and Mattermost: `https://YOUR-SITE/api/method/muster_enterprise.providers.callback`

## 2. Google: Gmail, Drive and Chat

You create a sign-in "client" in Google once. Google suggests one Google Cloud project per service.

1. Open [Google Cloud Console](https://console.cloud.google.com/). Create a project (for example "Muster Gmail").
2. In **APIs & Services → Library**, turn on the Gmail API (or the Google Drive API, or the Google Chat API).
3. In **APIs & Services → OAuth consent screen**, fill in your organisation's name and support email.
4. In **APIs & Services → Credentials**, choose **Create credentials → OAuth client ID → Web application**. Under **Authorised redirect URIs**, add the Google address from step 1 above. Create it.
5. Google shows a **Client ID** and a **Client secret**. Copy them into **Gmail sign-in: client ID** and **Gmail sign-in: client secret**.
6. Repeat for Drive and Google Chat if you offer them.
7. Set **Let employees connect Google** to **On**. Save, then press **Test connection**.
8. In each workspace that should offer Gmail or Drive, tick it in the workspace settings.

## 3. Mattermost

1. In Mattermost, go to **System Console → Integrations → Integration Management** and turn on **OAuth 2.0 Service Provider**.
2. Go to **Product menu → Integrations → OAuth 2.0 Applications → Add**. Leave **Is Trusted** off. Use the providers callback address from step 1 above.
3. Copy the **Client ID** and **Client Secret** into **Mattermost app ID** and **Mattermost app secret**. In **Mattermost address**, type your server's address, for example `https://chat.example.com`.
4. In the **Connections** tab, list the channel IDs people may use, one per line.
5. Save and press **Test connection**.

## 4. Work email and Outlook

There is nothing to paste for these. Muster reads each person's own mailbox through Frappe:

1. In Frappe, add the person's mailbox as an **Email Account** with incoming mail turned on. For Outlook, sign in with Microsoft through a **Connected App**.
2. Link the mailbox to the person under **User → Email**.
3. Tick **Work email** or **Outlook** in the **Connections** tab and in the workspace.

**Test connection** counts the mailboxes that receive mail.

## 5. WhatsApp

Messages come from a WhatsApp gateway that your organisation or its provider runs.

1. Paste the rules the gateway gave you into **Message gateway rules**. Paste group rules into **Group assistant rules** if you use the group assistant.
2. Save. Muster encrypts any secret in the rules when you save.
3. **Test connection** checks that the rules are complete. WhatsApp sends messages to your site, so there is nothing for Muster to call.

## 6. Jira and Confluence

1. Open [developer.atlassian.com](https://developer.atlassian.com/console/myapps/) → **Create → OAuth 2.0 integration**.
2. Under **Permissions**, add Jira API (read Jira work) and Confluence API (search Confluence).
3. Under **Authorization**, use the providers callback address from step 1 above.
4. In **Settings**, copy the **Client ID** and **Secret** into **Atlassian app ID** and **Atlassian app secret**.
5. Save and press **Test connection**. In each workspace, tick Jira and Confluence and choose the site, project and space.

## 7. GitHub

1. In GitHub, go to **Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Use the providers callback address from step 1 above. Give it read-only **Issues**, **Pull requests** and **Metadata** permissions, nothing else. Turn on expiring user tokens.
3. Install the app only on the repositories people need.
4. Copy the **Client ID** into **GitHub app client ID**. Choose **Generate a new client secret** and paste it into **GitHub app client secret**.
5. Save and press **Test connection**. In each workspace, tick GitHub and type the repository as `owner/repository`.

## 8. Autodesk Docs

1. At [aps.autodesk.com](https://aps.autodesk.com/myapps/), create an app of type **Desktop, Mobile, Single-Page App** (a public app: no secret). Turn on the Data Management API.
2. Use the providers callback address from step 1 above.
3. Copy the **Client ID** into **Autodesk app client ID**.
4. Save and press **Test connection**. In each workspace, tick Autodesk and enter the project and folder.

## 9. Shared memory (Hindsight)

1. Type your Hindsight service's address in **Hindsight address** and paste its key in **Hindsight key**.
2. Save. In the **Agents & memory** tab, choose **Site default** as the destination and pick a memory mode. Start with *Review only*.
3. Press **Test connection**. It asks Hindsight for its list of memory banks.

**More Hindsight destinations** is only for sites that publish to more than one Hindsight service. **Withdrawal records folder** is a folder on the server; on a hosted site, ask your host for one.

## 10. Models: adding models without Flow

You add the models people can use in the **Models** section. This works on every Frappe version and doesn't need the Flow app.

### A model from a provider

1. Under **Models people can choose**, add a row.
2. **Name people see**: what people pick, for example "Company assistant". Don't start it with "Flow" or use a slash.
3. **Connection type**: OpenAI-compatible. This covers the OpenAI API, routers, company gateways and servers you run yourself.
4. **Address**: the provider's API address, for example `https://api.openai.com/v1`. A server on the same computer can use `http://127.0.0.1:PORT/v1`.
5. **Model ID**: the exact name the provider uses, for example `gpt-4o-mini`.
6. **API key**: from the provider's dashboard. Leave it empty for a server that needs no key.
7. **Allowed roles**: leave empty so everyone with workspace access can use it, or list Frappe roles, one per line.
8. **Price per million input/output tokens** are optional. Fill them in if you want Muster to show costs.
9. Save, open the row and press **Test this model**. Muster sends one tiny message and tells you whether the model answered.

### Models from a router or gateway

1. Under **Add models from a router or gateway**, type the router's address (for example `https://router.example.com/v1`) and its API key. Save.
2. Press **Fetch models**. Muster lists the router's chat models and leaves out image, speech and embedding models.
3. Tick the ones people may use and press **Add selected**. Each becomes a row in the table, with the router's key. Test one to check.

### Give a workspace a model

Open the workspace, go to **Agent**, choose **Agent setup → Choose model** and pick the model by its name. Set a daily budget. To let members pick from every chat model on your router, choose a router model there, save and press **Agent setup → Enable provider catalog**.

### If your site has Flow

On Frappe v16 sites with the Flow app, a section called **Also offer Flow models** appears. It is on by default, so Flow models keep showing next to yours. Turn it off to offer only the models in the table.

### Older sites

If your site kept models in the server settings file, the upgrade copies each one into the table with the same name, so workspaces keep working. Keys move into the encrypted API key field. On-device models (such as "On this Mac") stay in the file.

## 11. Automatic orders

1. Set up the work rules in **Muster Work Rule** first.
2. Set **Run automatic orders** to **On** and save. They run every five minutes.
3. **Self-chat gateway folder** and **Private code delivery** are only for the WhatsApp self-chat source and code delivery. Leave them empty otherwise.

**Test connection** checks that the switch is on and the scheduler is running.

## 12. 24/7 agents

In the **Agents & memory** tab, turn on **Enable workspace agents** and set **24/7 agents per employee** above zero. The site's scheduler must be on. **Test connection** checks both.

## Advanced: pilot features

This collapsed section holds settings for features in pilot. Leave it empty unless Muster support sends you something to paste.

## On Frappe Cloud

Frappe Cloud doesn't let you edit server files without a support ticket. With Muster Settings you don't need one:

1. Install the Muster app on your site from the Frappe Cloud dashboard (**Apps → Install app**) and let it migrate.
2. Open your site, go to **Muster Settings → Integrations** and follow the steps above for each service.
3. Use your site's own address (for example `https://yourcompany.frappe.cloud`) as **This site's web address** and in every callback address.
4. The scheduler is normally on at Frappe Cloud. If a Test connection says it's off, turn it on from the dashboard.

Two settings need a server folder or program path and don't apply on Frappe Cloud: **Withdrawal records folder** for Hindsight, and the Node.js and LibreOffice program paths in Advanced. Ask Frappe Cloud support if you need them.

## If something doesn't work

- **Problem** in a section: read its sentence. It says what's missing.
- **Test connection** says a service rejected the secret: copy it again from the place the field's description names. Some services show a secret only once; make a new one if you need to.
- **An employee sees "Your administrator needs to finish Google setup in Muster Settings"**: open that section, check its status and press Test connection. Also check that the workspace offers the service.
- **Values still in the server settings file**: press **Copy into settings** in that section, then manage them in the form.
