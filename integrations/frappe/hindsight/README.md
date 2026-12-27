# Private lesson index

Frappe is the authority for lesson text, membership, review and withdrawal. Hindsight supplies ranked document IDs. To keep private chat text local, the search query uses sorted words shared with the latest 200 available documents or a generic guidance query. Every hit is checked against Frappe again. A fact, summary or snippet from the index is never copied into a response. Only an explicit proposal enters review. A rejection retains the original revision in Frappe. The author can submit a correction for the same audience and destination. An independent reviewer approves the exact displayed revision. The four destination labels identify a lesson's intended use within the assigned workspace. They grant no access outside that workspace.

## Provision a site

Run the controller under a trusted deployment account on the approved Linux host running the site's workers and web processes. Use a local Docker daemon with Compose v2. Keep Docker and the deployment policy inaccessible to web requests and Desk users. The example uses a dedicated host. The index binds only its API on loopback, requires a per-site bearer key, uses local chunk extraction with no LLM provider and persists its database in a named volume. The control panel has no published port.

1. Generate a unique random key with your secret manager (at least 32 characters). Put it in the site's protected site_config.json as muster_hindsight_key. Never give it to a desktop, mobile app or agent. Docker administrators can read container environment variables.
2. Resolve the reviewed Hindsight image to its immutable digest. Pin the digest from the approved registry. Use the immutable Muster Settings site ID, an unused loopback port and a persistent directory outside both the site's backups and Docker volumes. Keep the deployment file operator-owned. For example, replace all placeholders in this policy.

```json
{
  "host": "purchasing-01",
  "site": "<Muster Settings site ID>",
  "site_config": "/srv/bench/sites/buy.example.org/site_config.json",
  "port": 18888,
  "image": "images.hindsight.ai/hindsight@sha256:<64 lowercase hex digits>",
  "state": "/srv/muster-index/buy"
}
```

3. Run `python3 reconcile.py /etc/muster/buy.json` from this directory. Give the Frappe web and worker accounts traversal access to the state directory and read/write access only to its withdrawals subdirectory. Merge the two printed settings into the same site_config.json. Reload workers and web processes and enable the scheduler. No Docker access is needed by Frappe.
4. Run the same deployment command on restart and on a periodic host timer. The same site ID selects the same Compose project and volume. A wrong host, changed port, or missing recorded withdrawal directory halts reconciliation. A health failure triggers one restart and another health check. Repeated failure exits nonzero. Alert on failure and leave the destination unchanged.

## Recovery

The scheduler runs `muster_enterprise.learning.retry_publications`. Approval and its publication row commit together. Publication reads the canonical record under a lock, checks the author and reviewer again, and sends only the lesson body with the revision as document ID. It checks the stored text and a positive memory unit count before making the lesson available. If the process stops after retain, the next run looks up that ID before writing. The oldest ten jobs are reconciled per pass, including available jobs whose index was lost.

Withdrawals create a durable marker before the Frappe transaction completes. An interrupted withdrawal can therefore hide a record early. Retry withdrawal to complete cleanup. Replicate the withdrawal directory separately as append-only state. Never roll it back or initialize empty storage when restoring a site. With the site offline, restore the latest markers first, restore the original site ID and configuration, then run reconciliation and the scheduler. A missing state path blocks publication and retrieval. A lost revocation ledger requires manual reconciliation before service resumes. A restored index cannot supply withdrawn text even before its deletion job runs.

## Verification

Run from integrations/frappe with `python3 -B muster_enterprise/tests/learning.py` and `python3 -B muster_enterprise/tests/learning_controller.py`. These use simulated Frappe storage, HTTP and Compose. On a disposable deployment, verify that unauthenticated bank access fails, repeat setup twice, restart the index, test a purchase lesson with distinct users, withdraw it and restore the old database against the current withdrawal directory. Verify that recall stays empty after recovery.

The deployment follows the [upstream container layout](https://github.com/vectorize-io/hindsight/blob/v1.4.1/README.md), [built-in API key extension](https://github.com/vectorize-io/hindsight/blob/v1.4.1/hindsight-api-slim/hindsight_api/extensions/builtin/tenant.py), [local extraction settings](https://github.com/vectorize-io/hindsight/blob/v1.4.1/hindsight-api-slim/hindsight_api/config.py) and [document, retain and recall contracts](https://github.com/vectorize-io/hindsight/blob/v1.4.1/hindsight-docs/static/openapi.json).
