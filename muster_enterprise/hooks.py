app_name = "muster_enterprise"
app_title = "Muster Enterprise"
app_publisher = "Muster"
app_description = "Managed workspaces for Muster"
app_email = "support@themuster.dev"
app_license = "MIT"
after_install = "muster_enterprise.install.setup"
after_migrate = "muster_enterprise.install.setup"
_private = ("Muster Chat", "Muster Message", "Muster Lesson", "Muster Publication", "Muster Connection", "Muster Annotation", "Muster Plan", "Muster Draft", "Muster Draft Revision", "Muster Inbox Receipt")
has_permission = {dt: "muster_enterprise.api.no_direct_access" for dt in _private}
permission_query_conditions = {dt: "muster_enterprise.api.no_direct_rows" for dt in _private}
scheduler_events = {"cron": {"*/5 * * * *": ["muster_enterprise.learning.retry_publications", "muster_enterprise.routines.dispatch", "muster_enterprise.event_watch.dispatch"]}}
doc_events = {dt: {"after_insert": "muster_enterprise.inbox.wake"}
              for dt in ("Notification Log", "ToDo", "Muster Message")}
# Notify only after a successful commit. The marker contains no tenant data.
for kind in ("Muster Settings","Muster Workspace","Muster Restriction","Muster Connection",
             "Muster Lesson","User Group","User Permission","Role","User","Custom DocPerm",
             "DocShare","Workflow","Client Script","Server Script","Custom Field","Property Setter"):
    doc_events[kind] = {event: "muster_enterprise.policy.invalidate" for event in ("on_update","on_trash")}
