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
      const selected=new Set((frm.doc.record_kinds||"").split("\n").filter(Boolean));
      for(const type of types){
        const label=$("<label>").css({display:"flex",alignItems:"center",gap:"8px",cursor:"pointer",fontSize:"13px"}).appendTo(grid);
        $('<input type="checkbox">').prop("checked",selected.has(type)).on("change",function(){
          if(this.checked)selected.add(type);else selected.delete(type);
          frm.set_value("record_kinds",[...selected].join("\n"));
        }).appendTo(label);
        $("<span>").text(__(type)).appendTo(label);
      }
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
