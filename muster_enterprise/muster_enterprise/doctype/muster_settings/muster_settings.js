frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    frm.add_custom_button(__("Add a workspace"), () => frappe.new_doc("Muster Workspace"));
    frm.add_custom_button(__("Schedules"), () => frappe.set_route("List", "Muster Routine"));
    frm.add_custom_button(__("Manage people"), () => frappe.set_route("List", "User"));
    frm.add_custom_button(__("Flow providers"),()=>frappe.set_route("List","Flow Provider"),__("Model setup"));
    frm.add_custom_button(__("Flow models"),()=>frappe.set_route("List","Flow Model"),__("Model setup"));
    const root = frm.fields_dict.start.$wrapper.empty();
    const {message: status} = await frappe.call("muster_enterprise.api.summary");
    const guide=$("<div>").css({padding:"14px 16px",background:"var(--control-bg)",borderRadius:"12px",marginTop:"10px"}).appendTo(root);
    $("<strong>").text(__("Connect a model")).appendTo(guide);
    $("<div>").addClass("text-muted").css({marginTop:"4px"}).text(__("For OmniRoute, add a Chat Completions provider in Flow and enable its model. Choose it under Workspace → Agent. Existing Flow credentials stay on the server.")).appendTo(guide);
    const actions=$("<div>").css({display:"flex",gap:"8px",flexWrap:"wrap",marginTop:"10px"}).appendTo(guide);
    for(const [label,dt] of [[__("Flow providers"),"Flow Provider"],[__("Flow models"),"Flow Model"],[__("Assign to workspace"),"Muster Workspace"]]){
      $('<button type="button" class="btn btn-sm btn-default">').text(label).appendTo(actions).on("click",()=>frappe.set_route("List",dt));
    }
    const grid = $("<div>").css({display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:"10px",marginTop:"10px"}).appendTo(root);
    for (const [label,count,dt,note] of [
      [__("Models"),status.models,"Flow Model",__("Manage approved models")],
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

frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    const {message:m}=await frappe.call("muster_enterprise.api.memory_overview");
    if (!m) return;
    const picker=frm.fields_dict.memory_profile;
    if(picker && m.profiles.length) {
      frm.set_df_property("memory_profile","fieldtype","Select");
      frm.set_df_property("memory_profile","options",["",...m.profiles].join("\n"));
      frm.refresh_field("memory_profile");
    }
    const body=frm.fields_dict.memory_health.$wrapper.empty();
    const status=$('<div>').css({padding:"14px",borderRadius:"12px",background:"var(--control-bg)"}).appendTo(body);
    $("<strong>").text(__("Hindsight")).appendTo(status);
    $("<div>").text(m.profiles.length ? m.selected : __("No destination provisioned")).appendTo(status);
    $('<div class="text-muted">').text(__("{0} awaiting review · {1} queued · {2} indexed · {3} failed",
      [m.awaiting,m.pending,m.indexed,m.failed])).css({fontSize:"12px",margin:"8px 0"}).appendTo(status);
    if (m.profiles.length) $('<button type="button" class="btn btn-sm btn-default">').text(__("Test connection")).appendTo(status).on("click",async function(){
      if(frm.is_dirty())return frappe.msgprint(__("Save your changes first."));
      $(this).prop("disabled",true).text(__("Checking…"));
      try{
        const {message}=await frappe.call("muster_enterprise.api.check_memory");
        $(this).text(message.available ? __("Connected") : __("Unavailable · Try again"));
      }finally{$(this).prop("disabled",false);}
    });
  },
});

frappe.ui.form.on("Muster Settings", {
  async refresh(frm){
    const {message:summary}=await frappe.call("muster_enterprise.api.summary");
    const root=frm.fields_dict.provider_help.$wrapper.empty();
    $('<p class="text-muted">').text(__("Each employee connects their own account. A site switch never grants access by itself.")).appendTo(root);
    for(const [key,name,scope] of [
      ["gmail","Gmail",__("Search personal mail")],["drive","Google Drive",__("Find files by name")],
      ["mattermost","Mattermost",__("Read and send in approved Inbox channels")],
      ["github","GitHub",__("Issues and pull requests in one repository")],
      ["autodesk","Autodesk Docs",__("Drawing files in one project folder")]
    ]){
      const bar=$("<div>").css({display:"flex",alignItems:"center",justifyContent:"space-between",gap:"10px",padding:"12px 0",borderBottom:"1px solid var(--border-color)"}).appendTo(root);
      const label=$("<div>").appendTo(bar);
      $("<strong>").text(name).appendTo(label);
      $('<div class="text-muted">').text(scope).appendTo(label);
      $('<span class="indicator-pill">').addClass(summary.sources[key]?"green":"gray").text(summary.sources[key]?__("Configured"):__("Setup needed")).appendTo(bar);
    }
  }
});

frappe.ui.form.on("Muster Settings", {
  refresh(frm) {
    if (!frappe.user.has_role("System Manager")) return;
    frm.add_custom_button(__("Skill library"), () => frappe.set_route("List", "Muster Skill"), __("Skills"));
    frm.add_custom_button(__("Skill assignments"), () => frappe.set_route("List", "Muster Skill Assignment"), __("Skills"));
  },
});
