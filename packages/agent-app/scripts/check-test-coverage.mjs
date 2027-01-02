// Keep runner ownership explicit: a new test must run, rather than silently living beside the suites.
import {globSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {discoverRenderer, excluded} from './renderer-suites.mjs';

const root = process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url));
const {scripts} = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
// Read the patterns passed to the actual node --test command, so changing npm test changes ownership too.
const patterns = [...scripts.test.matchAll(/'([^']+)'/g)].map(match => match[1]);
if (!scripts.test.includes('--test') || !patterns.length) throw new Error('Cannot identify the npm test file patterns');
const node = new Set(globSync(patterns, {cwd: root}).map(file => file.replaceAll('\\', '/')));
const {suites, runners} = discoverRenderer(root);
const renderer = new Set([...suites.map(name => `tests/${name}.tsx`), ...runners]);
const support = {
  'tests/device-noun-dom-body.tsx': 'shared by both platform DOM entry points',
  'tests/question-answer.browser.tsx': 'driven by tests/run-question-answer.mjs',
  'tests/reading.browser.tsx': 'driven by tests/run-reading.mjs',
  'tests/finishing-919.browser.tsx': 'driven by tests/run-finishing-919.mjs',
  'tests/fast-920.browser.tsx': 'driven by tests/run-fast-920.mjs',
  'tests/long-chat-layout-1262.browser.tsx': 'driven by tests/run-long-chat-layout-1262.mjs',
  'tests/existing-ui-1265.browser.tsx': 'driven by tests/run-existing-ui-1265.mjs',
  'tests/pip-drag-1315.browser.tsx': 'driven by tests/run-pip-drag-1315.mjs',
  'tests/virtual-file-source.browser.tsx': 'driven by tests/run-virtual-file-source.mjs',
  'tests/sidebar-chrome-403.browser.tsx': 'browser review fixture served by tests/serve-sidebar-chrome-403.mjs',
  'tests/sidebar-visibility-1085.browser.tsx': 'browser review fixture served by tests/serve-sidebar-visibility-1085.mjs',
  'tests/serve-sidebar-visibility-1085.mjs': 'manual screenshot server for the sidebar visibility review',
  'tests/serve-sidebar-chrome-403.mjs': 'manual screenshot server for the sidebar chrome review',
  'tests/pr-detail.browser.tsx': 'isolated visual review fixture for the pull request detail view (#1331), built by hand for screenshots; its behaviour runs in pr-detail-dom',
  'tests/team-setup.browser.tsx': 'isolated visual review fixture for the hosted setup screen (#1077), built by hand for screenshots; its behaviour runs in team-setup-dom',
  'tests/workspace-memory.browser.tsx': 'isolated visual review fixture for workspace memory settings, built by hand for screenshots; its behaviour runs in server-memory-settings-dom',
  'tests/ui-sweep.browser.tsx': 'browser visual fixture served by scripts/ui-sweep-preview.mjs',
  'tests/ui-sweep-fixture.ts': 'shared fixture for ui-sweep-dom and the ui-sweep browser fixture',
  'tests/terminal-load-retry-dom.tsx': 'driven by tests/terminal-load-retry.test.ts',
  'tests/enterprise-settings-1120-dom.tsx': 'driven by tests/enterprise-settings-1120.test.ts',
  'tests/enterprise-receipts-drawings-dom.tsx': 'driven by tests/enterprise-receipts-drawings.test.ts',
  'tests/enterprise-kanban-dom.tsx': 'driven by tests/enterprise-kanban.test.ts',
  'tests/enterprise-inbox-sender-1227-dom.tsx': 'driven by tests/enterprise-inbox-sender-1227.test.ts',
  'tests/enterprise-inbox-task-dom.tsx': 'driven by tests/enterprise-inbox-task.test.ts',
  'tests/enterprise-merge-approval-1338-dom.tsx': 'driven by tests/enterprise-budgets-1338.test.ts',
  'tests/enterprise-project-run-dom.tsx': 'driven by tests/enterprise-project-run.test.ts',
  'tests/enterprise-workspace-room-dom.tsx': 'driven by tests/enterprise-workspace-room.test.ts',
  'tests/dom-check.ts': 'assertion helper used by renderer suites',
  'tests/dom-wait.ts': 'render wait helper used by renderer suites',
  'tests/pin-device-platform.mjs': 'preloaded by npm test',
  'tests/wave1-harness.ts': 'workflow fixture shared by wave1 suites',
  'tests/wave2-harness.ts': 'workflow fixture shared by wave2 suites',
  'tests/wave3-harness.ts': 'workflow fixture shared by wave3 suites',
  'tests/helpers/user-facing-strings.ts': 'string extraction helper',
  'tests/tools/paperclip-upgrade-probe.ts': 'manual migration probe; permanent checks live in paperclip-import.test.ts',
  'tests/fixtures/tmp-dir.ts': 'temporary directory fixture',
  'tests/fixtures/delegation-harness.ts': 'real service with a fake provider calling the muster_delegation tools, shared by the delegation and background-wait workflows (MUS-SPEC-14-1266 and MUS-SPEC-14-1280 cases)',
  'tests/fixtures/multica-fake-server.ts': 'fake Multica server on loopback for the Multica workflows and its page sign-in (MUS-SPEC-12-890A, MUS-SPEC-13-890A, MUS-SPEC-13-894A)',
  'tests/fixtures/mobile-electron-crypto-probe.ts': 'Electron subprocess probe for the phone crypto workflow (MUS-SPEC-23-10G)',
  'tests/fixtures/fake-codex-app-server.cjs': 'subprocess fixture for provider workflows',
  'tests/fixtures/acp/fake-acp-agent.cjs': 'subprocess fixture for ACP agent workflows',
  'tests/fixtures/mcp-apps-server.mjs': 'subprocess MCP server fixture for MCP Apps workflows',
  'tests/fixtures/computer-use/fake-helper.mjs': 'stand-in computer-use helper for the muster_computer workflows (MUS-SPEC-14-906B..K)',
  'tests/fixtures/cli-agents/fake-cursor.cjs': 'subprocess fixture for CLI workflows',
  'tests/fixtures/cli-agents/fake-grok.cjs': 'subprocess fixture for CLI workflows',
  'tests/fixtures/cli-agents/fake-gemini.cjs': 'subprocess fixture for CLI workflows',
  'tests/fixtures/fake-ssh/ssh': 'stand-in ssh on PATH for the SSH-workspace workflows (#147)',
  'tests/fixtures/fake-gh.mjs': 'stand-in gh with several signed-in accounts for the shell account workflows (MUS-SPEC-08-911C..H)',
  'tests/fixtures/git-token-server.mjs': 'local git HTTP server that accepts one token per owner, standing in for github.com (MUS-SPEC-08-911C..H)',
  'tests/fixtures/fake-ssh/ssh-keyscan': 'stand-in ssh-keyscan on PATH for the SSH-workspace workflows (#147)',
  'tests/fixtures/fake-ssh/fake-claude.cjs': 'stand-in Claude Code installed "on the host" for the SSH agent workflows (#147)',
  'tests/fixtures/mock-openai-router.ts': 'local HTTP fixture for router workflows',
  'tests/fixtures/paperclip-challenge-mock.ts': 'local HTTP fixture for sign-in workflows',
  'tests/fixtures/fake-forge-server.ts': 'local HTTP fixture standing in for the GitLab and Bitbucket APIs (#329)',
  'tests/fixtures/fake-glab.cjs': 'subprocess fixture standing in for the glab CLI (#329)',
  'tests/html-sandbox-security.suite.ts': 'driven by tests/run-html-sandbox-security.mjs',
  'tests/three-model.suite.ts': 'driven by tests/run-three-model.mjs',
  'tests/model-viewer-dom.tsx': 'driven by tests/run-model-viewer-dom.mjs',
  'tests/fixtures/model-fixtures.ts': '3D model fixtures shared by the model and three-engine suites',
  'tests/fixtures/compressed-models.ts': 'Draco and meshopt model fixtures shared by the 3D suites',
  'tests/large-logo-729.electron.ts': 'nativeImage check run by npm run test:electron',
  'tests/a11y-sim-1294-driver.mjs': 'headless Chrome driver used by tests/a11y-sim-1294.test.ts',
  'tests/a11y-sim-1294.browser.tsx': 'page built and driven by tests/a11y-sim-1294-driver.mjs',
  'tests/server-e2e/server-workflows.e2e.ts': 'real Muster Server workflows run by npm run test:server-e2e',
  'tests/server-e2e/real-server.ts': 'real Muster Server harness for npm run test:server-e2e',
};
// Enterprise tests live beside their components (#1339). A .dom.tsx file is a DOM script built and run by the .test.ts
// file of the same name, so it is owned when that test is.
const colocated = {
  'src/enterprise/WorkspaceRoom.direct.dom.tsx': 'src/enterprise/WorkspaceRoom.direct.test.ts',
  'src/enterprise/FlowApprovals.dom.tsx': 'src/enterprise/FlowApprovals.test.ts',
  'src/enterprise/WorkLabels.dom.tsx': 'src/enterprise/WorkLabels.test.ts',
  'src/enterprise/RecordDrawings.dom.tsx': 'src/enterprise/RecordDrawings.test.ts',
};
const problems = [];
for (const entry of globSync(['tests/**/*', 'test/**/*'], {cwd: root})) {
  const file = entry.replaceAll('\\', '/');
  if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
  if (!node.has(file) && !renderer.has(file) && !support[file]) problems.push(`${file} belongs to no test runner`);
}
for (const entry of globSync(['src/enterprise/**/*.{test,dom}.{ts,tsx,mjs,cjs}', 'src/main/enterprise/**/*.{test,dom}.{ts,tsx,mjs,cjs}'], {cwd: root})) {
  const file = entry.replaceAll('\\', '/');
  const owner = colocated[file];
  if (owner ? !node.has(owner) : !node.has(file)) problems.push(`${file} belongs to no test runner`);
}
// A support file the renderer job still discovers would be run as a suite and fail there (it happened to a browser page).
for (const file of Object.keys(support)) if (renderer.has(file)) problems.push(`${file} is listed as support but test:renderer would run it: exclude it in scripts/renderer-suites.mjs`);
for (const name of Object.keys(excluded)) {
  if (!support[`tests/${name}.tsx`]) problems.push(`Excluded renderer ${name} has no owning runner`);
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else console.log(`Test ownership: ${node.size} node suites, ${renderer.size} renderer entries; no orphan files`);
