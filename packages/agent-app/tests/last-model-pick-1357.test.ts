// #1357: a new chat opens on the model and effort last picked; Settings › General's default applies until the first pick.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {newChatDefault, readModelPick, rememberModelPick, settingsBasis, usableModelPick} from '../src/renderer/lastModelPick.ts';
import type {ProviderInfo} from '../src/shared/protocol.ts';

const saved = new Map<string, string>();
Object.assign(globalThis, {localStorage: {getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value), removeItem: (key: string) => void saved.delete(key)}});
const providers: ProviderInfo[] = [
  {id: 'hybrow', name: 'Hybrow', available: true, identityMasked: '', models: [{id: 'advisor', name: 'Advisor'}, {id: 'fable', name: 'Fable', efforts: ['low', 'medium', 'high']}]},
  {id: 'gone', name: 'Signed out', available: false, identityMasked: '', models: [{id: 'fable', name: 'Fable'}]},
];
const settingsDefault = {providerId: 'hybrow', model: 'advisor'};

test('a pick is remembered with the Settings default it was made under, and read back', () => {
  saved.clear();
  assert.equal(readModelPick(), null, 'nothing picked yet');
  assert.equal(usableModelPick(readModelPick(), providers, settingsDefault), null, 'so the Settings default applies');
  rememberModelPick({providerId: 'hybrow', model: 'fable', effort: 'high'}, settingsDefault);
  assert.deepEqual(readModelPick(), {providerId: 'hybrow', model: 'fable', effort: 'high', basis: settingsBasis(settingsDefault)});
  assert.deepEqual(usableModelPick(readModelPick(), providers, settingsDefault), {providerId: 'hybrow', id: 'fable', effort: 'high'});
  rememberModelPick({providerId: undefined, model: 'fable'}, settingsDefault);
  assert.equal(readModelPick()?.effort, 'high', 'a chat with no provider records nothing');
  saved.set('muster.lastModelPick.v1', '{"providerId":"hybrow","model":"fable","effort":"max","basis":"null"}');
  assert.equal(readModelPick(), null, 'a damaged or unknown entry is ignored');
});

test('changing the Settings default, or losing the model, brings the Settings default back', () => {
  const pick = {providerId: 'hybrow', model: 'fable', effort: 'high' as const, basis: settingsBasis(settingsDefault)};
  assert.equal(usableModelPick(pick, providers, {providerId: 'hybrow', model: 'fable'}), null, 'a new Settings default wins over an older pick');
  assert.equal(usableModelPick({...pick, model: 'retired'}, providers, settingsDefault), null, 'a model the provider no longer offers');
  assert.equal(usableModelPick({...pick, providerId: 'gone'}, providers, settingsDefault), null, 'a provider that is not ready');
  assert.deepEqual(usableModelPick({...pick, effort: 'xhigh'}, providers, settingsDefault), {providerId: 'hybrow', id: 'fable'}, 'an effort the model does not offer falls back to its default');
  assert.deepEqual(usableModelPick({...pick, basis: settingsBasis(undefined)}, providers, null), {providerId: 'hybrow', id: 'fable', effort: 'high'}, 'no Settings default: the pick applies');
});

test('a Project or folder default still wins in its place; otherwise the pick beats the user and built-in defaults', () => {
  const pick = {providerId: 'hybrow', id: 'fable', effort: 'high' as const};
  for (const source of ['user', 'runtime']) assert.deepEqual(newChatDefault({providerId: 'hybrow', id: 'advisor', source}, pick), pick, source);
  for (const source of ['project', 'folder']) assert.equal(newChatDefault({providerId: 'hybrow', id: 'advisor', source}, pick)?.id, 'advisor', source);
  assert.deepEqual(newChatDefault(null, pick), pick, 'before chat.defaults answers');
  assert.equal(newChatDefault({providerId: 'hybrow', id: 'advisor', source: 'user'}, null)?.id, 'advisor', 'no pick: the resolved default');
});
