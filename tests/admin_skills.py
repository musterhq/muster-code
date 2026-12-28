"""Desk schema and form workflows. No site or customer data needed."""
import json
import subprocess
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parents[1] / "muster_enterprise" / "muster_enterprise"


def schema(name):
    slug = name.lower().replace(" ", "_")
    return json.loads((MODULE / "doctype" / slug / (slug + ".json")).read_text())


class AdminSkills(unittest.TestCase):
    # Spec: MUS-SPEC-02-1162T (docs/spec/clauses/02-admin-skills.md#mus-spec-02-1162t)
    def test_admin_flow(self):
        sidebar = json.loads((MODULE / "sidebar/muster_enterprise/muster_enterprise.json").read_text())
        items = sidebar["items"]
        self.assertIn("Skills", [i["label"] for i in items if i["type"] == "Section Break"])
        section = next(n for n, item in enumerate(items) if item["label"] == "Skills")
        links = items[section + 1:section + 3]
        self.assertEqual([i["link_to"] for i in links], ["Muster Skill", "Muster Skill Assignment"])
        fields = {}
        for item in links:
            self.assertEqual(item["link_type"], "DocType")
            self.assertTrue(item["child"])
            doc = schema(item["link_to"])
            self.assertEqual(doc["name"], item["link_to"])
            self.assertEqual(doc["module"], "Muster Enterprise")
            self.assertEqual(doc["permissions"], [
                {"role": "System Manager", "read": 1, "write": 1, "create": 1, "delete": 1}
            ])
            self.assertEqual(doc["field_order"], [f["fieldname"] for f in doc["fields"]])
            fields[doc["name"]] = {f["fieldname"]: f for f in doc["fields"]}
            self.assertEqual(fields[doc["name"]]["enabled"]["default"], "0")
        skill = fields["Muster Skill"]
        self.assertTrue(skill["skill_title"]["unique"])
        self.assertTrue(skill["instructions"]["reqd"])
        self.assertEqual([skill[f]["length"] for f in ("skill_title", "description", "instructions")], [140, 500, 3000])
        assignment = fields["Muster Skill Assignment"]
        self.assertEqual(assignment["workspace"]["options"], "Muster Workspace")
        self.assertTrue(assignment["workspace"]["reqd"])
        self.assertEqual(assignment["audience"]["options"].splitlines(), ["Workspace", "User Group", "User"])
        self.assertEqual(assignment["audience"]["default"], "User")
        self.assertEqual(assignment["skill"]["options"], "Muster Skill")
        for target, kind in (("user_group", "User Group"), ("user", "User")):
            self.assertEqual(assignment[target]["options"], kind)
            self.assertEqual(assignment[target]["depends_on"], f"eval:doc.audience === '{kind}'")
            self.assertEqual(assignment[target]["mandatory_depends_on"], assignment[target]["depends_on"])
        for flag in ("allow_personal_skills", "allow_personal_plugins", "allow_computer_use", "allow_public_web"):
            self.assertEqual(assignment[flag]["default"], "0")
        subprocess.run(["node", "-e", FORM_FLOW], cwd=MODULE / "doctype", check=True)


FORM_FLOW = r"""
const assert = require('node:assert/strict');
const forms = {}, opened = [], buttons = {}, queries = {};
let manager = false;
global.__ = value => value;
global.frappe = {
  ui: {form: {on(name, hooks){(forms[name] ??= []).push(hooks);}}},
  new_doc: (...args) => opened.push(args),
  set_route: (...args) => opened.push(args),
  user: {has_role: name => manager && name === 'System Manager'},
};
for (const slug of ['muster_skill', 'muster_skill_assignment', 'muster_workspace', 'muster_settings'])
  require('./' + slug + '/' + slug + '.js');
const frm = {
  doc: {name:'SK-1', enabled:1}, is_new:()=>false, is_dirty:()=>false,
  set_query(field, fn){queries[field]=fn;},
  set_value(key, val){Object.assign(this.doc, typeof key === 'string' ? {[key]:val} : key);},
  add_custom_button(label, fn){buttons[label]=fn;},
};
(async () => {
  for(const name of ['Muster Skill','Muster Workspace','Muster Settings'])forms[name].at(-1).refresh(frm);
  assert.deepEqual(buttons,{});
  manager=true;
  forms['Muster Settings'].at(-1).refresh(frm);
  buttons['Skill library']();
  assert.deepEqual(opened.pop(),['List','Muster Skill']);
  buttons['Skill assignments']();
  assert.deepEqual(opened.pop(),['List','Muster Skill Assignment']);
  const assign = forms['Muster Skill Assignment'][0];
  assign.setup(frm);
  assert.deepEqual(queries.skill(),{filters:{enabled:1}});
  assert.deepEqual(queries.workspace(),{filters:{enabled:1}});
  assert.deepEqual(queries.user(),{filters:{enabled:1,name:['!=','Guest']}});
  Object.assign(frm.doc, {audience:'User Group', user:'member@example.test', user_group:'Team'});
  await assign.audience(frm);
  assert.ok(!frm.doc.user);
  assert.equal(frm.doc.user_group,'Team');
  frm.doc.audience='Workspace';
  await assign.audience(frm);
  assert.ok(!frm.doc.user_group && !frm.doc.user);
  forms['Muster Skill'][0].refresh(frm);
  buttons['Assign skill']();
  assert.deepEqual(opened.pop(), ['Muster Skill Assignment',{skill:'SK-1'}]);
  frm.doc.name='WS-1';
  forms['Muster Workspace'].at(-1).refresh(frm);
  buttons['Assign skill']();
  assert.deepEqual(opened.pop(), ['Muster Skill Assignment',{workspace:'WS-1'}]);
  buttons['Skill assignments']();
  assert.deepEqual(opened.pop(), ['List','Muster Skill Assignment',{workspace:'WS-1'}]);
})().catch(error=>{console.error(error);process.exitCode=1;});
"""

if __name__ == "__main__":
    unittest.main()
