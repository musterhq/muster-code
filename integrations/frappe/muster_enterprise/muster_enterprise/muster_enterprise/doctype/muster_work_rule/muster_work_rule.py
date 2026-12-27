from frappe.model.document import Document

class MusterWorkRule(Document):
    def validate(self):
        from muster_enterprise.automatic_orders import validate_rule
        validate_rule(self)
