import {render, screen} from '@testing-library/react-native';
import {Computers} from '../src/connection/computers';
import {ComputerLink} from '../src/connection/link';
import {createComputerStore, memorySecureStore} from '../src/connection/store';
import {computerStatus} from '../src/components/ComputerSwitcher';
import {SettingsScreen} from '../src/screens/SettingsScreen';
import type {MobileConnection, PairedRecord} from '../src/shared';
import {fakeConnection} from './fake-connection';

const record = (name: string, route: string, extra: Partial<PairedRecord> = {}): PairedRecord => ({relayUrl: 'wss://relay.example', route, desktopKey: `k-${route}`, desktopName: name, deviceId: `d-${route}`, publicKey: 'p', privateKey: 's', ...extra});
function closable() {
  const connection = fakeConnection({ping: {}});
  let closeWith: (reason: string) => void = () => undefined;
  Object.assign(connection, {via: 'relay', onClose(listener: (reason: string) => void) { closeWith = listener; return () => undefined; }});
  return {connection: connection as MobileConnection, close: (reason = 'closed') => closeWith(reason)};
}

beforeEach(() => jest.useFakeTimers({now: new Date('2026-12-23T10:00:00Z')}));
afterEach(() => jest.useRealTimers());

// Spec: MUS-SPEC-23-1232A (docs/spec/clauses/23-mobile.md#mus-spec-23-1232a)
test('an offline computer says when it was really last reached, not when this app run first failed to connect', async () => {
  const threeDaysAgo = Date.parse('2026-12-20T10:00:00Z');
  // The phone was just opened; the desktop has been off for three days.
  const saved: PairedRecord[] = [];
  const stale = new ComputerLink(record('Studio Mac', 'a'.repeat(32), {lastSeen: threeDaysAgo}), {connect: () => Promise.reject(new Error('offline')), onRecord: next => saved.push(next), heartbeat: false});
  stale.start();
  await jest.advanceTimersByTimeAsync(5000);
  expect(stale.state.path).toBe('offline');
  expect(stale.state.downSince).toBe(Date.now() - 5000);
  const view = {id: 'a', name: 'Studio Mac', path: stale.state.path, access: null, connection: null, downSince: stale.state.downSince, lastSeen: stale.state.record.lastSeen ?? null};
  expect(computerStatus(view)).toBe('Offline · last seen 3d ago · shows cached chats');
  // A phone with no record of ever reaching it makes no claim.
  expect(computerStatus({...view, lastSeen: null})).toBe('Offline · last seen unknown · shows cached chats');
  stale.stop();
});

// Spec: MUS-SPEC-23-1232C (docs/spec/clauses/23-mobile.md#mus-spec-23-1232c)
test('the moment a live link drops is saved as last seen, and a reconnect clears it', async () => {
  const first = closable(), second = closable();
  const saved: PairedRecord[] = [];
  const connect = jest.fn().mockResolvedValueOnce(first.connection).mockResolvedValueOnce(second.connection);
  const link = new ComputerLink(record('Studio Mac', 'a'.repeat(32)), {connect, onRecord: next => saved.push(next), heartbeat: false});
  link.start(); await jest.advanceTimersByTimeAsync(0);
  expect(link.state.record.lastSeen).toBeUndefined();
  await jest.advanceTimersByTimeAsync(60_000);
  const droppedAt = Date.now();
  first.close();
  expect(link.state.record.lastSeen).toBe(droppedAt);
  expect(saved[saved.length - 1]!.lastSeen).toBe(droppedAt);
  await jest.advanceTimersByTimeAsync(1000);
  expect(link.state.path).toBe('relay');
  expect(link.state.record.lastSeen).toBeUndefined();
  expect(saved[saved.length - 1]!.lastSeen).toBeUndefined();
  link.stop();
});

// Spec: MUS-SPEC-23-1232B (docs/spec/clauses/23-mobile.md#mus-spec-23-1232b)
test('two computers with one name are told apart on every screen, and a unique name stays plain', async () => {
  const store = createComputerStore(memorySecureStore());
  const one = record('MacBook Air', 'a'.repeat(28) + '1111'), two = record('MacBook Air', 'b'.repeat(28) + '2222'), other = record('Build box', 'c'.repeat(32));
  for (const entry of [one, two, other]) await store.save(entry);
  const computers = new Computers({store, cache: null, connect: async (entry: PairedRecord) => Object.assign(closable().connection, {desktopName: entry.desktopName}), heartbeat: false});
  await computers.load();
  await jest.advanceTimersByTimeAsync(0);
  expect(computers.views().map(view => view.name)).toEqual(['MacBook Air · 1111', 'MacBook Air · 2222', 'Build box']);
  await render(<SettingsScreen computers={computers.views()} onPair={() => undefined} onUnpair={() => undefined} />);
  expect(screen.getByText('MacBook Air · 1111')).toBeTruthy();
  expect(screen.getByText('MacBook Air · 2222')).toBeTruthy();
  expect(screen.queryByText(/1111 · 1111/)).toBeNull();
  computers.dispose();
});
