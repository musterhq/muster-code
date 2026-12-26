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
    const options = [
      ["spark", "M12 2 Q12 12 22 12 Q12 12 12 22 Q12 12 2 12 Q12 12 12 2", "#7856d8"],
      ["compass","M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12 M17 7L14 14L7 17L10 10Z", "#2378b4"],
      ["leaf","M20 3C4 3 1 11 6 18C16 23 22 15 20 3Z M3 21L15 9", "#238463"],
      ["fox","M4 11L3 3L9 7Q12 6 15 7L21 3L20 11L22 15L12 22L2 15Z M8 12H9 M15 12H16 M11 18H13", "#c26329"],
      ["owl","M4 9L3 3L9 6Q12 5 15 6L21 3L20 9V13A8 8 0 0 1 4 13Z M6 11A2 2 0 1 0 10 11A2 2 0 1 0 6 11 M14 11A2 2 0 1 0 18 11A2 2 0 1 0 14 11 M11 15L12 16L13 15", "#9960a7"],
      ["mountain","M2 20L9 5L13 12L16 7L22 20Z M6 12L9 14L12 12", "#397b89"],
      ["sun","M7 12A5 5 0 1 1 17 12A5 5 0 1 1 7 12 M2 12H4M20 12H22M12 2V4M12 20V22M5 5L6 6M18 18L19 19M5 19L6 18M18 6L19 5", "#b47a16"],
      ["bolt","M14 2L3 14H11L10 22L21 10H13Z", "#bc4866"]
    ];
    field.$wrapper.find(".muster-avatars").remove();
    const grid=$('<div class="muster-avatars" role="group">').attr("aria-label",__("Agent icon")).css({display:"flex",gap:"5px",flexWrap:"wrap",padding:"8px 2px"}).appendTo(field.$wrapper);
    for (const [id,shape,color] of options) {
      const b=$('<button type="button" class="btn">').attr({"aria-label":id,title:id,"data-icon-id":id}).css({width:"36px",height:"36px",borderRadius:"12px",padding:"7px",background:color+"16",color,transition:"box-shadow .15s"}).appendTo(grid);
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      for (const [key,v] of Object.entries({viewBox:"0 0 24 24",stroke:"currentColor",fill:"none","stroke-width":"1.7","stroke-linejoin":"round","stroke-linecap":"round"})) svg.setAttribute(key,v);
      const path=document.createElementNS(svg.namespaceURI,"path");
      path.setAttribute("d",shape);svg.appendChild(path);b.append(svg);
      b.on("click",()=>frm.set_value("agent_avatar",id));
    }
    frm.paint_muster_icon=()=>grid.children().each(function(){
      const active=frm.doc.agent_avatar===$(this).attr("data-icon-id");
      $(this).attr("aria-pressed",String(active)).css("box-shadow",active?"0 0 0 2px currentColor":"none");
    });
    frm.paint_muster_icon();
  },
  agent_avatar(frm){frm.paint_muster_icon?.();}
});
