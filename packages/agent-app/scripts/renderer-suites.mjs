import {globSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

// New suites are picked up automatically; only shared bodies and separately driven suites are excluded.
export function discoverRenderer(cwd = root) {
  return {
    suites: globSync('tests/*.tsx', {cwd}).map(file => file.replaceAll('\\', '/').slice(6, -4)).filter(name => !Object.hasOwn(excluded, name)).sort(),
    runners: globSync('tests/run-*.mjs', {cwd}).map(file => file.replaceAll('\\', '/')).sort(),
  };
}

/** Suites that open Base UI menus/portals get a split build: their `await import()` of UI code stays a separate
 * chunk, so Base UI is evaluated after the suite installs its linkedom globals (not on its SSR no-op paths). */
export const split = new Set([
  'pr-list-screen-dom',
  'issues-screen-dom',
  'orgs-dom',
  'chat-item-links-dom',
  'compare-agents-175-dom',
  'org-sidebar-pages-dom',
  'markdown-table-dom',
  'reply-file-links-837-dom',
  'browser-components',
  'browser-passwords-843-dom',
  'chrome-signins-911-tab-dom',
  'hub-components',
  'projects-parity-components',
  'paperclip-integration-dom',
  'paperclip-signin-dom',
  'muster-server-list-dom',
  'multica-connect-dom',
  'multica-labels-dom',
  'multica-signin-dom',
  'work-components',
  'nav-components',
  'org-components',
  'server-outputs-dom',
  'hosted-files-dom',
  'hosted-files-remove-dom',
  'server-pg-backups-dom',
  'git-commit-actions-409-dom',
  'chat-polish-dom',
  'device-noun-dom-win32',
  'device-noun-dom-linux',
  'composer-components',
  'composer-s3a-components',
  'claude-skills-729-components',
  'new-chat-agents-1275-dom',
  'agent-mentions-1372-dom',
  'existing-ui-1265-dom',
  'git-components',
  'git-history-components',
  'highlighted-code-streaming',
  'hindsight-panel-lifecycle',
  'pending-attention',
  'terminal-attention-dom',
  'resource-pane-components',
  'sidebar-navigation',
  'spotlight-palette-dom',
  'limit-resume-dom',
  'ime-enter-dom',
  'sandbox-honesty-dom',
  'sidebar-chrome-403-dom',
  'sidebar-visibility-dom',
  'ui-sweep-dom',
  'rich-block-components',
  'mermaid-787-dom',
  'html-preview-components',
  'notebook-mermaid-786-dom',
  'devices-components',
  'visual-edit-829-dom',
  'visual-update-829-dom',
  'mcp-apps-844-dom',
  'pr-pane-1317-dom',
  'pr-detail-dom',
  'pr-timeline-1341-dom',
  'pr-code-tab-dom',
]);

/** tests/*.tsx files that are deliberately not suites, with the reason. */
export const excluded = {
  'sidebar-chrome-403.browser': 'isolated browser review fixture served by tests/serve-sidebar-chrome-403.mjs; DOM workflows run in sidebar-chrome-403-dom',
  'workspace-memory.browser': 'workspace memory visual fixture, exercised by server-memory-settings-dom',
  'team-setup.browser': 'isolated visual fixture for the hosted setup screen, covered by team-setup-dom',
  'pr-detail.browser': 'isolated visual fixture for the pull request detail view (#1331), covered by pr-detail-dom',
  'sidebar-visibility-1085.browser': 'isolated browser review fixture served by tests/serve-sidebar-visibility-1085.mjs; DOM workflows run in sidebar-visibility-dom',
  'ui-sweep.browser': 'browser-only visual fixture served by scripts/ui-sweep-preview.mjs',
  'reading.browser': 'real layout in tests/run-reading.mjs',
  'a11y-sim-1294.browser': 'page built and driven in headless Chrome by tests/a11y-sim-1294.test.ts, which the node test job runs',
  'finishing-919.browser': 'real focus, layout and motion in tests/run-finishing-919.mjs',
  'question-answer.browser': 'real inputs and inline question actions in tests/run-question-answer.mjs',
  'fast-920.browser': 'real-Chrome layout of the composer\'s Fast row and the model list, built and run by tests/run-fast-920.mjs',
  'long-chat-layout-1262.browser': 'times typing and streaming with real layout in headless Chrome: built and run by tests/run-long-chat-layout-1262.mjs',
  'existing-ui-1265.browser': 'real-Chrome layout of the new-chat goal box and the inline diff Keep/Undo pill, built and run by tests/run-existing-ui-1265.mjs',
  'pip-drag-1315.browser': 'trusted mouse and key input with real pointer capture in headless Chrome: built and run by tests/run-pip-drag-1315.mjs',
  'virtual-file-source.browser': 'needs real Chrome layout (scroll and row heights): built and run by tests/run-virtual-file-source.mjs, not by the linkedom renderer suites',
  'device-noun-dom-body': 'shared body imported by the device-noun-dom-win32 and device-noun-dom-linux entry files; it cannot run on its own',
  'model-viewer-dom': 'bundles the Draco decoder wasm inline, so it is built and run by tests/run-model-viewer-dom.mjs',
  'enterprise-settings-1120-dom': 'built and run by tests/enterprise-settings-1120.test.ts under npm test',
  'enterprise-receipts-drawings-dom': 'built and run by tests/enterprise-receipts-drawings.test.ts under npm test',
  'enterprise-kanban-dom': 'built and run by tests/enterprise-kanban.test.ts under npm test',
  'enterprise-inbox-task-dom': 'built and run by tests/enterprise-inbox-task.test.ts under npm test',
  'enterprise-merge-approval-1338-dom': 'built and run by tests/enterprise-budgets-1338.test.ts under npm test',
  'enterprise-project-run-dom': 'built and run by tests/enterprise-project-run.test.ts under npm test',
  'enterprise-workspace-room-dom': 'built and run by tests/enterprise-workspace-room.test.ts under npm test',
  'terminal-load-retry-dom': 'built and run by tests/terminal-load-retry.test.ts, which the node test job already runs',
  'enterprise-inbox-sender-1227-dom': 'built and run by tests/enterprise-inbox-sender-1227.test.ts, which the node test job already runs',
};

export const {suites, runners} = discoverRenderer();

/** Names that break the rule: a tests/*.tsx file in neither list, a listed or excluded name with no file, and a name in both. */
export function suiteProblems(files, listed = suites, skipped = Object.keys(excluded)) {
  const present = new Set(files), known = new Set([...listed, ...skipped]), problems = [];
  for (const file of [...present].sort()) if (!known.has(file)) problems.push(`${file}.tsx is not run by test:renderer: check discovery in scripts/renderer-suites.mjs`);
  for (const name of [...listed].sort()) if (!present.has(name)) problems.push(`suites lists ${name}, but tests/${name}.tsx does not exist`);
  for (const name of [...skipped].sort()) if (!present.has(name)) problems.push(`excluded lists ${name}, but tests/${name}.tsx does not exist`);
  for (const name of [...skipped].sort()) if (listed.includes(name)) problems.push(`${name} is both a suite and excluded`);
  for (const name of new Set(listed.filter((n, i) => listed.indexOf(n) !== i))) problems.push(`suites lists ${name} twice`);
  return problems;
}
