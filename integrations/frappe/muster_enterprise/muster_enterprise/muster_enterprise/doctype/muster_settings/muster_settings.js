frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    frm.add_custom_button(__("Add a workspace"), () => frappe.new_doc("Muster Workspace"));
    frm.add_custom_button(__("Schedules"), () => frappe.set_route("List", "Muster Routine"));
    frm.add_custom_button(__("Manage people"), () => frappe.set_route("List", "User"));
    const root = frm.fields_dict.start.$wrapper.empty();
    const {message: status} = await frappe.call("muster_enterprise.api.summary");
    const grid = $("<div>").css({display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:"10px",marginTop:"10px"}).appendTo(root);
    for (const [label,count,dt,note] of [
      [__("Groups"),status.groups,"User Group",__("Manage membership")],
      [__("Active workspaces"),status.workspaces,"Muster Workspace",__("Assign tools and agents")],
      [__("Individual limits"),status.limits,"Muster Restriction",__("Narrow group access")],
    ]) {
      const button = $('<button type="button" class="btn btn-default">').css({textAlign:"left",height:"auto",whiteSpace:"normal",padding:"15px",borderRadius:"12px"}).appendTo(grid);
      $("<div>").text(label).css({fontWeight:500}).appendTo(button);
      $("<div>").text(count).css({fontSize:"23px",fontWeight:600,margin:"6px 0"}).appendTo(button);
      $('<span class="text-muted">').text(note+" →").css("font-size","12px").appendTo(button);
      button.on("click",()=>frappe.set_route("List",dt));
    }
    const hint = !status.groups ? __("Start by creating a group for your team.") :
      !status.workspaces ? __("Add a workspace and assign a group to give employees access.") :
      __("Employees sign in with their work accounts. Open a workspace to check someone's access.");
    $('<div class="text-muted">').text(hint).css({marginTop:"12px"}).appendTo(root);
    if (status.pending) $('<div class="text-warning">').text(__("Memory updates need attention. Check the publication worker.")).appendTo(root);
  }
});
