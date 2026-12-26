import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { starters, type StarterSource } from '../src/shared/workspace-starters.ts';

const base = new URL('../dist/', import.meta.url).pathname;
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, 'starters-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const outfile = join(dir, 'starters.mjs');
await build({ entryPoints: [new URL('../src/enterprise/Starters.tsx', import.meta.url).pathname], outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic' });

const off: StarterSource & Record<string, unknown> = {
  agent: true, records: false, record_types: [] as string[], documents: false, drafts: false, inbox: false, projects: false,
  orders: false, drawings: false, gmail: false, drive: false, github: false, autodesk: false, files: false,
};

test('an unknown or unconfigured workspace gets neutral chat with no suggested actions', () => {
  assert.deepEqual(starters({ ...off, industry: 'Unknown sector', work_function: 'Custom' } as never), []);
  assert.deepEqual(starters({ ...off, agent: false, records: true, record_types: ['Task'], drafts: true }), []);
});

test('suggestions come only from enabled features and permitted record types, never from labels', () => {
  const engineering = { ...off, records: true, record_types: ['Issue', 'Task'], drafts: true, github: true };
  const people = { ...off, records: true, record_types: ['Leave Application'], inbox: true };
  const ids = (s: StarterSource) => starters(s).map((x) => x.id);
  assert.deepEqual(ids(engineering), ['records:Issue', 'records:Task', 'drafts', 'github']);
  assert.deepEqual(ids(people), ['records:Leave Application', 'inbox']);
  const renamed = { ...people, name: 'Engineering', industry: 'Construction', work_function: 'Engineering' };
  assert.deepEqual(ids(renamed as never), ids(people));
  assert.ok(!starters(people).some((x) => /code|repository|drawing|purchase/i.test(x.prompt)));
});

test('configured drawings, orders and Autodesk appear only when the workspace enables them', () => {
  const site = { ...off, drawings: true, orders: true, autodesk: true };
  assert.deepEqual(starters(site).map((x) => x.id), ['orders', 'drawings', 'autodesk']);
  assert.deepEqual(starters({ ...site, drawings: false, orders: false, autodesk: false }), []);
});

test('record type names are sanitised and the list stays short', () => {
  const many = { ...off, records: true, record_types: ['A<script>\u202e', '', 'B', 'C', 'D', 'E'], drafts: true };
  const list = starters(many);
  assert.equal(list.length, 4);
  assert.equal(list[0].label, 'Review A script');
  assert.ok(list.every((x) => !/[<>\u202e]/.test(x.prompt + x.label)));
});

test('desktop renders starters as buttons that fill the composer without sending', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Starters } = (await import(`file://${outfile}`)) as { Starters: React.FC<{ space: StarterSource; use: (prompt: string) => void }> };
  const html = renderToStaticMarkup(
    React.createElement(Starters, { space: { ...off, drafts: true }, use: () => {} }),
  );
  assert.match(html, /aria-label="Suggested prompts"/);
  assert.match(html, /<button[^>]*type="button"/);
  assert.equal(renderToStaticMarkup(React.createElement(Starters, { space: off, use: () => {} })), '');
});
