frappe.ui.form.on("Muster Model Assignment", {
  setup(frm) {
    frm.set_query("user", () => ({filters: {enabled: 1, name: ["!=", "Guest"]}}));
    frm.set_query("workspace", () => ({filters: {enabled: 1, allow_agent: 1}}));
  },
  async refresh(frm) {
    const doc = frm.doc;
    const {message: models} = await frappe.call("muster_enterprise.api.available_models");
    if (frm.doc !== doc || !Array.isArray(models)) return;
    // Retain unavailable values so a refresh cannot silently substitute a new provider.
    const choices = [...new Set(["", ...models, doc.model || ""])];
    frm.set_df_property("model", "options", choices.join("\n"));
    frm.set_df_property("model", "fieldtype", "Select");
    frm.refresh_field("model");
    if (doc.model && !models.includes(doc.model)) {
      frm.set_intro(__("This model is unavailable. Choose another or disable this assignment."), "orange");
    } else if (!models.length) {
      frm.set_intro(__("No models are available. Configure an approved model in Muster Settings first."), "orange");
    } else {
      frm.set_intro("");
    }
  },
});
