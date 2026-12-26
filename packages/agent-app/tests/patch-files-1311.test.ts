import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync,mkdtempSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {patchFiles} from '../src/renderer/patchFiles.ts';

// Spec: MUS-SPEC-13-1311U (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311u)
test('A patch is cut into the files git says it changes, and text that does not add up as a patch is not shown as one', t => {
  const dir=mkdtempSync(join(tmpdir(),'patch-files-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',['-c','user.name=t','-c','user.email=t@example.invalid','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8',env:{...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_SYSTEM:'/dev/null'}});
  const put=(name:string,text:string|Buffer)=>writeFileSync(join(dir,name),text);
  git('init','-q');
  put('query.sql','-- old comment\nselect 1;\ndiff --git a/x b/x\n');put('gone.txt','bye\n');put('run.sh','echo hi\n');put('old name.txt','one\ntwo\nthree\nfour\n');put('pic.bin',Buffer.from([0,1,2,3]));put('naïve.txt','a\n');put('end.txt','no newline');
  git('add','-A');git('commit','-qm','start');
  // Removed and added lines that look like patch headers are the hard part: "-- old comment" reads as "--- old comment" once removed.
  put('query.sql','++ new comment\nselect 2;\n');rmSync(join(dir,'gone.txt'));chmodSync(join(dir,'run.sh'),0o755);renameSync(join(dir,'old name.txt'),join(dir,'new name.txt'));put('pic.bin',Buffer.from([0,9,9]));put('naïve.txt','b\n');put('end.txt','still none');put('added.ts','export const a = 1;\n');
  git('add','-A');git('commit','-qm','Change things','-m','Why it changed.');

  const patch=git('format-patch','--stdout','-1'),read=patchFiles(patch)!;
  const numstat=git('show','--numstat','--no-renames','--format=','HEAD').trim().split('\n').length;
  assert.equal(read.files.length,numstat-1,'one entry per file, the rename counted once');
  const by=(path:string)=>{const file=read.files.find(entry=>entry.path===path);assert.ok(file,`${path} is listed`);return file;};
  const query=by('query.sql');
  assert.deepEqual([query.adds,query.dels],[2,3]);
  assert.match(query.hunks,/^--- old comment$/m);assert.match(query.hunks,/^\+\+\+ new comment$/m);assert.match(query.hunks,/^-diff --git a\/x b\/x$/m);
  assert.deepEqual(by('gone.txt').facts,['Deleted']);
  assert.deepEqual(by('added.ts').facts,['New file']);
  assert.deepEqual([by('run.sh').facts,by('run.sh').hunks],[['Mode 100644 → 100755'],'']);
  assert.deepEqual(by('new name.txt').facts,['Renamed from old name.txt']);
  assert.equal(by('pic.bin').binary,true);
  assert.deepEqual([by('naïve.txt').adds,by('naïve.txt').dels],[1,1]);
  assert.equal(by('end.txt').hunks.match(/No newline at end of file/g)?.length,2);
  assert.match(read.files[0].note,/Subject: \[PATCH\] Change things[\s\S]*Why it changed\./,'the commit message stays readable');
  assert.equal(read.note,'','git\'s own signature is not a note');

  const plain=patchFiles('--- one.txt\t2026-01-01 10:00:00\n+++ one.txt\t2026-01-02 10:00:00\n@@ -1 +1 @@\n-a\n+b\nleft over\n--- /dev/null\n+++ b/two.txt\n@@ -0,0 +1 @@\n+c\ntail\n')!;
  assert.deepEqual(plain.files.map(file=>[file.path,file.adds,file.dels,file.facts.join(),file.note]),[['one.txt',1,1,'',''],['two.txt',1,0,'New file','left over']]);
  assert.equal(plain.note,'tail','unknown text is kept');

  assert.equal(patchFiles('Just some notes.\n--- not a patch\n'),null);
  assert.equal(patchFiles(''),null);
  assert.equal(patchFiles('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\nstray\n+b\n'),null,'a line that fits no hunk');
  assert.equal(patchFiles('--- a/x\n+++ b/x\n@@ -1,1 +1,2 @@\n-a\n-b\n+c\n+d\n'),null,'more lines than the header says');
  const short='--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n-a\n+b\n';
  assert.equal(patchFiles(short),null,'a patch that stops early is not shown as complete');
  assert.deepEqual([patchFiles(short,true)!.files[0].adds,patchFiles(short,true)!.files[0].dels],[1,1],'unless the preview itself was cut short');
});
