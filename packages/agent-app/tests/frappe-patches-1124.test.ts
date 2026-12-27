import {test} from 'node:test';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
// Spec: MUS-SPEC-13-1124B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1124b)
test('muster_enterprise patches.txt has both sections the Frappe patch parser reads on install',()=>{
 execFileSync(process.platform==='win32'?'python':'python3',['-B',fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/patches.py',import.meta.url)),'Patches.test_both_sections_parse_for_install_and_migrate'],{cwd:fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/',import.meta.url))});
});
