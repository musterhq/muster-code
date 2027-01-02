frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    frm.add_custom_button(__("Add a workspace"), () => frappe.new_doc("Muster Workspace"));
    frm.add_custom_button(__("Schedules"), () => frappe.set_route("List", "Muster Routine"));
    frm.add_custom_button(__("Manage people"), () => frappe.set_route("List", "User"));
    const root = frm.fields_dict.start.$wrapper.empty();
    const {message: status} = await frappe.call("muster_enterprise.api.summary");
    // Flow is optional (Frappe v15 has none). Without it, show no Flow buttons, links or text.
    const flow=!!status.flow;
    frm.toggle_display("flow_section",flow);
    if (frappe.user.has_role("System Manager")) {
      frm.add_custom_button(__("Models"),()=>musterGoTo(frm,"models_section"),__("Model setup"));
      frm.add_custom_button(__("User assignments"),()=>frappe.set_route("List","Muster Model Assignment"),__("Model setup"));
    }
    if (flow) {
      frm.add_custom_button(__("Flow providers"),()=>frappe.set_route("List","Flow Provider"),__("Model setup"));
      frm.add_custom_button(__("Flow models"),()=>frappe.set_route("List","Flow Model"),__("Model setup"));
      if (frappe.user.has_role("System Manager")) frm.add_custom_button(__("Browse Flow models"),musterBrowseModels,__("Model setup"));
    }
    const guide=$("<div>").css({padding:"14px 16px",background:"var(--control-bg)",borderRadius:"12px",marginTop:"10px"}).appendTo(root);
    $("<strong>").text(__("Connect a model")).appendTo(guide);
    $("<div>").addClass("text-muted").css({marginTop:"4px"}).text(__("Add models in the Integrations tab under Models: type one in, or fetch the list from your router. Choose the workspace default under Agent. User assignments apply to one employee in one workspace.")).appendTo(guide);
    const actions=$("<div>").css({display:"flex",gap:"8px",flexWrap:"wrap",marginTop:"10px"}).appendTo(guide);
    if (frappe.user.has_role("System Manager")) {
      $('<button type="button" class="btn btn-sm btn-primary">').text(__("Add models")).appendTo(actions).on("click",()=>musterGoTo(frm,"models_section"));
      $('<button type="button" class="btn btn-sm btn-default">').text(__("User assignments")).appendTo(actions).on("click",()=>frappe.set_route("List","Muster Model Assignment"));
    }
    for(const [label,dt] of [...(flow?[[__("Flow providers"),"Flow Provider"],[__("Flow models"),"Flow Model"]]:[]),[__("Assign to workspace"),"Muster Workspace"]]){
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
      ["atlassian","Atlassian",__("Jira issues and Confluence pages in assigned projects")],
      ["github","GitHub",__("Issues and pull requests in one repository")],
      ["autodesk","Autodesk Docs",__("Drawing files in one project folder")]
    ]){
      const bar=$("<div>").css({display:"flex",alignItems:"center",justifyContent:"space-between",gap:"10px",padding:"12px 0",borderBottom:"1px solid var(--border-color)"}).appendTo(root);
      const label=$("<div>").appendTo(bar);
      $("<strong>").text(name).appendTo(label);
      $('<div class="text-muted">').text(scope).appendTo(label);
      $('<span class="indicator-pill">').addClass(summary.sources[key]?"green":"gray").text(summary.sources[key]?__("Configured"):__("Set up in Integrations")).appendTo(bar);
    }
  }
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

// Integrations tab: status, Test connection and "Copy into settings" per section. No secret ever reaches this page.
const MUSTER_SETUP_HELP={
  outlook: __("Muster reads each person's own mailbox through Frappe. Add their mailbox as an Email Account linked to them (for Outlook, sign in with Microsoft through a Connected App), then allow Work email or Outlook in the Connections tab and in the workspace. There is nothing to paste here."),
  always_on: __("24/7 agents keep working for an employee while Muster is closed. Turn on workspace agents and set “24/7 agents per employee” in the Agents & memory tab. The site's scheduler must be on."),
};

function musterGoTo(frm, fieldname) {
  try { frm.scroll_to_field(fieldname); } catch { /* older Desk: stay on the page */ }
}

