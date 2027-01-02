// #1372: the @ menu lists the Claude Code agent types a folder defines in .claude/agents, read by the real service.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdir,symlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {directory,setup} from './fixtures/delegation-harness.ts';

// Spec: MUS-SPEC-14-1372A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1372a)
test('#1372 claudeAgents.list reads the folder\'s .claude/agents: front matter names and descriptions, file names otherwise, nothing outside it',async t=>{
  const {service,folder}=await setup(t);
  const agents=join(folder.path,'.claude','agents'),outside=await directory(t,'muster-1372-outside-');
  await mkdir(agents,{recursive:true});
  await writeFile(join(agents,'code-reviewer.md'),'---\nname: code-reviewer\ndescription: Reviews diffs for bugs\ntools: Read, Grep\n---\nYou review code.\n');
  await writeFile(join(agents,'planner.md'),'Break the work into steps.\n');
  await writeFile(join(agents,'notes.txt'),'not an agent');
  await writeFile(join(agents,'.hidden.md'),'---\nname: hidden\n---\n');
  await writeFile(join(outside,'escape.md'),'---\nname: escape\n---\n');
  await symlink(join(outside,'escape.md'),join(agents,'escape.md'));
  const listed=await (service.invoke as (command:string,input:unknown)=>Promise<{name:string;description?:string}[]>)('claudeAgents.list',{folderId:folder.id});
  assert.deepEqual(listed,[{name:'code-reviewer',description:'Reviews diffs for bugs'},{name:'planner'}]);
  // A folder without .claude/agents lists none.
  const bare=await service.invoke('folder.add',{path:await directory(t,'muster-1372-bare-')});
  assert.deepEqual(await (service.invoke as (command:string,input:unknown)=>Promise<unknown>)('claudeAgents.list',{folderId:bare.id}),[]);
});
