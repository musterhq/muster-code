frappe.ui.form.on("Muster Workspace", {
  refresh(frm) {

    if (!frm.is_new()) {
      frm.add_custom_button(__("Check access"), () => {
        if (frm.is_dirty()) return frappe.msgprint(__("Save your changes first."));
        frappe.prompt([{label:__("Employee"),fieldname:"employee",fieldtype:"Link",options:"User",reqd:1}],async ({employee})=>{
          const {message:allowed}=await frappe.call("muster_enterprise.api.check_access",{workspace:frm.doc.name,employee});
          frappe.msgprint({title:__("Desktop access"),message:allowed.length?allowed.map(label=>frappe.utils.escape_html(__(label))).join("<br>"):__("No access to this workspace.")});
        },__("Check access"),__("Show access"));
      });
      frm.add_custom_button(__("Individual limits"), () => frappe.set_route("List", "Muster Restriction", {workspace:frm.doc.name}));
      frm.add_custom_button(__("Manage members"), () => frappe.set_route("Form", "User Group", frm.doc.user_group));
    }
    frappe.call("muster_enterprise.api.available_models").then(({message})=>{
      if (!message || !frm.fields_dict.agent_profile) return;
      frm.set_df_property("agent_profile","fieldtype","Select");
      frm.set_df_property("agent_profile","options",["",...message].join("\n"));
      frm.refresh_field("agent_profile");
    });
  },
});
