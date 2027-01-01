frappe.ui.form.on("Muster Project", {
  refresh(frm) {
    if (frm.is_new()) return;
    frm.add_custom_button(__("View tasks"), () => frappe.set_route("List", "Muster Task", {project: frm.doc.name}));
    frm.add_custom_button(__("Add task"), () => frappe.new_doc("Muster Task", {project: frm.doc.name}));
  }
});
