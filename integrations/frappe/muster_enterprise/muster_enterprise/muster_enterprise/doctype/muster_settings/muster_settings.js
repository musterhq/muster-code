frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    frm.add_custom_button(__("Add a workspace"), () => frappe.new_doc("Muster Workspace"));
    frm.add_custom_button(__("Schedules"), () => frappe.set_route("List", "Muster Routine"));
    frm.add_custom_button(__("Manage people"), () => frappe.set_route("List", "User"));
    // Frappe Flow ships with Frappe v16. A site without it (Frappe v15) uses site model profiles only.
    const flow = !!frappe.boot.muster_flow_installed;
    if (flow) {
      frm.add_custom_button(__("Flow providers"),()=>frappe.set_route("List","Flow Provider"),__("Model setup"));
      frm.add_custom_button(__("Flow models"),()=>frappe.set_route("List","Flow Model"),__("Model setup"));
    }
    if (frappe.user.has_role("System Manager")) {
      if (flow) frm.add_custom_button(__("Browse models"),musterBrowseModels,__("Model setup"));
      frm.add_custom_button(__("User assignments"),()=>frappe.set_route("List","Muster Model Assignment"),__("Model setup"));
    }
    const root = frm.fields_dict.start.$wrapper.empty();
    const {message: status} = await frappe.call("muster_enterprise.api.summary");
    const guide=$("<div>").css({padding:"14px 16px",background:"var(--control-bg)",borderRadius:"12px",marginTop:"10px"}).appendTo(root);
    $("<strong>").text(__("Connect a model")).appendTo(guide);
    $("<div>").addClass("text-muted").css({marginTop:"4px"}).text(flow
      ? __("Add OmniRoute or another provider in Flow, fetch its catalog, then enable the models you want. Choose the workspace default under Agent. User assignments apply to one employee in one workspace.")
      : __("The site operator adds model profiles to this site. Choose the workspace default under Agent. User assignments apply to one employee in one workspace. Flow providers and models: available when Frappe Flow is installed.")).appendTo(guide);
    const actions=$("<div>").css({display:"flex",gap:"8px",flexWrap:"wrap",marginTop:"10px"}).appendTo(guide);
    if (frappe.user.has_role("System Manager")) {
      if (flow) $('<button type="button" class="btn btn-sm btn-primary">').text(__("Browse models")).appendTo(actions).on("click",musterBrowseModels);
      $('<button type="button" class="btn btn-sm btn-default">').text(__("User assignments")).appendTo(actions).on("click",()=>frappe.set_route("List","Muster Model Assignment"));
    }
    for(const [label,dt] of [...(flow?[[__("Flow providers"),"Flow Provider"],[__("Flow models"),"Flow Model"]]:[]),[__("Assign to workspace"),"Muster Workspace"]]){
      $('<button type="button" class="btn btn-sm btn-default">').text(label).appendTo(actions).on("click",()=>frappe.set_route("List",dt));
    }
    const grid = $("<div>").css({display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:"10px",marginTop:"10px"}).appendTo(root);
    for (const [label,count,dt,note] of [
      [__("Models"),status.models,flow?"Flow Model":"Muster Workspace",flow?__("Manage approved models"):__("Assign site profiles")],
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
      ["atlassian","Atlassian",__("Jira issues and Confluence pages in assigned projects")],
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

// What agents may do: one fixed row per Muster tool, and the reviewed Frappe Flow tools beside them.
frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    const fields = frm.fields_dict || {};
    const grid = fields.agent_tools && fields.agent_tools.grid;
    if (grid) {
      grid.cannot_add_rows = true;
      frm.set_df_property("agent_tools", "cannot_delete_rows", 1);
    }
    const html = fields.flow_tools_html;
    if (!html || !frappe.user.has_role("System Manager")) return;
    const root = html.$wrapper.empty();
    const {message: flow} = await frappe.call({method: "muster_enterprise.agent_tools.flow_tools", type: "GET"});
    if (!flow) return;
    $("<strong>").text(__("Frappe Flow tools")).appendTo(root);
    if (!flow.installed) {
      $('<div class="text-muted">').text(__(flow.note)).appendTo(root);
      return;
    }
    $('<div class="text-muted">').text(flow.tools.length
      ? __("Reviewed Flow tools. Choose them per workspace on its Frappe Flow tab.")
      : __("No Flow tools are enabled.")).appendTo(root);
    const list = $("<ul>").css({margin: "6px 0 0", paddingLeft: "18px"}).appendTo(root);
    for (const name of flow.tools) $("<li>").text(name).appendTo(list);
  },
});

