frappe.ui.form.on("Muster Workspace", {
  onload(frm) {
    if (frm.is_new() && !frm.doc.flow_allowed_tools) frm.set_value("flow_follow_agent", 1);
  },
  refresh(frm) {
    if (!frappe.boot.muster_flow_installed) {
      // Frappe Flow ships with Frappe v16. Without it the Flow settings below it stay hidden.
      frm.set_df_property("flow_enabled", "read_only", 1);
      frm.set_df_property("flow_enabled", "description", __("Available when Frappe Flow is installed."));
    }
    if (!frm.is_new()) {
      if (frappe.user.has_role("System Manager")) {
        frm.add_custom_button(__("Assign model to user"),()=>frappe.new_doc("Muster Model Assignment",{workspace:frm.doc.name}),__("Agent setup"));
        frm.add_custom_button(__("User assignments"),()=>frappe.set_route("List","Muster Model Assignment",{workspace:frm.doc.name}),__("Agent setup"));
      }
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
    const workspace=frm.is_new()?"":frm.doc.name;
    if(workspace && frm.doc.allow_agent && frappe.user.has_role("System Manager") && frappe.boot.muster_flow_installed){
      frm.add_custom_button(__("Enable provider catalog"),()=>{
        if(frm.is_dirty())return frappe.msgprint(__("Save the workspace before loading models."));
        frappe.confirm(__("Enable all compatible chat models from the current gateway for members of this workspace? The default, individual assignments and budgets stay unchanged."),async()=>{
          const {message}=await frappe.call({method:"muster_enterprise.workspace_catalog.sync",args:{workspace},freeze:true,freeze_message:__("Checking models…")});
          if(!message)return;
          await frm.reload_doc();
          frappe.msgprint({title:__("Catalog updated"),indicator:"green",message:__("{0} models found. {1} chat candidates. {2} other models excluded from chat. Registered models retain their current permissions.",[message.total,message.chat,message.other])});
        });
      },__("Agent setup"));
      if(frm.doc.model_catalog){
        frm.add_custom_button(__("Choose my model"),()=>window.open("/muster-models?workspace="+encodeURIComponent(workspace),"_blank","noopener"),__("Agent setup"));
        frm.add_custom_button(__("Disable provider catalog"),()=>{
          if(frm.is_dirty())return frappe.msgprint(__("Save the workspace first."));
          frappe.confirm(__("Return members to the workspace default? Remove any catalog assignments first."),async()=>{
            await frappe.call({method:"muster_enterprise.workspace_catalog.disable",args:{workspace},freeze:true});
            await frm.reload_doc();
          });
        },__("Agent setup"));
      }
    }
    frappe.call("muster_enterprise.api.available_models",{workspace}).then(({message})=>{
      if (!message || !frm.fields_dict.agent_profile) return;
      // Rebuild the control, not just the metadata of a Data input.
      const field=frm.fields_dict.agent_profile;
      frm.set_df_property("agent_profile","description",message.length
        ? (frappe.boot.muster_flow_installed
          ? __("Choose an approved site profile or Flow model. Employees keep their own permissions.")
          : __("Choose an approved site profile. Employees keep their own permissions."))
        : frappe.boot.muster_flow_installed
          ? __("No models available. Add an enabled chat provider and model in Flow, then reload.")
          : __("No models available. Ask the site operator to add a model profile, then reload."));
      if (field.df.fieldtype!=="Autocomplete") {
        frm.set_df_property("agent_profile","fieldtype","Autocomplete");
      }
      if (message.length) frm.add_custom_button(__("Choose model"),()=>{
        frappe.prompt([{fieldname:"assigned",label:__("Assigned model"),fieldtype:"Autocomplete",options:message,reqd:1,default:frm.doc.agent_profile||""}],
          async ({assigned})=>{
            await frm.set_value("agent_profile",assigned);
            frappe.show_alert({message:__("Model selected. Review agent access and save this workspace."),indicator:"blue"});
          },__("Choose model"),__("Use model"));
      },__("Agent setup"));
      frm.set_df_property("agent_profile","options",message);
      frm.fields_dict.agent_profile.set_data?.(message);
      frm.refresh_field("agent_profile");
    });
  },
});

frappe.ui.form.on("Muster Workspace", {
  async refresh(frm) {
    const {message:types}=await frappe.call("muster_enterprise.api.record_types");
    if(!types?.length)return;
    const list=frm.fields_dict.record_choices.$wrapper.empty();
    frm.toggle_display("record_kinds",false);
    const render=()=>{
      list.empty();
      if(!frm.doc.allow_records)return;
      $("<strong>").text(__("Records people can open")).appendTo(list);
      $('<p class="text-muted">').text(__("ERP permissions still apply. Choose Daily brief with tasks, issues or orders to show pending work.")).appendTo(list);
      const grid=$("<div>").css({display:"grid",gap:"6px",gridTemplateColumns:"repeat(auto-fit,minmax(185px,1fr))"}).appendTo(list);
      let policy, guidance;
      try { guidance=JSON.parse(frm.doc.edit_guidance || "{}"); } catch { guidance={}; }
      try { policy=JSON.parse(frm.doc.native_edits || "{}"); } catch { policy={}; }
      function persist(){
        frm.set_value("native_edits", JSON.stringify(policy));
        frm.set_value("edit_guidance", JSON.stringify(guidance));
      }
      const selected=new Set((frm.doc.record_kinds||"").split("\n").filter(Boolean));
      for(const type of types){
        const label=$("<label>").css({display:"flex",alignItems:"center",gap:"8px",cursor:"pointer",fontSize:"13px"}).appendTo(grid);
        $('<input type="checkbox">').prop("checked",selected.has(type)).on("change",function(){
          if(this.checked) selected.add(type);
          else {selected.delete(type); delete policy[type]; delete guidance[type]; persist();}
          frm.set_value("record_kinds",[...selected].join("\n"));
          render();
        }).appendTo(label);
        $("<span>").text(__(type)).appendTo(label);
      }
      if(!selected.size)return;
      const section=$("<details>").css("margin-top","14px").appendTo(list);
      $("<summary>").text(__("Allow edits to native records")).css("cursor","pointer").appendTo(section);
      $('<p class="text-muted">').text(__("Choose only fields whose rules run on the server. Imported records, active workflows and forms with browser scripts stay read-only.")).appendTo(section);
      const select=$("<select>").attr("aria-label",__("Record to configure")).addClass("form-control").appendTo(section);
      $("<option>").text(__("Select a record type")).val("").appendTo(select);
      for(const type of types)if(selected.has(type)&&type!=="Daily brief")$("<option>").text(__(type)).val(type).appendTo(select);
      const fields=$("<div>").css({display:"grid",gap:"7px",marginTop:"10px"}).appendTo(section);
      select.on("change",async function(){
        const type=select.val();
        fields.empty();
        if(!type)return;
        const {message:items}=await frappe.call("muster_enterprise.api.edit_choices",{doctype:type});
        if(select.val()!==type||!fields[0].isConnected)return;
        if(!items?.length)fields.text(__("Read only. No eligible fields with a verified source system."));
        if (items?.length) {
          const message=$("<label>").text(__("Tip if a save is rejected")).appendTo(fields);
          $("<input>").addClass("form-control").attr({maxlength:240,placeholder:__("Explain what the employee should check")})
            .val(guidance[type]||"").on("change", function(){guidance[type]=this.value.trim();persist();}).appendTo(message);
        }
        for(const {key,label} of items){
          const line=$("<label>").css({display:"flex",alignItems:"center",gap:"8px"}).appendTo(fields);
          $('<input type="checkbox">').prop("checked",policy[type]?.includes(key)||false).on("change",function(){
            const keys=new Set(policy[type]||[]);
            if(this.checked)keys.add(key);else keys.delete(key);
            policy[type]=[...keys];persist();
          }).appendTo(line);
          $("<span>").text(label).appendTo(line);
        }
      });
    };
    frm.render_muster_choices=render;
    render();
  },
  allow_records(frm){frm.render_muster_choices?.();}
});

frappe.ui.form.on("Muster Workspace", {
  refresh(frm) {
    const field = frm.fields_dict.agent_avatar;
    const options = ["axolotl","bear","cat","dog","frog","monster","mushroom","panda","penguin","robot","sun","whale"];
    field.$wrapper.find(".muster-avatars").remove();
    const grid=$('<div class="muster-avatars" role="group">').attr("aria-label",__("Agent icon")).css({display:"grid",gap:"7px",gridTemplateColumns:"repeat(6, minmax(32px,1fr))",margin:"10px 2px 2px"}).appendTo(field.$wrapper);
    for (const id of options) {
      const b=$('<button type="button" class="btn btn-default">').attr({"aria-label":id,title:id,"data-icon-id":id}).css({padding:"5px",height:"auto",borderRadius:"12px",transition:"box-shadow .15s"}).appendTo(grid);
      $("<img>").attr({src:"/assets/muster_enterprise/avatars/"+id+".png",alt:id}).css({width:"100%",maxWidth:"48px",aspectRatio:"1",objectFit:"contain"}).appendTo(b);
      b.on("click",()=>frm.set_value("agent_avatar",id));
    }
    frm.paint_muster_icon=()=>grid.children().each(function(){
      const active=frm.doc.agent_avatar===$(this).attr("data-icon-id");
      $(this).attr("aria-pressed",String(active)).css("box-shadow",active?"0 0 0 2px var(--text-color)":"none");
    });
    frm.paint_muster_icon();
  },
  agent_avatar(frm){frm.paint_muster_icon?.();}
});

frappe.ui.form.on("Muster Workspace", {
  refresh(frm) {
    if (frm.is_new() || !frappe.user.has_role("System Manager")) return;
    frm.add_custom_button(__("Skill assignments"), () =>
      frappe.set_route("List", "Muster Skill Assignment", {workspace: frm.doc.name}), __("Skills"));
    frm.add_custom_button(__("Assign skill"), () => {
      if (frm.is_dirty()) return frappe.msgprint(__("Save your changes first."));
      frappe.new_doc("Muster Skill Assignment", {workspace: frm.doc.name});
    }, __("Skills"));
  },
});
