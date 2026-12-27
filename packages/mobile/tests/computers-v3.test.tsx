import {act, fireEvent, render, screen} from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import {ComputerSwitcher} from '../src/components/ComputerSwitcher';
import {SettingsScreen} from '../src/screens/SettingsScreen';
import {PairScreen} from '../src/screens/PairScreen';
import type {ComputerView} from '../src/connection/computers';
import {createPairingStore, memorySecureStore} from '../src/connection/store';
import {formatPairingLink, type PairedRecord, type PairingLink} from '../src/shared';
import {fakeConnection} from './fake-connection';

const views: ComputerView[] = [
  {id: 'studio', name: 'Studio Mac', path: 'lan', access: 'act', connection: fakeConnection({})},
  {id: 'linux', name: 'Linux workstation', path: 'relay', access: 'read-only', connection: fakeConnection({}, 'read-only')},
];
const link: PairingLink = {relayUrl: 'wss://relay.example.com', route: 'a'.repeat(32), desktopKey: 'k'.repeat(43), code: 'c'.repeat(43), desktopName: 'Studio Mac'};
const record: PairedRecord = {relayUrl: link.relayUrl, route: link.route, desktopKey: link.desktopKey, desktopName: 'Studio Mac', deviceId: 'device-1', publicKey: 'p'.repeat(43), privateKey: 's'.repeat(43)};

// Spec: MUS-SPEC-23-24I (docs/spec/clauses/23-mobile.md#mus-spec-23-24i)
test('a watch-only computer carries an eye in the switcher and Settings, and pairing ends on the paired moment', async () => {
  const switcher = await render(<ComputerSwitcher visible computers={views} selectedId="studio" showAll={false} onSelect={() => undefined} onShowAll={() => undefined} onPair={() => undefined} onClose={() => undefined} />);
  expect(screen.getAllByLabelText('Watch only')).toHaveLength(1);
  expect(screen.queryByText('Can act')).toBeNull();
  expect(screen.queryByText('Read only')).toBeNull();
  await switcher.unmount();
  const settings = await render(<SettingsScreen computers={views} onPair={() => undefined} onUnpair={() => undefined} />);
  expect(screen.getAllByLabelText('Watch only')).toHaveLength(1);
  expect(screen.queryByText('Can act')).toBeNull();
  await settings.unmount();

  (Haptics.notificationAsync as jest.Mock).mockClear();
  const onPaired = jest.fn();
  await render(<PairScreen pairWith={async () => ({record, checkCode: '123456', confirmed: Promise.resolve()})} store={createPairingStore(memorySecureStore())} initialLink={formatPairingLink(link)} onPaired={onPaired} />);
  expect(await screen.findByText('Paired with Studio Mac')).toBeTruthy();
  expect(screen.getByText(/nobody in between/i)).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Continue'})).toBeTruthy();
  await act(async () => undefined);
  expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
});

// Spec: MUS-SPEC-23-1005B (docs/spec/clauses/23-mobile.md#mus-spec-23-1005b)
test('reconnect a single offline computer from phone settings',async()=>{
  const retry=jest.fn(),unpair=jest.fn();
  await render(<SettingsScreen computers={[...views,{id:'air',name:'MacBook Air',path:'offline',access:'act',connection:null}]} onPair={()=>undefined} onRetry={retry} onUnpair={unpair}/>);
  await fireEvent.press(screen.getByRole('button',{name:'MacBook Air'}));
  await fireEvent.press(screen.getByRole('button',{name:'Reconnect MacBook Air'}));
  expect(retry).toHaveBeenCalledTimes(1);
  expect(retry).toHaveBeenCalledWith('air');
  expect(unpair).not.toHaveBeenCalled();
});

// Spec: MUS-SPEC-23-1036B (docs/spec/clauses/23-mobile.md#mus-spec-23-1036b)
test('settings distinguishes duplicate computer names and says just now for a fresh offline cache', async () => {
  const now = Date.now();
  await render(<SettingsScreen computers={[
    {id: 'air-main', name: 'MacBook Air', path: 'offline', access: 'act', connection: null, downSince: now, lastSeen: now},
    {id: 'air-lab2', name: 'MacBook Air', path: 'offline', access: 'act', connection: null, downSince: now, lastSeen: now},
  ]} onPair={() => undefined} onUnpair={() => undefined} />);
  expect(screen.getByText('MacBook Air · main')).toBeTruthy();
  expect(screen.getByText('MacBook Air · lab2')).toBeTruthy();
  expect(screen.getAllByText(/last seen just now/)).toHaveLength(2);
});

// Spec: MUS-SPEC-23-1009B (docs/spec/clauses/23-mobile.md#mus-spec-23-1009b)
test('a named reply opens its own computer and conversation',async()=>{
  const {ReplyBanner}=require('../src/components/ReplyBanner');
  const connection=fakeConnection({}),open=jest.fn();
  await render(<ReplyBanner views={[...views,{id:'air',name:'MacBook Air',connection,access:'act',path:'lan'}]} onOpen={open}/>);
  await act(async()=>connection.emit({type:'agentReply',agentName:'Robin',chatId:'c2',itemId:'i1'}));
  await fireEvent.press(screen.getByRole('button',{name:'Open reply from Robin on MacBook Air'}));
  expect(open).toHaveBeenCalledWith('c2','air');
  expect(screen.queryByText('Robin replied')).toBeNull();
});

// Spec: MUS-SPEC-23-1013A (docs/spec/clauses/23-mobile.md#mus-spec-23-1013a)
test('the desktop mark identifies the phone pairing screen',async()=>{
  await render(<PairScreen pairWith={jest.fn()} store={createPairingStore(memorySecureStore())}/>);
  expect(screen.getByTestId('muster-mark')).toBeTruthy();
});
