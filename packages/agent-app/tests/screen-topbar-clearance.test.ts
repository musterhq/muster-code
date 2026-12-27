import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';

const root=join(import.meta.dirname,'..','src','renderer');
const components=join(root,'components');
const css=[join(root,'app-shell.css'),join(root,'styles.css')].map(f=>readFileSync(f,'utf8')).join('\n');

// A full-page screen's header carries "Back to app" at its left edge. With the sidebar hidden the sidebar toggle and the
// back/forward buttons float over that corner, so every such header must be pushed clear of them.
// Spec: MUS-SPEC-12-1246A (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1246a)
test('every full-page screen header with Back to app clears the sidebar toggle when the sidebar is hidden',()=>{
  const headers=new Set<string>();
  for(const f of readdirSync(components).filter(f=>f.endsWith('.tsx'))){
    const src=readFileSync(join(components,f),'utf8');
    for(const m of src.matchAll(/<header className="([\w-]*topbar)">\s*<button[^>]*className="settings-back"/g))headers.add(m[1]!);
  }
  assert.ok(headers.has('settings-topbar')&&headers.has('project-topbar'),`found the screen headers: ${[...headers].join(', ')}`);
  for(const h of headers){
    const rule=new RegExp(`\\.app\\[data-nav-hidden='true'\\]\\s+\\.${h}\\s*\\{[^}]*padding-left:\\s*(\\d+)px`,'g');
    const widths=[...css.matchAll(rule)].map(m=>Number(m[1]));
    assert.ok(widths.length>0,`.${h} has no padding-left rule for a hidden sidebar`);
    assert.ok(Math.max(...widths)>=140,`.${h} clears the toggle and history buttons (got ${widths.join(', ')}px)`);
  }
});

// Spec: MUS-SPEC-12-1246B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1246b)
test('a maximized resource pane keeps its tab strip clear of the sidebar toggle when the sidebar is hidden',()=>{
  const m=/\.app\[data-nav-hidden='true'\]\s+\.workspace\[data-maximized='true'\]\s+\.workspace-head\s*\{[^}]*padding-left:\s*(\d+)px/.exec(css);
  assert.ok(m,'no clearance rule for the maximized pane header');
  assert.ok(Number(m![1])>=140);
});
