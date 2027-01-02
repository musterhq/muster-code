app_name = "muster_enterprise"
app_title = "Muster Enterprise"
app_publisher = "Muster"
app_description = "Managed workspaces for Muster"
app_email = "support@themuster.dev"
app_license = "MIT"
after_install = "muster_enterprise.install.setup"
after_migrate = "muster_enterprise.install.setup"
# Desk reads frappe.boot.muster_flow_installed to hide Flow settings on a site without Frappe Flow (v15).
boot_session = "muster_enterprise.compat.boot"
_private = ("Muster Resident Agent", "Muster Resident Turn", "Muster Chat", "Muster Message", "Muster Lesson", "Muster Publication", "Muster Connection", "Muster Annotation", "Muster File Review", "Muster Plan", "Muster Draft", "Muster Draft Revision", "Muster Inbox Receipt", "Muster Delegated Work", "Muster Delegated Event", "Muster Flow Request", "Muster Flow Attachment", "Muster Native Run", "Muster Computer Usage", "Muster Work Order", "Muster Project Message")
has_permission = {dt: "muster_enterprise.api.no_direct_access" for dt in _private}
permission_query_conditions = {dt: "muster_enterprise.api.no_direct_rows" for dt in _private}
scheduler_events = {"cron": {"*/5 * * * *": ["muster_enterprise.always_on.dispatch", "muster_enterprise.learning.retry_publications", "muster_enterprise.routines.dispatch", "muster_enterprise.event_watch.dispatch", "muster_enterprise.project_worker.dispatch", "muster_enterprise.automatic_orders.tick"]}}
doc_events = {dt: {"after_insert": "muster_enterprise.inbox.wake"}
              for dt in ("Notification Log", "ToDo", "Muster Message")}
# Notify only after a successful commit. The marker contains no tenant data.
for kind in ("Muster Project","Muster Task","Muster Settings","Muster Workspace","Muster Restriction","Muster Connection",
             "Muster Lesson","User Group","User Permission","Role","User","Custom DocPerm",
             "DocShare","Workflow","Client Script","Server Script","Custom Field","Property Setter"):
    doc_events[kind] = {event: "muster_enterprise.policy.invalidate" for event in ("on_update","on_trash")}

# Installed Python functions remain subject to the Flow agent's enabled tools and role checks.
# Only Frappe Flow (v16 core) reads this hook; on v15 nothing imports the module for it.
flow_tools = ["muster_enterprise.project_evidence.inspect_project_evidence"]

doc_events["Muster Message"]["after_insert"] = ["muster_enterprise.inbox.wake", "muster_enterprise.device_sync.change"]
for kind in ("Muster Draft", "Muster Chat", "Muster Resident Turn"):
    doc_events[kind] = {"on_update": "muster_enterprise.device_sync.change"}
