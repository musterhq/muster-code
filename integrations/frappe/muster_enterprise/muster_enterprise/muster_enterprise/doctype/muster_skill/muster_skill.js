frappe.ui.form.on("Muster Skill", {
  refresh(frm) {
    if (frm.is_new() || !frappe.user.has_role("System Manager")) return;
    frm.add_custom_button(__("Skill assignments"), () =>
      frappe.set_route("List", "Muster Skill Assignment", {skill: frm.doc.name}));
    if (frm.doc.enabled) {
      frm.add_custom_button(__("Assign skill"), () => {
        if (frm.is_dirty()) return frappe.msgprint(__("Save your changes first."));
        frappe.new_doc("Muster Skill Assignment", {skill: frm.doc.name});
      });
    }
  },
});
