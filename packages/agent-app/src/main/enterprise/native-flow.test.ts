import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeRequest, nativeResponse } from './native-flow.ts';

// Spec: MUS-SPEC-13-1099J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099j)
test('only a secret decision can carry a password and only known fields cross the bridge', () => {
  const base = { workspace: 'one', sid: 'demo', action: 'decide', challenge: 'id', decision: 'approve' };
  assert.equal(nativeRequest({ ...base, password: 'test', extra: 'skip' }).extra, undefined);
  for (const action of ['stop', 'poll', 'screen', 'start'])
    assert.throws(() => nativeRequest({ ...base, action, password: 'test' }));
  assert.throws(() => nativeRequest({ ...base, password: 'test', decision: 'deny' }));
  assert.throws(() => nativeRequest({ ...base, action: 'run_anything' }));
});

// Spec: MUS-SPEC-13-1099K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099k)
test('daemon configuration and credentials never enter the renderer', () => {
  const row = {
    site_id: 'one',
    sid: 'demo',
    state: 'idle',
    model: 'test',
    screen: '',
    cards: [],
    events: [],
    config: { key: 'x' },
  };
  assert.equal('config' in nativeResponse(row, 'one'), false);
  assert.throws(() => nativeResponse(row, 'two'));
});

// Spec: MUS-SPEC-13-1099L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099l)
test('an exhausted allowance has no daemon session or provider and keeps the draft actionable', () => {
  const exhausted = { site_id: 's', sid: '', model: '', state: 'budget', screen: '', cards: [], events: [] };
  assert.equal(nativeResponse(exhausted, 's').state, 'budget');
  assert.throws(() => nativeResponse({ ...exhausted, state: 'running' }, 's'));
  const poll = nativeRequest({ workspace: 'demo', sid: 'thread', action: 'poll' });
  assert.equal(poll.flow_session, 'thread');
  assert.equal('sid' in poll, false);
});
