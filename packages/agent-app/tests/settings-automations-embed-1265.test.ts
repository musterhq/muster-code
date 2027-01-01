// #1265 D44: Settings › Automations shows Settings' header only, as Settings › Providers does; the page's own
// "Back to app / Automations" row is hidden when it is embedded.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

test('the embedded Automations topbar is hidden like the embedded Providers one', () => {
  const css = readFileSync(new URL('../src/renderer/components/preferences-screen.css', import.meta.url), 'utf8');
  const rule = css.split('\n').find(line => line.includes('.settings-embed-providers > .settings-screen > .settings-topbar'));
  assert.ok(rule, 'the Providers rule');
  assert.match(rule!, /\.settings-embed-automations > \.settings-screen > \.settings-topbar/);
  assert.match(rule!, /display: none;/);
  const tsx = readFileSync(new URL('../src/renderer/components/PreferencesScreen.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /settings-embed settings-embed-\$\{section\}/, 'the embed wrapper is named after its section');
});
