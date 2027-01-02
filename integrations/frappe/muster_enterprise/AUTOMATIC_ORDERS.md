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

The worker prepares two files, runs Node tests in a read-only network-isolated disposable container, checks the independent review, opens a pull request and waits for a person, then compares the files and merged tree with the tested content. It publishes a private GitHub source release.

**A person approves every merge by default.** The model review is the first gate only. Once it passes, the order opens the pull request and stops in *Awaiting approval*. The rule's employee gets an approval card in their Inbox with a link to the pull request, its checks and the review. **Approve** merges that exact pull request head and publishes the release; **Decline** stops the order and leaves the pull request open. The approval must arrive while the rule is still live (at most 24 hours). An administrator can list a rule under **Muster Settings → Automatic orders → Merge without asking a person (not recommended)**; only those rules merge after the model review alone.

**Background jobs and retries.** The scheduler enqueues one deduplicated job per live rule on the `long` queue with a 25-minute timeout, so one slow rule never holds up another. A rate limit (429), a server error (5xx), a timeout or a lost connection retries with a backoff that starts at one minute and doubles up to one hour, for up to 8 attempts. A refusal (for example a rejected key, a permission change or a review that asks for changes) blocks the order at once. When the employee's background allowance is spent, the order waits for the next budget day. Failures go to the Error Log with the rule, order, error type, status and attempt only. It does not deploy customer infrastructure. Use an isolated runner and human approval for production. Model-generated tests and a second role using the same model do not substitute for independently owned production CI.

## Operations

Enable authenticated site settings for automatic orders and install the worker as a supervised Frappe service. A dedicated worker can run from the bench sites directory using `python -m muster_enterprise.automatic_orders <site>` with the bench Python environment. Avoid duplicate delivery workers on the same channel. Credentials and site paths stay on the host. Disable the rules and withdraw the delivery grant after use. Monitor **Muster Work Order** records through the employee's authorized project and private chat. A blocked review does not publish a release. Do not resend an uncertain delivery without checking the destination first.
