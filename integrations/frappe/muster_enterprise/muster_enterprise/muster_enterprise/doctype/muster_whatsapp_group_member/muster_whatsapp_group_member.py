from frappe.model.document import Document


class MusterWhatsAppGroupMember(Document):
    def validate(self):
        from muster_enterprise import group_bot
        group_bot.validate_member(self)
