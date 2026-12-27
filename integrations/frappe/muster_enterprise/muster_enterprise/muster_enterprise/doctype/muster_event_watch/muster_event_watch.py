from frappe.model.document import Document


class MusterEventWatch(Document):
    def validate(self):
        from muster_enterprise import event_watch
        event_watch.validate_watch(self)