frappe.ui.form.on("Muster Settings", {
  refresh(frm) {
    if (!frappe.user.has_role("System Manager")) return;
    frm.add_custom_button(__("Skill library"), () => frappe.set_route("List", "Muster Skill"), __("Skills"));
    frm.add_custom_button(__("Skill assignments"), () => frappe.set_route("List", "Muster Skill Assignment"), __("Skills"));
  },
});

// Discovery is always an explicit administrator action. The provider owns its secret.
function musterBrowseModels() {
  let generation = 0, selected = "";
  const dialog = new frappe.ui.Dialog({
    title: __("Available models"),
    fields: [
      {fieldname:"provider",label:__("Flow provider"),fieldtype:"Link",options:"Flow Provider",reqd:1,
        get_query:()=>({filters:{enabled:1}}),onchange:()=>{if (selected!==dialog.get_value("provider")) {selected=dialog.get_value("provider");generation++;render([]);}}},
      {fieldname:"filter",label:__("Filter models"),fieldtype:"Data"},
      {fieldname:"results",fieldtype:"HTML"},
    ],
    primary_action_label: __("Fetch models"),
    primary_action: async values => {
      const provider=values.provider;
      if (!provider) return;
      selected=provider;
      const current=++generation;
      const valid=()=>generation===current && dialog.get_value("provider")===provider;
      output.empty().text(__("Checking the provider…"));
      try {
        const {message}=await frappe.call({method:"muster_enterprise.provider_catalog.discover",type:"POST",args:{provider}});
        if (!valid() || message?.provider!==provider) return;
        render(message.models,true);
      } catch {
        if(valid()) output.empty().text(__("Couldn’t load the provider catalog. Check the connection or register a model manually."));
      }
    },
  });
  const output=dialog.fields_dict.results.$wrapper;
  let list=[],loaded=false;
  function render(rows,ready=false) {
    list=rows;loaded=ready;output.empty();
    if(!ready)return;
    const provider=dialog.get_value("provider");
    const query=(dialog.get_value("filter")||"").toLocaleLowerCase().trim();
    const matches=rows.filter(row=>(row.id+" "+row.registered).toLocaleLowerCase().includes(query));
    $("<p>").addClass("text-muted").text(__("{0} of {1} models",[matches.length,rows.length])).appendTo(output);
    const panel=$("<div>").css({maxHeight:"340px",overflowY:"auto"}).appendTo(output);
    let count=0;
    const next=$('<button type="button" class="btn btn-default btn-sm">').text(__("Show more")).appendTo(output);
    const page = () => {
      const end=Math.min(matches.length,count+100);
      for (const row of matches.slice(count,end)) {
      const item=$("<div>").css({display:"flex",alignItems:"center",gap:"10px",padding:"9px 0",borderTop:"1px solid var(--border-color)"}).appendTo(panel);
      $("<span>").css({flex:1,overflowWrap:"anywhere"}).text(row.id).appendTo(item);
      if(row.registered)$("<span>").addClass("text-muted").text(row.registered).appendTo(item);
      $('<button type="button" class="btn btn-default btn-sm">').text(row.registered?__("Open model"):__("Add model"))
        .appendTo(item).on("click",()=>{
          if(dialog.get_value("provider")!==provider)return;
          dialog.hide();
          if(row.registered)frappe.set_route("Form","Flow Model",row.registered);
          else frappe.new_doc("Flow Model",{provider,model_id:row.id,title:(provider+" · "+row.id).slice(0,140),enabled:0});
        });
    }
      count=end;
      next.toggle(count<matches.length);
    };
    next.on("click",page);
    page();
    if(!matches.length)$("<p>").text(rows.length?__("No matches. Try another name."):__("No models were returned. You can still register a model manually.")).appendTo(output);
  }
  dialog.fields_dict.filter.$input.on("input",()=>render(list,loaded));
  dialog.$wrapper.on("hidden.bs.modal",()=>{generation++;});
  dialog.show();
}
