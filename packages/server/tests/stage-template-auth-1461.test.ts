import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authoriseTemplate, type TemplateActor } from '../src/store/stage-templates.ts';

const employee: TemplateActor = { id: 'u-emp', name: 'Emp', admin: false, canWrite: true };
const other: TemplateActor = { id: 'u-other', name: 'Other', admin: false, canWrite: true };
const viewer: TemplateActor = { id: 'u-view', name: 'View', admin: false, canWrite: false };
const admin: TemplateActor = { id: 'u-admin', name: 'Admin', admin: true, canWrite: true };
const team = { author_id: 'u-other', scope: 'team' as const };
const mine = { author_id: 'u-emp', scope: 'private' as const };

// Spec: MUS-SPEC-13-1461B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461b)
test("An ordinary employee keeps private templates but cannot publish a team template or change someone else's; a viewer cannot save or delete; only an administrator publishes and changes team templates", () => {
  assert.equal(authoriseTemplate(employee, 'save', 'private', undefined), null);
  assert.equal(authoriseTemplate(employee, 'save', 'team', undefined)?.status, 403);
  assert.equal(authoriseTemplate(employee, 'save', 'team', mine)?.status, 403);
  assert.equal(authoriseTemplate(employee, 'save', 'team', team)?.status, 403);
  assert.equal(authoriseTemplate(employee, 'delete', undefined, team)?.status, 403);
  assert.equal(authoriseTemplate(employee, 'delete', undefined, { author_id: 'u-other', scope: 'private' })?.status, 404);
  assert.equal(authoriseTemplate(admin, 'save', 'private', { author_id: 'u-other', scope: 'private' })?.status, 404);
  assert.equal(authoriseTemplate(viewer, 'save', 'private', undefined)?.status, 403);
  assert.equal(authoriseTemplate(viewer, 'delete', undefined, { author_id: 'u-view', scope: 'private' })?.status, 403);
  assert.equal(authoriseTemplate(admin, 'save', 'team', undefined), null);
  assert.equal(authoriseTemplate(admin, 'save', 'team', team), null);
  assert.equal(authoriseTemplate(admin, 'delete', undefined, team), null);
  assert.equal(authoriseTemplate(employee, 'save', 'private', mine), null);
  assert.equal(authoriseTemplate(employee, 'delete', undefined, mine), null);
});

import { deleteTemplate, listTemplates, saveTemplate } from '../src/store/stage-templates.ts';
const at = new Date('2026-12-26T10:00:00.000Z');
const rowOf = (over: object) => ({ id: '11111111-1111-1111-1111-111111111111', author_id: 'u-other', author_name: 'Other', scope: 'team', name: 'Close', stages: [{ name: 'Plan', tickets: ['a'] }], updated_at: at, ...over });
const fakePool = (row: object | undefined, writeRows: object[] = []) => {
  const sql: { text: string; values: unknown[] }[] = [];
  return { sql, pool: { async query(text: string, values: unknown[] = []) {
    sql.push({ text, values });
    if (/^SELECT \* FROM hosted_stage_templates WHERE id/.test(text)) return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    if (/^SELECT id FROM/.test(text)) return { rows: [], rowCount: 0 };
    if (/^SELECT \*/.test(text)) return { rows: [], rowCount: 0 };
    return { rows: writeRows, rowCount: writeRows.length };
  } } as never };
};
const template = { name: 'Close', scope: 'team', stages: [{ name: 'Plan', tickets: ['a'] }] };

// Spec: MUS-SPEC-13-1461C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461c)
test("The template list shows team templates and the caller's own private ones, never another person's private ones", async () => {
  const f = fakePool(undefined);
  await listTemplates(f.pool, employee);
  assert.match(f.sql[0]!.text, /WHERE scope='team' OR author_id=\$1/);
  assert.deepEqual(f.sql[0]!.values, ['u-emp']);
});

// Spec: MUS-SPEC-13-1461D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1461d)
test("A refused, stale or race-losing template save or delete writes nothing and returns the server's reason", async () => {
  const refused = fakePool(rowOf({}));
  await assert.rejects(saveTemplate(refused.pool, employee, { template, id: rowOf({}).id, updatedAt: at.toISOString() }), { status: 403 });
  await assert.rejects(saveTemplate(refused.pool, employee, { template }), { status: 403 });
  assert.ok(refused.sql.every(q => !/^(INSERT|UPDATE|DELETE)/.test(q.text)));
  const old = fakePool(rowOf({}));
  await assert.rejects(saveTemplate(old.pool, admin, { template, id: rowOf({}).id, updatedAt: '2020-01-01T00:00:00.000Z' }), { status: 409 });
  assert.ok(old.sql.every(q => !/^(INSERT|UPDATE|DELETE)/.test(q.text)));
  const raced = fakePool(rowOf({}), []);
  await assert.rejects(saveTemplate(raced.pool, admin, { template, id: rowOf({}).id, updatedAt: at.toISOString() }), { status: 409 });
  assert.match(raced.sql.find(q => /^UPDATE/.test(q.text))!.text, /AND updated_at=\$5/);
  await assert.rejects(deleteTemplate(raced.pool, admin, { id: rowOf({}).id, updatedAt: at.toISOString() }), { status: 409 });
});
