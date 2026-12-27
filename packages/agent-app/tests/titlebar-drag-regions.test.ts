import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

// Electron builds the window's draggable region from every `-webkit-app-region` box in TREE ORDER: a drag box adds area, a
// no-drag box removes it, so whichever comes LAST wins. Chrome-level pointer events (and so CDP clicks) ignore this, which
// is why the bug only shows in the real window: a no-drag button that sits before a drag strip in the DOM is swallowed by the window drag.
const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
const at = (needle: string) => { const i = app.indexOf(needle); assert.ok(i >= 0, `App.tsx has ${needle}`); return i; };

// Spec: MUS-SPEC-12-1260H (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1260h)
test('the sidebar toggle and the history buttons come after every drag strip, so the window drag cannot swallow their clicks', () => {
  const dragStrips = [at('<nav\n'), at('<main className="center"'), at('<ResourcePane')];
  for (const control of ['className="nav-toggle', 'className="nav-history"']) {
    const position = at(control);
    for (const strip of dragStrips) assert.ok(position > strip, `${control} must follow every drag strip in the DOM (it is at ${position}, a drag strip is at ${strip})`);
  }
});
