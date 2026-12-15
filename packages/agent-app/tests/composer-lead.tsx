import assert from 'node:assert/strict';
import {test} from 'node:test';
import {shouldRouteToProjectLead} from '../src/renderer/components/Composer.tsx';
// Spec: MUS-SPEC-12-1066A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1066a)
test('untagged project chat routes plain text to its resolved lead while attachments stay normal',()=>{
 assert.equal(shouldRouteToProjectLead({group:true,recipients:0,hasAttachments:false,hasContext:false,hasChips:false}),true);
 assert.equal(shouldRouteToProjectLead({group:true,recipients:0,hasAttachments:true,hasContext:false,hasChips:false}),false);
 assert.equal(shouldRouteToProjectLead({group:true,recipients:1,hasAttachments:false,hasContext:false,hasChips:false}),false);
});
