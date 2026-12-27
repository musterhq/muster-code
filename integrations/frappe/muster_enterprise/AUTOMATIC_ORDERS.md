# Unattended private work orders

An administrator can preauthorize a single, time-limited request. Ordinary Inbox items still require the employee to start a task. This implementation supports private employee workflows. It is not a general deployment service for arbitrary repositories.

## Configure the site

Install the Frappe app, migrate, and set up the employee's OAuth connections. Configure a source workspace for the connected accounts. Assign a project workspace to the employee with Task create, read and write access, agent access, project access, a configured model, and a team. The project and source workspace can differ. Revoking the underlying grants prevents subsequent work. An expired rule must not hide previously authorized history.

Create **Muster Work Rule** as System Manager. Set the source and destination, employee, one-time prefix and time window. Use a unique prefix on that account, and enable only one rule for a given request. Turn on unattended work explicitly. The current worker accepts only these sources.

- Gmail requires the employee's enabled “from me to me” watch for Muster and a Gmail message in Sent. Use the subject `Muster <prefix>: <request>`. Only a matching, bounded plain-text body is read. The result goes to Muster.
- WhatsApp requires the linked self-chat gateway, the matching opt-in and an owner-only directory for the gateway inbox and outbox. Use `@muster <prefix>: <request>`. The worker must not point at a group or shared directory.
- Mattermost requires an employee OAuth grant and a private channel with exactly the employee and bot. Use `@muster <prefix>: <request>`. A reply is posted only to the verified request thread. Run one intake owner for this route to avoid competing replies.

For site review, use an Evidence specialist reporting to the lead and assign the enabled Python Flow tool `muster_enterprise/inspect_project_evidence` to the agent. Give the employee the relevant record and drawing permissions. The evidence check examines up to 25 attachments per scope and 30 pages per eligible PDF up to 12 MB. A negative text match is not an inspection or a safety certification.

## Private code delivery

Use a newly initialized private module repository with main and only README.md or LICENSE at the base, a single trusted employee, and separate Engineering, QA and Reviewer roles reporting to the lead. Pin the repository name, its numeric ID, starting SHA, version, workspace, employee, Docker image ID and release grant in the secure host configuration. A rule alone cannot select any other destination. Provision a dedicated short-lived credential restricted to that repository in the worker environment. Do not include secrets in rules, messages or model input.

The worker prepares two files, runs Node tests in a read-only network-isolated disposable container, checks the independent review and compares the files and merged tree with the tested content. It publishes a private GitHub source release. It does not deploy customer infrastructure. Use an isolated runner and human approval for production. Model-generated tests and a second role using the same model do not substitute for independently owned production CI.

## Operations

Enable authenticated site settings for automatic orders and install the worker as a supervised Frappe service. A dedicated worker can run from the bench sites directory using `python -m muster_enterprise.automatic_orders <site>` with the bench Python environment. Avoid duplicate delivery workers on the same channel. Credentials and site paths stay on the host. Disable the rules and withdraw the delivery grant after use. Monitor **Muster Work Order** records through the employee's authorized project and private chat. A blocked review does not publish a release. Do not resend an uncertain delivery without checking the destination first.
