frappe.ui.form.on("Muster Skill Assignment", {
  setup(frm) {
    frm.set_query("workspace", () => ({filters: {enabled: 1}}));
    frm.set_query("skill", () => ({filters: {enabled: 1}}));
    frm.set_query("user", () => ({filters: {enabled: 1, name: ["!=", "Guest"]}}));
  },
  audience(frm) {
    const clear = {};
    if (frm.doc.audience !== "User" && frm.doc.user) clear.user = null;
    if (frm.doc.audience !== "User Group" && frm.doc.user_group) clear.user_group = null;
    if (Object.keys(clear).length) return frm.set_value(clear);
  },
});