function musterSetupStatus(frm, sections) {
  for (const [section, info] of Object.entries(sections || {})) {
    const field = frm.fields_dict[section + "_status"];
    if (!field) continue;
    const root = field.$wrapper.empty();
    const box = $("<div>").css({padding:"12px 14px",borderRadius:"10px",background:"var(--control-bg)",marginBottom:"8px"}).appendTo(root);
    const top = $("<div>").css({display:"flex",alignItems:"center",gap:"10px",flexWrap:"wrap"}).appendTo(box);
    const color = {"Ready":"green","Problem":"orange","Not set up":"gray"}[info.state] || "gray";
    $('<span class="indicator-pill">').addClass(color).text(__(info.state)).appendTo(top);
    $("<span>").css({flex:"1 1 240px"}).text(info.message).appendTo(top);
    if (MUSTER_SETUP_HELP[section]) $('<p class="text-muted">').css({margin:"8px 0 0"}).text(MUSTER_SETUP_HELP[section]).appendTo(box);
    if (section !== "advanced") {
      const button = $('<button type="button" class="btn btn-xs btn-default">').text(__("Test connection")).appendTo(top);
      const result = $('<div role="status" aria-live="polite">').css({marginTop:"8px"}).appendTo(box);
      button.on("click", async () => {
        if (frm.is_dirty()) return frappe.msgprint(__("Save your changes first."));
        button.prop("disabled", true).text(__("Checking…"));
        try {
          const {message: r} = await frappe.call({method:"muster_enterprise.setup.test_connection", type:"POST", args:{section}});
          result.empty();
          $('<span class="indicator-pill">').addClass(r.ok ? "green" : "red").text(r.ok ? __("Connected") : __("Problem")).appendTo(result);
          $("<span>").css({marginLeft:"8px"}).text(r.message).appendTo(result);
        } finally {
          button.prop("disabled", false).text(__("Test connection"));
        }
      });
    }
    if (info.site_config && info.site_config.length) {
      const note = $('<div class="text-muted">').css({marginTop:"8px",fontSize:"12px"}).appendTo(box);
      $("<span>").text(__("Still read from the server settings file (site_config.json): {0}. It keeps working. Copy it here to manage it in this form.", [info.site_config.join(", ")])).appendTo(note);
      $('<button type="button" class="btn btn-xs btn-default">').css({marginLeft:"8px"}).text(__("Copy into settings")).appendTo(note).on("click", async function () {
        if (frm.is_dirty()) return frappe.msgprint(__("Save your changes first."));
        $(this).prop("disabled", true);
        const {message} = await frappe.call({method:"muster_enterprise.setup.copy_from_site_config", type:"POST", args:{section}});
        frappe.show_alert({message: message.copied.length ? __("Copied: {0}", [message.copied.join(", ")]) : __("Nothing new to copy. A value you saved here always wins."), indicator:"green"});
        await frm.reload_doc();
      });
    }
  }
}

frappe.ui.form.on("Muster Settings", {
  async refresh(frm) {
    if (!frappe.user.has_role("System Manager")) return;
    const {message} = await frappe.call("muster_enterprise.setup.overview");
    musterSetupStatus(frm, message);
  },
  router_fetch(frm) {
    if (frm.is_dirty()) return frappe.msgprint(__("Save the router address and key first."));
    musterRouterDialog(frm);
  },
});

frappe.ui.form.on("Muster Model", {
  async test_model(frm, cdt, cdn) {
    const row = locals[cdt][cdn];
    if (frm.is_dirty() || row.__islocal) return frappe.msgprint(__("Save the settings first, then test this model."));
    const {message: r} = await frappe.call({method:"muster_enterprise.settings_models.test_model", type:"POST", args:{row: cdn},
      freeze:true, freeze_message:__("Sending a test message…")});
    frappe.msgprint({title: r.ok ? __("Model answered") : __("Model didn't answer"), indicator: r.ok ? "green" : "red", message: frappe.utils.escape_html(r.message)});
  },
});

async function musterRouterDialog(frm) {
  const {message} = await frappe.call({method:"muster_enterprise.settings_models.fetch_router", type:"POST",
    freeze:true, freeze_message:__("Asking the router for its models…")});
  if (!message) return;
  const picked = new Set();
  const dialog = new frappe.ui.Dialog({
    title: __("Models on your router"),
    fields: [{fieldname:"filter", label:__("Filter models"), fieldtype:"Data"}, {fieldname:"list", fieldtype:"HTML"}],
    primary_action_label: __("Add selected"),
    primary_action: async () => {
      if (!picked.size) return frappe.msgprint(__("Tick the models people may use."));
      const {message: result} = await frappe.call({method:"muster_enterprise.settings_models.add_router_models", type:"POST",
        args:{models: JSON.stringify([...picked])}, freeze:true});
      dialog.hide();
      frappe.show_alert({message: __("{0} model(s) added. Each one has a Test button.", [result.added.length]), indicator:"green"});
      await frm.reload_doc();
    },
  });
  const out = dialog.fields_dict.list.$wrapper;
  const render = () => {
    out.empty();
    const query = (dialog.get_value("filter") || "").toLocaleLowerCase().trim();
    const rows = message.models.filter(m => m.id.toLocaleLowerCase().includes(query));
    $('<p class="text-muted">').text(__("{0} chat models. {1} others, such as image or speech models, are left out.", [message.models.length, message.other])).appendTo(out);
    const panel = $("<div>").css({maxHeight:"360px", overflowY:"auto"}).appendTo(out);
    for (const model of rows.slice(0, 500)) {
      const line = $("<label>").css({display:"flex", alignItems:"center", gap:"8px", padding:"6px 0", borderTop:"1px solid var(--border-color)", margin:0}).appendTo(panel);
      $('<input type="checkbox">').prop({checked: model.added || picked.has(model.id), disabled: model.added}).appendTo(line)
        .on("change", function () { this.checked ? picked.add(model.id) : picked.delete(model.id); });
      $("<span>").css({overflowWrap:"anywhere"}).text(model.id).appendTo(line);
      if (model.added) $('<span class="text-muted">').text(__("Already added")).appendTo(line);
    }
    if (!rows.length) $("<p>").text(message.models.length ? __("No matches. Try another name.") : __("The router returned no chat models.")).appendTo(out);
  };
  dialog.fields_dict.filter.$input.on("input", render);
  render();
  dialog.show();
}

frappe.ui.form.on("Muster Settings", {
  refresh(frm) {
    if (!frappe.user.has_role("System Manager")) return;
    frm.add_custom_button(__("Skill library"), () => frappe.set_route("List", "Muster Skill"), __("Skills"));
    frm.add_custom_button(__("Skill assignments"), () => frappe.set_route("List", "Muster Skill Assignment"), __("Skills"));
  },
});
