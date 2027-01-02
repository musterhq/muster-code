import {createHash} from 'node:crypto';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import {Text} from 'react-native';
import {SettingsScreen} from '../src/screens/SettingsScreen';

jest.mock('expo-camera', () => ({CameraView: (props: object) => require('react').createElement(require('react-native').View, {...props,testID:'work-camera'}), useCameraPermissions: () => [{granted: true}, jest.fn()]}));
const mockPreview = jest.fn();
const mockShare = jest.fn(),
  mockWrite = jest.fn(),
  mockDelete = jest.fn();
jest.mock('expo-sharing', () => ({shareAsync: (...args: unknown[]) => mockShare(...args)}));
jest.mock('expo-file-system', () => ({
  Paths: {cache: 'file:///cache'},
  File: class {
    uri: string;
    constructor(dir: string, name: string) {
      this.uri = dir + '/' + name;
    }
    create() {}
    async preview() {
      mockPreview(this.uri);
    }
    async write(data: string, options: object) {
      mockWrite(data, options);
    }
    delete() {
      mockDelete(this.uri);
    }
  },
}));
const mockStore = new Map<string, string>();
const mockOpen = jest.fn(async (_url: string) => ({type: 'opened'}));
const mockFetch = jest.fn(),
  mockBrowser = jest.fn();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockStore.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => mockStore.set(k, v),
}));
jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => require('node:crypto').randomBytes(n),
  randomUUID: () => require('node:crypto').randomUUID(),
}));
jest.mock('expo/fetch', () => ({fetch: (...args: unknown[]) => mockFetch(...args)}));
jest.mock(
  'expo-web-browser',
  () => ({
    openBrowserAsync: (url: string) => mockOpen(url),
    openAuthSessionAsync: (...args: unknown[]) => mockBrowser(...args),
  }),
  {
    virtual: true,
  },
);

const workspace = {
  id: 'p1',
  name: 'Mill',
  industry: 'Manufacturing',
  private: true,
  team: true,
  orders: true,
  agent: true,
  agent_name: 'Ravi',
  resident_limit: 0,
  resident_remaining: 0,
  residents: [] as Array<{
    id: string;
    name: string;
    avatar: string;
    task: string;
    paused: boolean;
    updated: string;
    interval?: string;
    next_check?: string;
  }>,
  agent_avatar: 'spark',
  agent_description: '',
  annotations: false,
  model: 'Office model',
  learning: true,
  memory_navigation: true,
  projects: false,
  reviewer: true,
  gmail: false,
  gchat: false,
  drive: false,
  github: false,
  autodesk: false,
  documents: false,
  inbox: false,
  drafts: false,
  drawings: false,
  records: false,
  record_types: [] as string[],
};
const lesson = {
  id: 'l1',
  title: 'Shipping',
  owner: 'other',
  body: 'Pack in pairs',
  reason: 'Avoid damage',
  base: 'v1',
  previous: '',
  status: 'Pending',
};
const grant = {version: 1, client_id: 'desktop', mobile_client_id: 'phone', site_id: 'org'};
let account = 'me',
  spaces = [workspace],
  version = 1;
const response = (message: unknown) => new Response(JSON.stringify({message}));
const calls = () => mockFetch.mock.calls.map(([url, init]) => [url.split('.').pop(), init.body]);
const answer = async (url: string, init: RequestInit) => {
  if (url.endsWith('.discover')) return response({...grant, version});
  if (url.endsWith('.get_token'))
    return new Response(JSON.stringify({access_token: 'secret', refresh_token: 'refresh'}));
  const args = JSON.parse(String(init.body || '{}'));
  let rows: unknown[] = [];
  switch (url.split('.').pop()) {
    case 'home':
      return response({site_id: 'org', user: account, name: 'Factory', workspaces: spaces});
    case 'project':
      rows = [{id: 'P1', title: 'Mill upgrades'}, {id: 'T1', title: 'Inspect valve', status: 'Open', description: 'Check inlet', dependencies: '[]', editable: '0'}];
      break;
    case 'order':
      rows = [
        {
          name: args.order,
          supplier: 'Warehouse',
          currency: 'INR',
          grand_total: '1600',
          project: 'Mill',
          status: 'Open',
        },
      ];
      break;
    case 'propose':
      rows = [{...lesson, id: 'suggested', owner: 'me', body: args.body, reason: args.reason}];
      break;
    case 'orders':
      rows = [{name: 'PO-1', transaction_date: '2026-01-01', status: 'Open'}];
      break;
    case 'chats':
      return response({site_id: 'org', rows: [{id: 'legacy', title: 'Earlier chat', updated: '2026-12-24'}]});
    case 'messages':
    case 'post':
      rows = [{owner: 'me', creation: '2026-01-01', body: args.body || args.visibility + ' reply'}];
      break;
    case 'lessons':
      rows = [lesson, {...lesson, id: 'mine', owner: 'me', body: 'Own proposal'}];
      break;
    case 'review':
      rows = [{...lesson, status: 'Approved'}];
      break;
  }
  return response({site_id: 'org', rows});
};
const signIn = 'Sign in to your organisation';
const press = async (label: string) => fireEvent.press(await screen.findByLabelText(label));
const tool = async (label: string) => {
  await press('Chat tools');
  await press(label);
};
const accountMenu = async (label: string) => {
  await press('More options');
  await press(label);
};
const gate = () =>
  require('../src/enterprise/EnterpriseGate') as typeof import('../src/enterprise/EnterpriseGate');
async function launch() {
  const {EnterpriseGate} = gate();
  await render(
    <EnterpriseGate>
      <Text>Personal</Text>
    </EnterpriseGate>,
  );
}
async function login(site = 'factory.example') {
  await press(signIn);
  await fireEvent.changeText(await screen.findByLabelText('Work site address'), site);
  await press('Continue in browser');
}
beforeEach(() => {
  mockStore.clear();
  account = 'me';
  spaces = [workspace];
  version = 1;
  mockFetch.mockReset().mockImplementation(answer);
  mockBrowser.mockReset().mockImplementation(async (url: string, redirect: string) => ({
    type: 'success',
    url: redirect + '?code=ok&state=' + new URL(url).searchParams.get('state'),
  }));
});

// Spec: MUS-SPEC-23-1100A (docs/spec/clauses/23-mobile.md#mus-spec-23-1100a)
test('a fresh phone can continue individually and an existing phone can enter from Settings', async () => {
  const open = jest.fn();
  await render(<SettingsScreen computers={[]} onPair={jest.fn()} onUnpair={jest.fn()} onOrganisation={open} />);
  await press(signIn);
  expect(open).toHaveBeenCalled();
  await screen.unmount();
  const scheme = jest.spyOn(ReactNative, 'useColorScheme');
  for (const theme of ['light', 'dark'] as const) {
    scheme.mockReturnValue(theme);
    await launch();
    expect(await screen.findByText('How would you like to work?')).toBeTruthy();
    await press(signIn);
    expect(await screen.findByLabelText('Work site address')).toBeTruthy();
    await press('Back');
    await screen.unmount();
  }
  scheme.mockRestore();
  await launch();
  await press('Continue as an individual');
  expect(await screen.findByText('Personal')).toBeTruthy();
  await screen.unmount();
  mockStore.clear();
  account = 'me';
  mockStore.set('muster.computers.v1', '["paired"]');
  await launch();
  expect(await screen.findByText('Personal')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();
  expect(mockBrowser).not.toHaveBeenCalled();
});

// Spec: MUS-SPEC-23-1100B (docs/spec/clauses/23-mobile.md#mus-spec-23-1100b)
test('browser sign-in binds the mobile grant to the enrolled site and one callback', async () => {
  await launch();
  await login('http://factory.example');
  expect(mockFetch).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Work site address'), 'factory.example');
  version = 2;
  await press('Continue in browser');
  expect(mockBrowser).not.toHaveBeenCalled();
  version = 1;
  mockBrowser.mockResolvedValueOnce({
    type: 'success',
    url: 'muster://enterprise/callback?state=wrong&code=a',
  });
  await press('Continue in browser');
  expect(calls().some(([op]) => op === 'get_token')).toBe(false);
  await press('Continue in browser');
  expect(await screen.findByText('Mill')).toBeTruthy();
  const [url, redirect] = mockBrowser.mock.calls[1],
    params = new URL(url).searchParams;
  expect(redirect).toBe('muster://enterprise/callback');
  expect(params.get('client_id')).toBe('phone');
  expect(params.get('code_challenge_method')).toBe('S256');
  const verifier = new URLSearchParams(calls().find(([op]) => op === 'get_token')![1]).get('code_verifier')!;
  expect(params.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'));
  expect(
    mockFetch.mock.calls.every(
      ([url, init]) =>
        url.startsWith('https://factory.example/') && init.credentials === 'omit' && init.redirect === 'error',
    ),
  ).toBe(true);
  expect(JSON.stringify([...mockStore])).not.toContain('secret');
});

// Spec: MUS-SPEC-23-1100C (docs/spec/clauses/23-mobile.md#mus-spec-23-1100c)
test('assigned workspaces isolate private notes, team chat, orders, agent and approved memory', async () => {
  await launch();
  await login();
  await tool('Team chat');
  expect(await screen.findByText('Team reply')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Message the team'), 'Draft');
  await tool('My notes');
  expect(screen.queryByDisplayValue('Draft')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Write a private note'), 'Only mine');
  await press('Save note');
  expect(await screen.findByText('Only mine')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'post')![1])).toMatchObject({
    workspace: 'p1',
    visibility: 'Private',
    body: 'Only mine',
  });
  await tool('Purchase orders');
  expect(await screen.findByText('PO-1')).toBeTruthy();
  await press('PO-1');
  expect(await screen.findByText('INR 1600')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'order')![1])).toEqual({workspace: 'p1', order: 'PO-1'});
  await press('Back to orders');
  expect(screen.queryByText('Warehouse')).toBeNull();
  await press('Back to chat');
  await press('Open sidebar');
  await press('Earlier chat');
  expect(await screen.findByText('Agent reply')).toBeTruthy();
  expect(screen.getByText('Office model')).toBeTruthy();
  spaces = [{...workspace, model: ''}];
  await accountMenu('Refresh');
  expect(screen.queryByText('Office model')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Ask a question'), 'How many orders?');
  await press('Send');
  expect(await screen.findByText('How many orders?')).toBeTruthy();
  expect(JSON.parse(calls().filter(([op]) => op === 'post')[1]![1])).toMatchObject({
    workspace: 'p1',
    visibility: 'Agent',
    body: 'How many orders?',
    request_id: expect.any(String),
  });
  await tool('Memory');
  expect(await screen.findByText('Own proposal')).toBeTruthy();
  expect(screen.getAllByLabelText('Approve')).toHaveLength(1);
  await press('Approve');
  expect(await screen.findByText('Approved')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'review')![1])).toEqual({
    workspace: 'p1',
    lesson: 'l1',
    decision: 'Approve',
    base: 'v1',
  });
  await press('Suggest a memory');
  await fireEvent.changeText(screen.getByLabelText('Memory suggestion'), 'Keep dry');
  await fireEvent.changeText(screen.getByLabelText('Reason'), 'Avoid rust');
  await press('Submit for review');
  expect(await screen.findByText('Keep dry')).toBeTruthy();
  expect(screen.queryByLabelText('Approve')).toBeNull();
  expect(screen.queryByText('Personal')).toBeNull();
});

// Spec: MUS-SPEC-23-1100D (docs/spec/clauses/23-mobile.md#mus-spec-23-1100d)
test('refresh and sign-out discard revoked content and late replies across sites', async () => {
  await launch();
  await login();
  await tool('Team chat');
  expect(await screen.findByText('Team reply')).toBeTruthy();
  spaces = [];
  await accountMenu('Refresh');
  expect(await screen.findByText('No workspaces assigned')).toBeTruthy();
  expect(screen.queryByText('Team reply')).toBeNull();
  spaces = [workspace];
  mockFetch.mockRejectedValueOnce(new Error('offline'));
  await accountMenu('Refresh');
  await press('Reconnect');
  let finish!: (r: Response) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await tool('Team chat');
  await accountMenu('Sign out');
  await waitFor(() => expect(calls().filter(([op]) => op === 'revoke_token')).toHaveLength(2));
  spaces = [{...workspace, team: false, orders: false}];
  await login('second.example');
  await press('Chat tools');
  await act(async () =>
    finish(response({site_id: 'org', rows: [{owner: 'me', creation: 'now', body: 'Stale'}]})),
  );
  expect(screen.queryByText('Stale')).toBeNull();
  expect(screen.queryByLabelText('Team chat')).toBeNull();
  expect(screen.queryByLabelText('Purchase orders')).toBeNull();
});

// Spec: MUS-SPEC-23-1100E (docs/spec/clauses/23-mobile.md#mus-spec-23-1100e)
test('reading preferences stay on this phone and are scoped to the site and account', async () => {
  await launch();
  await login();
  const count = mockFetch.mock.calls.length;
  await accountMenu('Preferences');
  await press('Compact spacing');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(count);
  await press('Sign out');
  await login('second.example');
  await accountMenu('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(false);
  await press('Sign out');
  account = 'other';
  await login();
  await accountMenu('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(false);
  await press('Sign out');
  account = 'me';
  await login();
  await accountMenu('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(true);
});

// Spec: MUS-SPEC-23-1100H (docs/spec/clauses/23-mobile.md#mus-spec-23-1100h)
test('Google Chat is a separate read-only grant gated by the live flag, exact scope and callback', async () => {
  spaces = [{...workspace, gmail: true}];
  const openConsent = jest.spyOn(ReactNative.Linking, 'openURL').mockResolvedValue(undefined);
  const callback = encodeURIComponent('https://factory.example/api/method/muster_enterprise.google.callback');
  const chat = encodeURIComponent('https://www.googleapis.com/auth/chat.messages.readonly');
  const base = 'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=' + callback;
  const consent = base + '&scope=' + chat;
  let rows: {service: string; connected: string}[] = [
    {service: 'gmail', connected: 'yes'},
    {service: 'gchat', connected: 'yes'},
  ];
  let connect = () => response({site_id: 'org', url: consent});
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.connections')) return response({site_id: 'org', rows});
    if (url.endsWith('.connect')) return connect();
    return answer(url, init);
  });
  await launch();
  await login();
  await tool('My connections');
  expect(await screen.findByLabelText('Disconnect Gmail')).toBeTruthy();
  expect(screen.queryByText('Google Chat')).toBeNull();
  spaces = [{...workspace, gmail: true, gchat: true}];
  rows = [{service: 'gmail', connected: 'yes'}];
  await accountMenu('Refresh');
  await tool('My connections');
  expect(await screen.findByLabelText('Disconnect Gmail')).toBeTruthy();
  expect(screen.queryByText('Google Chat')).toBeNull();
  rows = [
    {service: 'gmail', connected: 'yes'},
    {service: 'gchat', connected: 'no'},
  ];
  await accountMenu('Refresh');
  await tool('My connections');
  expect(await screen.findByText(/read new messages in Google Chat spaces/)).toBeTruthy();
  expect(screen.queryByLabelText('Search Google Chat')).toBeNull();
  for (const bad of [
    base + '&scope=' + encodeURIComponent('https://www.googleapis.com/auth/gmail.readonly'),
    base + '&scope=' + chat + '%20' + encodeURIComponent('https://www.googleapis.com/auth/gmail.readonly'),
    'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https://attacker.example/&scope=' + chat,
  ]) {
    connect = () => response({site_id: 'org', url: bad});
    await press('Connect Google Chat');
    expect(await screen.findByText(/Couldn’t connect/)).toBeTruthy();
  }
  connect = () => new Response(JSON.stringify({exc_type: 'PermissionError'}), {status: 403});
  await press('Connect Google Chat');
  expect(await screen.findByText(/Couldn’t connect/)).toBeTruthy();
  expect(openConsent).not.toHaveBeenCalled();
  connect = () => response({site_id: 'org', url: consent});
  await press('Connect Google Chat');
  await waitFor(() => expect(openConsent).toHaveBeenLastCalledWith(consent));
  expect(JSON.parse(calls().filter(([op]) => op === 'connect').at(-1)![1])).toEqual({
    workspace: 'p1',
    service: 'gchat',
  });
  rows = [
    {service: 'gmail', connected: 'yes'},
    {service: 'gchat', connected: 'yes'},
  ];
  await accountMenu('Refresh');
  await tool('My connections');
  expect(await screen.findByLabelText('Disconnect Google Chat')).toBeTruthy();
  expect(screen.queryByLabelText('Search Google Chat')).toBeNull();
  rows = [
    {service: 'gmail', connected: 'yes'},
    {service: 'gchat', connected: 'no'},
  ];
  await accountMenu('Refresh');
  await tool('My connections');
  expect(await screen.findByLabelText('Connect Google Chat')).toBeTruthy();
  spaces = [{...workspace, gmail: true, gchat: false}];
  await accountMenu('Refresh');
  await tool('My connections');
  expect(await screen.findByLabelText('Disconnect Gmail')).toBeTruthy();
  expect(screen.queryByText('Google Chat')).toBeNull();
  expect(screen.queryByLabelText('Connect Google Chat')).toBeNull();
  openConsent.mockRestore();
});

// Spec: MUS-SPEC-23-1100F (docs/spec/clauses/23-mobile.md#mus-spec-23-1100f)
test('personal Gmail and Drive searches require a tap and clear on switching or revocation', async () => {
  spaces = [{...workspace, gmail: true, drive: true}];
  const openConsent = jest.spyOn(ReactNative.Linking, 'openURL').mockResolvedValue(undefined);
  let connected = true,
    driveConnected = false;
  const consent =
    'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=' +
    encodeURIComponent('https://factory.example/api/method/muster_enterprise.google.callback');
  const source = 'https://mail.google.com/mail/u/0/#all/abc';
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.connections'))
      return response({
        site_id: 'org',
        rows: [
          {service: 'gmail', connected: connected ? 'yes' : 'no'},
          {service: 'drive', connected: driveConnected ? 'yes' : 'no'},
        ],
      });
    if (url.endsWith('.search') && JSON.parse(String(init.body)).service === 'drive')
      return response({
        site_id: 'org',
        rows: [{title: 'Dispatch list', detail: 'Today', url: 'https://drive.google.com/open?id=abc123'}],
      });
    if (url.endsWith('.search'))
      return response({
        site_id: 'org',
        rows: [
          {title: 'Private receipt', detail: 'Private results', url: source},
          {title: 'Untrusted', detail: '', url: 'https://mail.google.com.attacker.example/'},
        ],
      });
    if (url.endsWith('.connect')) return response({site_id: 'org', url: consent});
    if (url.endsWith('.disconnect')) {
      connected = false;
      return response({site_id: 'org', rows: [], revoked: false});
    }
    return answer(url, init);
  });
  await launch();
  await login();
  await tool('My connections');
  expect(mockOpen).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('Search Gmail'), 'invoice');
  expect(calls().some(([op]) => op === 'search')).toBe(false);
  await press('Search in Gmail');
  expect(JSON.parse(calls().find(([op]) => op === 'search')![1])).toEqual({
    workspace: 'p1',
    service: 'gmail',
    query: 'invoice',
  });
  expect(screen.queryByLabelText('Open Untrusted')).toBeNull();
  await press('Open Private receipt');
  expect(mockOpen).toHaveBeenCalledWith(source);
  await tool('Team chat');
  expect(screen.queryByText('Private receipt')).toBeNull();
  expect(calls().some(([op]) => op === 'post')).toBe(false);
  await tool('My connections');
  expect(screen.queryByDisplayValue('invoice')).toBeNull();
  mockFetch.mockResolvedValueOnce(
    response({site_id: 'org', url: consent + '&redirect_uri=https://attacker.example/'}),
  );
  await press('Connect Google Drive');
  expect(openConsent).not.toHaveBeenCalled();
  driveConnected = true;
  await press('Connect Google Drive');
  expect(openConsent).toHaveBeenLastCalledWith(consent);
  openConsent.mockRestore();
  await fireEvent.changeText(await screen.findByLabelText('Search Google Drive'), 'dispatch');
  await press('Search in Google Drive');
  await press('Open Dispatch list');
  expect(mockOpen).toHaveBeenLastCalledWith('https://drive.google.com/open?id=abc123');
  await fireEvent.changeText(screen.getByLabelText('Search Gmail'), 'private');
  await press('Search in Gmail');
  expect(await screen.findByText('Private receipt')).toBeTruthy();
  await press('Disconnect Gmail');
  expect(await screen.findByText(/Google hasn’t confirmed/)).toBeTruthy();
  expect(screen.queryByText('Private receipt')).toBeNull();
  expect(screen.queryByLabelText('Search Gmail')).toBeNull();
  let finish!: (reply: Response) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await press('Search in Google Drive');
  spaces = [workspace];
  await accountMenu('Refresh');
  await press('Chat tools');
  expect(screen.queryByLabelText('My connections')).toBeNull();
  await act(async () => finish(response({site_id: 'org', rows: [{title: 'Late file', detail: '', url: ''}]})));
  expect(screen.queryByText('Late file')).toBeNull();
  expect(screen.queryByText('Dispatch list')).toBeNull();
});

// Spec: MUS-SPEC-23-1107B (docs/spec/clauses/23-mobile.md#mus-spec-23-1107b)
test('filled documents open on completion, reopen from chat, and export only while authorised', async () => {
  const size = jest
    .spyOn(ReactNative.Dimensions, 'get')
    .mockReturnValue({width: 390, height: 820, scale: 2, fontScale: 1});
  spaces = [{...workspace, documents: true, records: true, record_types: ['Project']}];
  const file = {document_id: 'draft-1', document_title: 'Handover'};
  const record = {record_id: 'PROJ-1', record_type: 'Project'};
  const ready = {
    title: 'Handover for Mill',
    subtitle: 'Harbour',
    kind: 'handover',
    status: 'Ready',
    columns: '["Item","Qty"]',
    values: '[["Gloves","36"]]',
    footer: 'Checked',
    updated: 'Today',
  };
  let next = file as Record<string, string>;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (!url.includes('muster_enterprise.api.') || !init.body) return answer(url, init);
    const args = JSON.parse(String(init.body));
    const rows = (...items: object[]) => response({site_id: 'org', rows: items});
    switch (url.split('.').pop()) {
      case 'messages':
        if (args.visibility === 'Agent') return rows({...file, owner: 'me', body: 'Earlier'});
        break;
      case 'post':
        return rows({...file, owner: 'me', body: 'Earlier'}, {...next, owner: 'me', body: 'Done'});
      case 'prepare':
        return rows(file);
      case 'document':
        return args.format === 'preview'
          ? rows(ready)
          : rows({filename: 'handover.' + args.format, data: 'QUJD'});
      case 'records':
        return rows({name: 'PROJ-1', title: 'Mill project', status: 'Open', updated: 'Today'});
      case 'record':
        return rows({...ready, title: 'Project details', kind: 'record'});
    }
    return answer(url, init);
  });
  await launch();
  await login();
  await press('Open sidebar');
  await press('Earlier chat');
  expect(screen.queryByText('Handover for Mill')).toBeNull();
  await press('Open Handover');
  expect(await screen.findByText('Gloves')).toBeTruthy();
  expect(screen.getByTestId('document-sheet')).toBeTruthy();
  await press('Close preview');
  size.mockReturnValue({width: 1050, height: 820, scale: 2, fontScale: 1});
  const send = async () => {
    await fireEvent.changeText(screen.getByLabelText('Ask a question'), 'Prepare it');
    await press('Send');
  };
  next = {};
  await send();
  expect(screen.queryByText('Handover for Mill')).toBeNull();
  next = file;
  await send();
  expect(await screen.findByText('Handover for Mill')).toBeTruthy();
  expect(screen.getByTestId('document-pane')).toBeTruthy();
  expect(mockShare).not.toHaveBeenCalled();
  for (const format of ['PDF', 'XLSX', 'DOCX', 'PPTX']) {
    await press('Export ' + format);
    expect(mockShare).toHaveBeenLastCalledWith(
      expect.stringMatching(new RegExp('\\.' + format.toLowerCase() + '$')),
      expect.any(Object),
    );
    expect(mockDelete).toHaveBeenLastCalledWith(mockShare.mock.calls.at(-1)![0]);
  }
  expect(mockWrite).toHaveBeenCalledWith('QUJD', {encoding: 'base64'});
  mockShare.mockRejectedValueOnce(new Error('Unavailable'));
  await press('Export PDF');
  expect(mockDelete).toHaveBeenLastCalledWith(mockShare.mock.calls.at(-1)![0]);
  expect(await screen.findByText(/Couldn’t export/)).toBeTruthy();
  next = record;
  await send();
  expect(await screen.findByText('Project details')).toBeTruthy();
  expect(screen.queryByLabelText('Export PDF')).toBeNull();
  await tool('Records');
  await press('Mill project');
  expect(await screen.findByText('Project details')).toBeTruthy();
  await tool('Purchase orders');
  await press('PO-1');
  await press('Prepare handover');
  expect(await screen.findByText('Handover for Mill')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'prepare')![1])).toEqual({
    workspace: 'p1',
    order: 'PO-1',
    kind: 'handover',
  });
  let finish!: (value: Response) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await press('Export PDF');
  spaces = [workspace];
  await accountMenu('Refresh');
  expect(screen.queryByText('Handover for Mill')).toBeNull();
  await press('Chat tools');
  expect(screen.queryByLabelText('Records')).toBeNull();
  await press('Close menu');
  spaces = [{...workspace, documents: true}];
  await accountMenu('Refresh');
  await act(async () => finish(response({site_id: 'org', rows: [{filename: 'late.pdf', data: 'QUJD'}]})));
  expect(mockShare).toHaveBeenCalledTimes(5);
  expect(screen.queryByText('Handover for Mill')).toBeNull();
  size.mockRestore();
});

// Spec: MUS-SPEC-23-1100G (docs/spec/clauses/23-mobile.md#mus-spec-23-1100g)
test('GitHub and Autodesk Docs follow personal grants and block untrusted links', async () => {
  const engineer = {...workspace, github: true},
    drafter = {...workspace, autodesk: true};
  spaces = [engineer];
  const open = jest.spyOn(ReactNative.Linking, 'openURL').mockResolvedValue(undefined);
  mockOpen.mockClear();
  const redirect =
    '?redirect_uri=' +
    encodeURIComponent('https://factory.example/api/method/muster_enterprise.providers.callback');
  const git = 'https://github.com/login/oauth/authorize' + redirect;
  const cad = 'https://developer.api.autodesk.com/authentication/v2/authorize' + redirect;
  const issue = 'https://github.com/Harbour/works/issues/32',
    pull = 'https://github.com/Harbour/works/pull/5';
  const drawing =
    'https://acc.autodesk.com/docs/files/projects/12fa5678-1234-4556-87ab-123456789abc?folderUrn=urn%3Aadsk.wipprod%3Afs.folder%3Aco.ABC123&entityId=urn%3Aadsk.wipprod%3Adm.lineage%3AXYZ123';
  let gitConnected = false,
    cadConnected = false;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.connections'))
      return response({
        site_id: 'org',
        rows: [
          {service: 'github', connected: gitConnected ? 'yes' : 'no'},
          {service: 'autodesk', connected: cadConnected ? 'yes' : 'no'},
          {service: 'gmail', connected: 'yes'},
        ],
      });
    if (url.endsWith('.connect'))
      return response({site_id: 'org', url: JSON.parse(String(init.body)).service === 'github' ? git : cad});
    if (url.endsWith('.disconnect')) {
      cadConnected = false;
      return response({site_id: 'org', rows: [], revoked: false});
    }
    if (url.endsWith('.search')) {
      const github = JSON.parse(String(init.body)).service === 'github';
      return response({
        site_id: 'org',
        rows: (github
          ? [
              ['Missing bolts', issue],
              ['Check quantities', pull],
              ['Wrong provider', drawing],
              ['Wrong path', issue + '/edit'],
              ['Lookalike', issue.replace('github.com', 'github.com.evil.example')],
            ]
          : [
              ['Lobby.dwg', drawing],
              ['Not a drawing', issue],
              ['Redirect', drawing + '&next=evil'],
              ['Bad project', drawing.replace('12fa5678', 'malicious')],
            ]
        ).map(([title, url]) => ({title, detail: 'Read only', url})),
      });
    }
    return answer(url, init);
  });
  await launch();
  await login();
  await tool('My connections');
  expect(screen.queryByText('Autodesk Docs')).toBeNull();
  expect(screen.queryByText('Gmail')).toBeNull();
  for (const url of [
    cad,
    git.replace('factory.example', 'other.example'),
    git.replace('github.com', 'github.com.evil.example'),
    git + '&redirect_uri=other',
  ]) {
    mockFetch.mockResolvedValueOnce(response({site_id: 'org', url}));
    await press('Connect GitHub');
  }
  expect(open).not.toHaveBeenCalled();
  gitConnected = true;
  await press('Connect GitHub');
  expect(open).toHaveBeenLastCalledWith(git);
  await fireEvent.changeText(await screen.findByLabelText('Search GitHub'), 'bolts');
  await press('Search in GitHub');
  expect(screen.getAllByRole('link')).toHaveLength(2);
  await press('Open Missing bolts');
  await press('Open Check quantities');
  expect(mockOpen.mock.calls.map((call) => call[0])).toEqual([issue, pull]);
  spaces = [drafter];
  await accountMenu('Refresh');
  expect(screen.queryByText('Missing bolts')).toBeNull();
  expect(screen.queryByText('GitHub')).toBeNull();
  mockFetch.mockResolvedValueOnce(response({site_id: 'org', url: git}));
  await press('Connect Autodesk Docs');
  expect(open).toHaveBeenCalledTimes(1);
  cadConnected = true;
  await press('Connect Autodesk Docs');
  expect(open).toHaveBeenLastCalledWith(cad);
  open.mockRestore();
  await fireEvent.changeText(await screen.findByLabelText('Search Autodesk Docs'), 'Lobby');
  await press('Search in Autodesk Docs');
  expect(screen.getAllByRole('link')).toHaveLength(1);
  await press('Open Lobby.dwg');
  expect(mockOpen).toHaveBeenLastCalledWith(drawing);
  expect(
    calls()
      .filter(([op]) => op === 'search')
      .map(([, body]) => JSON.parse(body)),
  ).toEqual([
    {workspace: 'p1', service: 'github', query: 'bolts'},
    {workspace: 'p1', service: 'autodesk', query: 'Lobby'},
  ]);
  await press('Disconnect Autodesk Docs');
  expect(await screen.findByText(/Autodesk hasn’t confirmed/)).toBeTruthy();
  expect(screen.queryByText('Lobby.dwg')).toBeNull();
  spaces = [workspace];
  await accountMenu('Refresh');
  await press('Chat tools');
  expect(screen.queryByText('My connections')).toBeNull();
});

// Spec: MUS-SPEC-23-1110B (docs/spec/clauses/23-mobile.md#mus-spec-23-1110b)
test('the assigned agent portrait appears on replies and private notes stay with the exact document', async () => {
  const assigned = {
    ...workspace,
    documents: true,
    annotations: true,
    agent_avatar: 'penguin',
    agent_description: 'Checks purchase orders.',
  };
  spaces = [assigned];
  const notes: Record<string, Record<string, string>[]> = {};
  const getNotes = (id: string) => response({site_id: 'org', rows: notes[id] ?? []});
  let delayed = false,
    finish!: (reply: Response) => void;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (!url.includes('muster_enterprise.api.') || !init.body) return answer(url, init);
    const args = JSON.parse(String(init.body));
    switch (url.split('.').pop()) {
      case 'messages':
        if (args.visibility === 'Agent')
          return response({
            site_id: 'org',
            rows: [
              {owner: 'me', body: 'Prepare handovers.'},
              {
                owner: 'me',
                author: 'Ravi',
                body: 'Ready.',
                document_id: 'token-A',
                document_title: 'Order A',
                document_format: 'xlsx',
              },
              {
                owner: 'me',
                author: 'Ravi',
                body: 'Also prepared.',
                document_id: 'token-B',
                document_title: 'Order B',
                document_format: 'pdf',
              },
            ],
          });
        break;
      case 'document':
        return response({
          site_id: 'org',
          rows: [{title: 'Delivery', kind: 'handover', columns: '["Item"]', values: '[["Bolts"],["Nuts"]]'}],
        });
      case 'annotations':
        if (delayed)
          return new Promise((resolve) => {
            finish = resolve;
          });
        return getNotes(args.document);
      case 'annotate':
        notes[args.document] = [
          {id: 'n1', body: args.body, anchor: args.anchor, format: args.format, creation: '2026-12-01 08:01'},
        ];
        return getNotes(args.document);
      case 'deleteAnnotation':
        notes[args.document] = [];
        return getNotes(args.document);
    }
    return answer(url, init);
  });
  await launch();
  await login();
  await press('Open sidebar');
  await press('Earlier chat');
  expect(await screen.findByText('Checks purchase orders.')).toBeTruthy();
  expect(screen.getAllByTestId('agent-portrait-penguin', {includeHiddenElements: true})).toHaveLength(3);
  await press('Open Order A');
  await press('Row');
  await fireEvent.changeText(screen.getByLabelText('Row number'), '2');
  await fireEvent.changeText(screen.getByLabelText('Private document note'), 'Check the nuts.');
  await press('Add note');
  expect(await screen.findByText('Check the nuts.')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'annotate')![1])).toEqual({
    workspace: 'p1',
    document: 'token-A',
    format: 'xlsx',
    anchor: 'Row 2',
    body: 'Check the nuts.',
  });
  await press('Close preview');
  await press('Open Order B');
  expect(screen.queryByText('Check the nuts.')).toBeNull();
  await press('Page');
  await fireEvent.changeText(screen.getByLabelText('Page number'), '1');
  await fireEvent.changeText(screen.getByLabelText('Private document note'), 'Verify receipt.');
  await press('Add note');
  expect(JSON.parse(calls().filter(([op]) => op === 'annotate')[1]![1])).toMatchObject({
    document: 'token-B',
    anchor: 'Page 1',
    format: 'pdf',
  });
  await press('Delete note');
  await press('Confirm delete');
  expect(screen.queryByText('Verify receipt.')).toBeNull();
  expect(JSON.parse(calls().find(([op]) => op === 'deleteAnnotation')![1])).toEqual({
    workspace: 'p1',
    document: 'token-B',
    note: 'n1',
  });
  await press('Close preview');
  await press('Open Order B');
  await press('Word');
  await fireEvent.changeText(screen.getByLabelText('Private document note'), 'Keep with the document.');
  await press('Add note');
  expect(JSON.parse(calls().filter(([op]) => op === 'annotate')[2]![1])).toMatchObject({
    document: 'token-B',
    anchor: 'Document',
    format: 'docx',
  });
  await press('PowerPoint');
  await press('Slide');
  await fireEvent.changeText(screen.getByLabelText('Slide number'), '3');
  await fireEvent.changeText(screen.getByLabelText('Private document note'), 'Review slide.');
  await press('Add note');
  expect(JSON.parse(calls().filter(([op]) => op === 'annotate')[3]![1])).toMatchObject({
    anchor: 'Slide 3',
    format: 'pptx',
  });
  await press('Close preview');
  delayed = true;
  await press('Open Order A');
  await waitFor(() => expect(finish).toBeDefined());
  await press('Close preview');
  delayed = false;
  await press('Open Order B');
  await act(async () => finish(getNotes('token-A')));
  expect(screen.queryByText('Check the nuts.')).toBeNull();
  await press('Close preview');
  spaces = [{...assigned, annotations: false, agent_avatar: 'unknown'}];
  await accountMenu('Refresh');
  expect(screen.getAllByTestId('agent-portrait-robot', {includeHiddenElements: true})).toHaveLength(3);
  const count = calls().filter(([op]) => op === 'annotations').length;
  await press('Open Order A');
  expect(await screen.findByText('Delivery')).toBeTruthy();
  expect(screen.queryByLabelText('Private document note')).toBeNull();
  expect(calls().filter(([op]) => op === 'annotations')).toHaveLength(count);
  expect(calls().some(([op]) => op === 'post')).toBe(false);
});

// Spec: MUS-SPEC-23-1111D (docs/spec/clauses/23-mobile.md#mus-spec-23-1111d)
test('managed inbox refreshes on return and private draft revisions export only by request', async () => {
  const events = new Set<(state: string) => void>();
  const listen = ReactNative.AppState.addEventListener;
  ReactNative.AppState.addEventListener = jest.fn(((_event: string, handler: (state: string) => void) => {
    events.add(handler);
    return {remove: () => events.delete(handler)};
  }) as never) as unknown as typeof listen;
  spaces = [
    {...workspace, inbox: true, drafts: true, drawings: true, records: true, record_types: ['Project']},
  ];
  const versions: Record<string, string>[] = [];
  let title = 'Order check',
    read = '0';
  const result = (...rows: object[]) => response({site_id: 'org', rows});
  mockShare.mockClear();
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (!url.includes('muster_enterprise.api.') || !init.body) return answer(url, init);
    const args = JSON.parse(String(init.body));
    switch (url.split('.').pop()) {
      case 'mark':
        read = args.read;
        return result({id: 'i1', title, detail: 'Mira', source: 'Agent', creation: 'Today', read});
      case 'inbox':
        return result({id: 'i1', title, detail: 'Mira', source: 'Agent', creation: 'Today', read});
      case 'listDrafts':
        return result(...versions.slice(0, 1));
      case 'saveDraft': {
        if ((versions[0]?.base ?? '') !== args.base) throw Error('stale');
        const rev = {...args, id: 'letter-1', base: 'v' + (versions.length + 1), updated: '2026-12-29 08:00'};
        versions.unshift(rev);
        return result(rev);
      }
      case 'loadDraft':
        return result(args.revision ? versions.find((v) => v.base === args.revision)! : versions[0]);
      case 'draftHistory':
        return result(...versions);
      case 'exportDraft':
        return result({filename: 'letter.' + args.format, data: 'QUJD'});
      case 'records':
        return result({name: 'PRJ', title: 'Mill project'});
      case 'record':
        return result({title: 'Mill', kind: 'record', columns: '["Name"]', values: '[["Harbour"]]'});
      case 'attachments':
        return result({id: 'plan', title: 'Plan.pdf', size: '3'});
      case 'drawing':
        return result({id: 'plan', title: 'Plan.pdf', data: 'JVBERi0x'});
    }
    return answer(url, init);
  });
  await launch();
  await login();
  await tool('Inbox');
  expect(await screen.findByText('Order check')).toBeTruthy();
  await press('Mark read');
  await press('Mark unread');
  expect(
    calls()
      .filter(([op]) => op === 'mark')
      .map(([, body]) => JSON.parse(body)),
  ).toEqual([
    {workspace: 'p1', item: 'i1', read: '1'},
    {workspace: 'p1', item: 'i1', read: '0'},
  ]);
  title = 'New order check';
  await act(async () => {
    for (const fn of [...events]) fn('active');
  });
  expect(await screen.findByText('New order check')).toBeTruthy();
  title = 'Delivery check';
  await act(async () => {
    screen.getByTestId('managed-workspace').props.refreshControl.props.onRefresh();
  });
  expect(await screen.findByText('Delivery check')).toBeTruthy();
  await tool('Drafts');
  await press('New letter');
  await fireEvent.changeText(screen.getByLabelText('Draft title'), 'Site delivery');
  await fireEvent.changeText(screen.getByLabelText('Recipient'), 'Receiving desk');
  await fireEvent.changeText(screen.getByLabelText('Draft body'), 'First version');
  await press('Save draft');
  await fireEvent.changeText(screen.getByLabelText('Draft body'), 'Revised version');
  await press('Save draft');
  expect(versions[0]).toMatchObject({
    id: 'letter-1',
    draft: 'letter-1',
    workspace: 'p1',
    kind: 'letter',
    recipient: 'Receiving desk',
    body: 'Revised version',
  });
  expect(mockShare).not.toHaveBeenCalled();
  await press('Version history');
  await press('Version 1');
  expect(await screen.findByText('First version')).toBeTruthy();
  expect(screen.queryByLabelText('Save draft')).toBeNull();
  await press('Export PDF');
  await press('Export DOCX');
  expect(
    calls()
      .filter(([op]) => op === 'exportDraft')
      .map(([, body]) => JSON.parse(body)),
  ).toEqual(['pdf', 'docx'].map((format) => ({workspace: 'p1', draft: 'letter-1', revision: 'v1', format})));
  expect(mockDelete).toHaveBeenLastCalledWith(mockShare.mock.calls.at(-1)![0]);
  await press('Close draft');
  await press('Site delivery');
  expect(await screen.findByDisplayValue('Revised version')).toBeTruthy();
  let complete!: (reply: Response) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  await press('Export PDF');
  await press('Close draft');
  await act(async () => complete(result({filename: 'late.pdf', data: 'QUJD'})));
  expect(mockShare).toHaveBeenCalledTimes(2);
  await tool('Records');
  await press('Mill project');
  await press('Open Plan.pdf');
  expect(mockPreview).toHaveBeenCalledTimes(1);
  await press('Close preview');
  expect(mockDelete).toHaveBeenLastCalledWith(mockPreview.mock.calls[0]![0]);
  spaces = [workspace];
  await accountMenu('Refresh');
  await press('Chat tools');
  expect(screen.queryByLabelText('Drafts')).toBeNull();
  expect(screen.queryByLabelText('Inbox')).toBeNull();
  expect(calls().some(([op]) => op === 'post')).toBe(false);
  ReactNative.AppState.addEventListener = listen;
});

// Spec: MUS-SPEC-23-1112B (docs/spec/clauses/23-mobile.md#mus-spec-23-1112b)
test('managed chat starts blank, searches history and isolates drafts across threads and assigned contexts', async () => {
  const prior = '11483e65-54f6-4c0f-81d8-dc6a13b58b35';
  spaces = [workspace, {...workspace, id: 'p2', name: 'East yard', orders: false}];
  let finish!: (reply: Response) => void;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.chats'))
      return response({
        site_id: 'org',
        rows: [
          {id: prior, title: 'Delivery dispute', updated: '2026-12-25'},
          {id: 'legacy', title: 'Earlier chat', updated: '2026-11-01'},
        ],
      });
    if (url.endsWith('.messages')) {
      const payload = JSON.parse(String(init.body));
      if (payload.conversation === prior)
        return new Promise((resolve) => {
          finish = resolve;
        });
      if (payload.conversation === 'legacy')
        return response({site_id: 'org', rows: [{owner: 'me', author: 'Ravi', body: 'Legacy reply'}]});
      return response({site_id: 'org', rows: []});
    }
    return answer(url, init);
  });
  await launch();
  await login();
  expect(await screen.findByLabelText('Ask a question')).toBeTruthy();
  expect(screen.queryByText('Your workspaces')).toBeNull();
  expect(screen.queryByLabelText('Purchase orders')).toBeNull();
  expect(screen.queryByLabelText('Ravi')).toBeNull();
  expect(calls().map(([op]) => op)).toEqual(['discover', 'get_token', 'home']);
  const type = async (text: string) => fireEvent.changeText(screen.getByLabelText('Ask a question'), text);
  await press('Choose chat avatar');
  await press('Use penguin');
  await type('First request');
  await press('Send');
  const posts = () =>
    calls()
      .filter(([op]) => op === 'post')
      .map(([, body]) => JSON.parse(body));
  expect(posts()[0].avatar).toBe('penguin');
  expect(posts()[0].conversation).toMatch(/^[a-f0-9-]{36}$/);
  await type('Only in the first chat');
  await press('New chat');
  expect(screen.queryByDisplayValue('Only in the first chat')).toBeNull();
  expect(screen.queryByText('First request')).toBeNull();
  await type('Second request');
  await press('Send');
  expect(posts()[1].conversation).not.toBe(posts()[0].conversation);
  await press('Open sidebar');
  expect(screen.queryByLabelText('Purchase orders')).toBeNull();
  await fireEvent.changeText(await screen.findByLabelText('Search chats'), 'dispute');
  expect(screen.queryByText('Earlier chat')).toBeNull();
  await press('Delivery dispute');
  await press('Open sidebar');
  await press('Earlier chat');
  expect(await screen.findByText('Legacy reply')).toBeTruthy();
  await act(async () => finish(response({site_id: 'org', rows: [{owner: 'me', body: 'Old response'}]})));
  expect(screen.queryByText('Old response')).toBeNull();
  await type('Follow up');
  await press('Send');
  expect(posts()[2].conversation).toBe('legacy');
  await type('Private draft');
  await press('Switch context');
  await press('East yard');
  expect(screen.queryByDisplayValue('Private draft')).toBeNull();
  await press('Chat tools');
  expect(screen.queryByText('Purchase orders')).toBeNull();
  await press('Team chat');
  await fireEvent.changeText(screen.getByLabelText('Message the team'), 'For the team');
  await press('Send');
  expect(posts()[3]).toMatchObject({workspace: 'p2', visibility: 'Team'});
  expect(posts()[3]).not.toHaveProperty('conversation');
  await press('Back to chat');
  await type('Different project');
  await press('Send');
  expect(posts()[4].workspace).toBe('p2');
  expect(posts()[4].conversation).not.toBe('legacy');
  spaces = [{...workspace, agent: false}];
  await press('More options');
  await press('Refresh');
  expect(screen.queryByLabelText('Ask a question')).toBeNull();
  expect(screen.queryByLabelText('New chat')).toBeNull();
  expect(screen.queryByLabelText('Switch context')).toBeNull();
  expect(screen.queryByText('Different project')).toBeNull();
  await press('Chat tools');
  expect(await screen.findByLabelText('Purchase orders')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1112D (docs/spec/clauses/23-mobile.md#mus-spec-23-1112d)
test('resident agents have a separate quota-bound drawer and isolated turns', async () => {
  let quota = {...workspace, resident_limit: 1, resident_remaining: 1};
  const employee = {
    id: 'r1',
    name: 'Delivery watch',
    avatar: 'bear',
    task: 'Check arrivals',
    paused: false,
    updated: 'today',
  };
  const home = () => response({site_id: 'org', user: 'me', name: 'Factory', workspaces: [quota]});
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.home')) return home();
    if (url.endsWith('.createResident')) {
      quota = {...quota, resident_remaining: 0, residents: [employee]};
      return home();
    }
    if (url.endsWith('.changeResident')) {
      const action = JSON.parse(String(init.body)).action;
      quota = {...quota, residents: action === 'delete' ? [] : [{...employee, paused: action === 'pause'}]};
      return home();
    }
    if (url.endsWith('.residentTurns') || url.endsWith('.residentSend'))
      return response({
        site_id: 'org',
        rows: [{owner: 'me', author: employee.name, body: 'Three expected today.'}],
      });
    return answer(url, init);
  });
  await launch();
  await login();
  await press('Open sidebar');
  expect(await screen.findByText('24/7 agents')).toBeTruthy();
  await press('Create agent');
  await fireEvent.changeText(screen.getByLabelText('Agent name'), employee.name);
  await fireEvent.changeText(screen.getByLabelText('Scheduled task'), employee.task);
  await fireEvent.changeText(screen.getByLabelText('Interval in hours'), '169');
  expect(screen.getByLabelText('Start agent').props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(screen.getByLabelText('Interval in hours'), '12');
  await press('Use bear');
  await press('Start agent');
  expect(JSON.parse(calls().find(([op]) => op === 'createResident')![1])).toEqual({
    workspace: 'p1',
    name: employee.name,
    task: employee.task,
    avatar: 'bear',
    interval: '12',
  });
  await press('Delivery watch');
  expect(await screen.findByText('Three expected today.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Ask a question'), 'Any changes?');
  await press('Send');
  expect(JSON.parse(calls().find(([op]) => op === 'residentSend')![1])).toEqual({
    workspace: 'p1',
    agent: 'r1',
    body: 'Any changes?',
    request_id: expect.any(String),
  });
  await press('Open sidebar');
  expect(screen.queryByLabelText('Create agent')).toBeNull();
  await press('Pause Delivery watch');
  await press('Resume Delivery watch');
  await press('Delete Delivery watch');
  await press('Confirm delete');
  expect(
    calls()
      .filter(([op]) => op === 'changeResident')
      .map(([, body]) => JSON.parse(body).action),
  ).toEqual(['pause', 'resume', 'delete']);
  expect(screen.queryByText('Three expected today.')).toBeNull();
  if (screen.queryByLabelText('Close menu')) await press('Close menu');
  quota = {...workspace, residents: [employee]};
  await accountMenu('Refresh');
  await press('Open sidebar');
  expect(screen.queryByText('24/7 agents')).toBeNull();
  expect(screen.queryByText('Delivery watch')).toBeNull();
});

// Spec: MUS-SPEC-23-1113B (docs/spec/clauses/23-mobile.md#mus-spec-23-1113b)
test('the signed-in employee corrects a rejected site field without losing the draft', async () => {
  spaces = [{...workspace, records: true, record_types: ['Unit Inspection']}];
  let ref = '',
    attempts = 0;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.discover')) return response({...grant, mcp: true});
    if (!url.endsWith('/api/v2/mcp')) return answer(url, init);
    const body = JSON.parse(String(init.body));
    const {method, args} = body.params.arguments;
    expect(args.workspace).toBe('p1');
    const reply = (row: object) =>
      new Response(
        JSON.stringify({id: body.id, result: {structuredContent: {result: {site_id: 'org', rows: [row]}}}}),
      );
    if (method.endsWith('.records')) return reply({name: 'UNIT-505', title: 'Inspect closer'});
    if (method.endsWith('.record'))
      return reply({
        title: 'UNIT-505',
        kind: 'record',
        updated: ref ? 'v2' : 'v1',
        columns: '["Field","Value"]',
        values: JSON.stringify([['Reference', ref]]),
        editor: JSON.stringify([
          {label: 'Repair photo', type: 'Data', key: 'photo', value: ref, limit: 120, options: []},
        ]),
      });
    expect(method).toBe('muster_enterprise.api.update_record');
    expect(args.base).toBe('v1');
    attempts++;
    const changes = JSON.parse(args.edits);
    if (changes.photo !== 'PIC-21') return reply({outcome: 'review', notice: 'Check the photo reference.'});
    ref = changes.photo;
    return reply({outcome: 'saved', notice: 'Changes saved.'});
  });
  await launch();
  await login();
  await tool('Records');
  await press('Inspect closer');
  await press('Edit details');
  await fireEvent.changeText(screen.getByLabelText('Repair photo'), '21');
  await press('Save changes');
  expect(await screen.findByText('Check the photo reference.')).toBeTruthy();
  expect(screen.getByLabelText('Repair photo').props.value).toBe('21');
  await fireEvent.changeText(screen.getByLabelText('Repair photo'), 'PIC-21');
  await press('Save changes');
  expect(await screen.findByText('PIC-21')).toBeTruthy();
  expect(attempts).toBe(2);
});

// Spec: MUS-SPEC-23-1113C (docs/spec/clauses/23-mobile.md#mus-spec-23-1113c)
test('the composer explains current access without changing permissions or losing text', async () => {
  await launch();
  await login();
  await fireEvent.changeText(await screen.findByLabelText('Ask a question'), 'Do not lose this draft');
  await press('Access');
  expect(await screen.findByText('Permissions')).toBeTruthy();
  expect(screen.getByLabelText('Full access').props.accessibilityState.disabled).toBe(true);
  await press('Read only');
  expect(screen.getByText('Read only')).toBeTruthy();
  await press('Access');
  expect(screen.queryByText('My connections')).toBeNull();
  await press('Close menu');
  await press('Chat tools');
  expect(await screen.findByLabelText('Purchase orders')).toBeTruthy();
  await press('Close menu');
  expect(screen.getByLabelText('Ask a question').props.value).toBe('Do not lose this draft');
});

const mockEmployeePicker = jest.fn();
jest.mock('../src/connection/pickers', () => ({
  pickAttachment: (source: string) => mockEmployeePicker(source),
}));
// Spec: MUS-SPEC-23-1115B (docs/spec/clauses/23-mobile.md#mus-spec-23-1115b)
test('the managed plus picker keeps files local until send and respects removal and cancellation', async () => {
  spaces = [{...workspace, files: true} as typeof workspace];
  let sent: Record<string, string> = {};
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.discover')) return response({...grant, mcp: true});
    if (!url.endsWith('/api/v2/mcp')) return answer(url, init);
    const rpc = JSON.parse(String(init.body));
    if (rpc.params.arguments.method.endsWith('.post')) sent = rpc.params.arguments.args;
    return new Response(
      JSON.stringify({id: rpc.id, result: {structuredContent: {result: {site_id: 'org', rows: []}}}}),
    );
  });
  mockEmployeePicker
    .mockResolvedValueOnce(null)
    .mockResolvedValue({name: 'doors.csv', bytes: new Uint8Array([52, 55])});
  await launch();
  await login();
  await press('Add files and more');
  await press('Camera');
  expect(mockEmployeePicker).toHaveBeenCalledWith('camera');
  await press('Add files and more');
  await press('File');
  await press('Remove doors.csv');
  expect(calls().some(([op]) => op === 'post')).toBe(false);
  await press('Add files and more');
  await press('File');
  expect(await screen.findByLabelText('Remove doors.csv')).toBeTruthy();
  await press('Access');
  await press('Read only');
  await fireEvent.changeText(screen.getByLabelText('Ask a question'), 'How many?');
  await press('Send');
  expect(sent.access_mode).toBe('read-only');
  expect(JSON.parse(sent.files!)).toEqual([{name: 'doors.csv', data: 'NDc='}]);
  expect(screen.queryByLabelText('Remove doors.csv')).toBeNull();
});

// Spec: MUS-SPEC-13-1118A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1118a)
test('managed navigation requires explicit grants', async () => {
  spaces = [{...workspace, memory_navigation: false, projects: true}];
  await launch();
  await login();
  await press('Chat tools');
  expect(screen.queryByLabelText('Memory')).toBeNull();
  await press('Projects');
  expect(await screen.findByText('Mill upgrades')).toBeTruthy();
  await press('Inspect valve');
  expect(await screen.findByText('Check inlet')).toBeTruthy();
  expect(screen.queryByLabelText('Working')).toBeNull();
  await tool('My notes');
  expect(await screen.findByText('Private reply')).toBeTruthy();
});

// Spec: MUS-SPEC-13-1119B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119b)
test('Mattermost preserves an unconfirmed reply and never retries it on refresh', async () => {
  const {Mattermost} = require('../src/enterprise/Mattermost');
  const rows = jest.fn(async (action, workspace, args) => {
    if (action === 'mattermost_send') throw new Error('offline');
    return args.channel ? [{id: 'post', root: 'parent', body: 'Hello', author: 'buyer', creation: '123'}] : [{id: 'channel', title: 'Purchasing'}];
  });
  await render(<Mattermost workspace="north" session={{rows}} />);
  await fireEvent.press(screen.getByText('Mattermost'));
  await fireEvent.press(await screen.findByText('#Purchasing'));
  await fireEvent.press(await screen.findByText('Open thread'));
  await screen.findByText('Hello');
  await fireEvent.changeText(screen.getByLabelText('Reply in thread'), 'Check inventory');
  const sends = () => rows.mock.calls.filter(([method]) => method === 'mattermost_send');
  expect(sends()).toHaveLength(0);
  await fireEvent.press(screen.getByText('Send reply'));
  await screen.findByText(/Send unconfirmed/);
  expect(sends()).toEqual([['mattermost_send', 'north', {channel: 'channel', root: 'parent', body: 'Check inventory', nonce: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/)}]]);
  await fireEvent.press(screen.getByText('Refresh Mattermost'));
  await screen.findByText('Hello');
  expect(screen.getByDisplayValue('Check inventory')).toBeTruthy();
  expect(sends()).toHaveLength(1);
});

// Spec: MUS-SPEC-13-1119D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119d)
test('Mattermost send that settles after a workspace or account switch never touches the next scope', async () => {
  const {Mattermost} = require('../src/enterprise/Mattermost');
  const pending: Array<{resolve: () => void; reject: (e: Error) => void}> = [];
  const reply = (label: string) => async (action: string, _workspace: string, args: {channel?: string}) => {
    if (action === 'mattermost_send') return new Promise((resolve, reject) => pending.push({resolve: () => resolve([]), reject}));
    return args.channel ? [{id: `${label}-post`, root: 'parent', body: `${label} hello`, author: 'buyer', creation: '123'}] : [{id: 'channel', title: `${label} desk`}];
  };
  const north = {rows: jest.fn(reply('North'))};
  const south = {rows: jest.fn(reply('South'))};
  const open = async (label: string, text: string) => {
    await fireEvent.press(await screen.findByText(`#${label} desk`));
    await act(async () => {});
    await fireEvent.press(await screen.findByText('Open thread'));
    await act(async () => {});
    await screen.findByText(`${label} hello`);
    await fireEvent.changeText(screen.getByLabelText('Reply in thread'), text);
  };
  for (const outcome of ['reject', 'resolve'] as const) {
    const view = await render(<Mattermost workspace="north" session={north} />);
    await fireEvent.press(screen.getByText('Mattermost'));
    await open('North', 'North secret');
    await fireEvent.press(screen.getByText('Send reply'));
    expect(pending).toHaveLength(1);
    await view.rerender(<Mattermost workspace={outcome === 'reject' ? 'south' : 'north'} session={south} />);
    expect(screen.queryByDisplayValue('North secret')).toBeNull();
    expect(screen.queryByText('North hello')).toBeNull();
    await open('South', 'South note');
    const late = pending.shift()!;
    await act(async () => outcome === 'reject' ? late.reject(new Error('revoked')) : late.resolve());
    expect(screen.getByDisplayValue('South note')).toBeTruthy();
    expect(screen.queryByText(/Send unconfirmed/)).toBeNull();
    expect(screen.queryByText('North hello')).toBeNull();
    expect(south.rows.mock.calls.filter(([method]) => method === 'mattermost_send')).toHaveLength(0);
    await act(async () => view.unmount());
  }
});

// Spec: MUS-SPEC-13-1119F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119f)
test('Mattermost keys one explicit send, keeps drafts per scope and pages older posts', async () => {
  const {Mattermost} = require('../src/enterprise/Mattermost');
  const pending: Array<{resolve: () => void; reject: (e: Error) => void}> = [];
  const rows = jest.fn(async (action: string, _workspace: string, args: {channel?: string; before?: string; nonce?: string}) => {
    if (action === 'mattermost_send') return new Promise((resolve, reject) => pending.push({resolve: () => resolve([]), reject}));
    if (!args.channel) return [{id: 'channel', title: 'Desk', unread: 3}, {id: 'other', title: 'Other', unread: 0}];
    if (args.before) return [{id: 'old', root: 'old', body: 'Older', author: 'peer', creation: '1'}];
    return Array.from({length: 30}, (_, n) => ({id: 'p' + n, root: 'p' + n, body: 'Post ' + n, author: 'peer', creation: String(100 + n)}));
  });
  const sends = () => rows.mock.calls.filter(([method]) => method === 'mattermost_send');
  const view = await render(<Mattermost workspace="a" session={{rows}} />);
  try {
    await fireEvent.press(screen.getByText('Mattermost'));
    expect(await screen.findByText('#Desk · 3 unread')).toBeTruthy();
    await fireEvent.press(screen.getByText('#Desk · 3 unread'));
    await screen.findByText('Post 0');
    await fireEvent.press(screen.getByText('Load older'));
    expect(await screen.findByText('Older')).toBeTruthy();
    expect(screen.getByText('Post 29')).toBeTruthy();
    expect(rows.mock.calls.at(-1)).toEqual(['mattermost_read', 'a', {channel: 'channel', root: '', before: 'p29'}]);
    await fireEvent.changeText(screen.getByLabelText('Message channel'), 'Ship it');
    await fireEvent.press(screen.getByText('Send message'));
    await fireEvent.press(screen.getByText('Send message'));
    expect(sends()).toHaveLength(1);
    const nonce = sends()[0][2].nonce;
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    await fireEvent.press(screen.getByText('All channels'));
    expect(screen.getByLabelText('Message channel')).toBeTruthy();
    await act(async () => pending.shift()!.reject(new Error('timeout')));
    expect(await screen.findByText(/Send unconfirmed/)).toBeTruthy();
    expect(screen.getByDisplayValue('Ship it')).toBeTruthy();
    await fireEvent.press(screen.getByText('Refresh Mattermost'));
    await screen.findByText('Post 0');
    expect(screen.getByDisplayValue('Ship it')).toBeTruthy();
    expect(sends()).toHaveLength(1);
    await fireEvent.press(screen.getByText('Send message'));
    expect(sends()).toHaveLength(2);
    expect(sends()[1][2].nonce).toBe(nonce);
    await view.rerender(<Mattermost workspace="b" session={{rows}} />);
    await view.rerender(<Mattermost workspace="a" session={{rows}} />);
    expect(screen.queryByDisplayValue('Ship it')).toBeNull();
    await act(async () => pending.shift()!.resolve());
    expect(screen.queryByText(/Send unconfirmed/)).toBeNull();
    await fireEvent.press(await screen.findByText('#Desk · 3 unread'));
    await screen.findByText('Post 0');
    await fireEvent.changeText(screen.getByLabelText('Message channel'), 'Fresh note');
    await fireEvent.press(screen.getByText('Send message'));
    expect(sends()).toHaveLength(3);
    expect(sends()[2][2].nonce).not.toBe(nonce);
    await act(async () => pending.shift()!.resolve());
  } finally {
    await act(async () => view.unmount());
  }
});

// Spec: MUS-SPEC-13-1118C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1118c)
test('managed project tasks open directly, page by 100 and prefill a team follow-up without sending', async () => {
  const {ProjectBoard, followUp} = require('../src/enterprise/ProjectBoard');
  const open = jest.fn();
  const follow = jest.fn();
  const task = {id: 'T1', title: 'Inspect valve', status: 'Open', priority: 'High', base: 'v1', editable: '0', evidence: 'Gauge photo'};
  await render(
    <ProjectBoard busy={false} change={jest.fn()} open={open} follow={follow}
      rows={[{id: 'P1', title: 'Mill upgrades', start: '0', next: '100'}, task]} />,
  );
  expect(screen.queryByText('Previous 100')).toBeNull();
  await press('Next 100');
  expect(open).toHaveBeenLastCalledWith({start: '100'});
  await press('Inspect valve');
  expect(screen.getByText('Gauge photo')).toBeTruthy();
  await press('Open task');
  expect(open).toHaveBeenLastCalledWith({task: 'T1'});
  await press('Follow up in team chat');
  expect(follow).toHaveBeenCalledWith('Follow-up on P1 task T1: ');
  expect(followUp({id: 'P1', title: 'Secret'}, {...task, title: 'Secret'})).not.toContain('Secret');
});

test('managed project direct task view returns to all tasks', async () => {
  const {ProjectBoard} = require('../src/enterprise/ProjectBoard');
  const open = jest.fn();
  const task = {id: 'T1', title: 'Inspect valve', status: 'Open', priority: 'High', base: 'v1', editable: '0', evidence: 'Gauge photo'};
  await render(
    <ProjectBoard busy={false} change={jest.fn()} open={open}
      rows={[{id: 'P1', title: 'Mill upgrades', start: '0', focus: 'T1'}, task]} />,
  );
  expect(screen.getByText('Gauge photo')).toBeTruthy();
  expect(screen.queryByText('Open task')).toBeNull();
  expect(screen.queryByText('Next 100')).toBeNull();
  await press('All tasks');
  expect(open).toHaveBeenLastCalledWith({});
});

test('managed project board shows empty and inaccessible task notices', async () => {
  const {ProjectBoard} = require('../src/enterprise/ProjectBoard');
  await render(
    <ProjectBoard busy={false} change={jest.fn()} open={jest.fn()}
      rows={[{id: 'P1', title: 'Mill upgrades', start: '0', notice: 'This task is no longer available to you.'}]} />,
  );
  expect(screen.getByText('No visible tasks yet.')).toBeTruthy();
  expect(screen.getByText('This task is no longer available to you.')).toBeTruthy();
});

// Spec: MUS-SPEC-13-1118B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1118b)
test('managed project board is hidden by default and writes only an editable task at its revision', async () => {
  await launch();
  await login();
  await press('Chat tools');
  expect(screen.queryByLabelText('Projects')).toBeNull();
  const {ProjectBoard} = require('../src/enterprise/ProjectBoard');
  const change = jest.fn();
  const task = {id: 'T1', title: 'Inspect valve', status: 'Open', base: 'v1', dependencies: '["T0"]'};
  await render(
    <ProjectBoard busy={false} change={change} rows={[
      {id: 'P1', title: 'Mill upgrades'},
      {...task, priority: 'High', priorities: '["High","Low"]', editable: '1', evidence: 'Inspected'},
      {...task, id: 'T2', title: 'Read only', priority: 'Low', priorities: '["High","Low"]', editable: '0'},
    ]} />,
  );
  await press('Read only');
  expect(screen.getByText('Priority · Low')).toBeTruthy();
  expect(screen.queryByLabelText('High')).toBeNull();
  await press('Inspect valve');
  expect(screen.getByText('Depends on T0')).toBeTruthy();
  expect(screen.getByText('Inspected')).toBeTruthy();
  await press('Low');
  expect(change).toHaveBeenCalledWith({task: 'T1', base: 'v1', priority: 'Low'});
});

// Spec: MUS-SPEC-23-1227A (docs/spec/clauses/23-mobile.md#mus-spec-23-1227a)
test('managed inbox shows permitted sender and origin, falls back without metadata and drops stale or revoked rows', async () => {
  spaces = [{...workspace, inbox: true}, {...workspace, id: 'p2', name: 'East yard', inbox: true}];
  const pending: Array<(reply: Response) => void> = [];
  let hold = false;
  const rows: Record<string, object[]> = {
    p1: [
      {id: 'i1', title: 'Check pump', source: 'ToDo', origin: 'Task assignment', sender: 'Mira\u202e Shah <mira@example.com>', creation: '2026-12-27 09:00:00', read: '0', secret: 'x'},
      {id: 'i2', title: 'Old server row', source: 'ToDo', creation: 'Today', read: '0'},
      {id: 'i3', title: 'Odd row', source: 'Notification Log', origin: 7, sender: {name: 'x'}, creation: 'Today', read: '1'},
    ],
    p2: [{id: 'j1', title: 'Yard notice', source: 'Notification Log', origin: 'Mention', sender: 'Arun', creation: 'Today', read: '0'}],
  };
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (!url.includes('muster_enterprise.api.') || !init.body || !url.endsWith('.inbox')) return answer(url, init);
    const args = JSON.parse(String(init.body));
    const reply = response({site_id: 'org', rows: rows[args.workspace] || []});
    if (hold && args.workspace === 'p1') return new Promise<Response>((resolve) => pending.push(resolve));
    return reply;
  });
  await launch();
  await login();
  await tool('Inbox');
  expect(await screen.findByText('Check pump')).toBeTruthy();
  expect(screen.getByText(/^Task assignment · From Mira Shah · 2026-12-27 09:00$/)).toBeTruthy();
  expect(screen.queryByText(/mira@example\.com|\u202e/)).toBeNull();
  expect(screen.getByText(/^Assignment · Today$/)).toBeTruthy();
  expect(screen.getByText(/^Notification · Today$/)).toBeTruthy();
  hold = true;
  rows.p1 = [{...rows.p1[0], id: 'late', title: 'Late p1 row', sender: 'Late Sender'}];
  await accountMenu('Refresh');
  await press('Switch context');
  await press('East yard');
  await tool('Inbox');
  expect(await screen.findByText('Yard notice')).toBeTruthy();
  expect(screen.getByText(/^Mention · From Arun · Today$/)).toBeTruthy();
  expect(pending.length).toBeGreaterThan(0);
  await act(async () => pending.splice(0).forEach((resolve) => resolve(response({site_id: 'org', rows: rows.p1}))));
  expect(screen.queryByText('Late p1 row')).toBeNull();
  expect(screen.queryByText(/Late Sender|Mira Shah/)).toBeNull();
  spaces = [{...workspace, id: 'p2', name: 'East yard', inbox: false}];
  await accountMenu('Refresh');
  await waitFor(() => expect(screen.queryByText(/From Arun/)).toBeNull());
  expect(screen.queryByText('Yard notice')).toBeNull();
  await press('Chat tools');
  expect(screen.queryByLabelText('Inbox')).toBeNull();
});

// Spec: MUS-SPEC-23-1178A (docs/spec/clauses/23-mobile.md#mus-spec-23-1178a)
test('work QR previews the site and waits for employee OAuth', async () => {
  await launch();
  await press(signIn);
  await press('Scan work QR code');
  for (const data of ['muster://pair?code=private', 'muster://work?site=http://bad.example', 'muster://work?site=https://example.test/path', 'muster://work?site=https://user@host.test']) {
    await fireEvent(screen.getByTestId('work-camera'),'barcodeScanned',{data});
    expect(screen.getByLabelText('Work site address').props.value).toBe('');
    await press('Scan work QR code');
  }
  await fireEvent(screen.getByTestId('work-camera'), 'barcodeScanned', {data:'muster://work?site=https%3A%2F%2Ffactory.example'});
  expect(screen.getByLabelText('Work site address').props.value).toBe('https://factory.example');
  expect(mockBrowser).not.toHaveBeenCalled();
  await press('Continue in browser');
  expect(mockBrowser.mock.calls[0][0]).toMatch(/^https:\/\/factory\.example\//);
});

// Spec: MUS-SPEC-23-1182A (docs/spec/clauses/23-mobile.md#mus-spec-23-1182a)
test('a second Gmail search selects only that mailbox and disconnects its exact grant',async()=>{
  spaces=[{...workspace,gmail:true}];
  let linked=true;
  mockFetch.mockImplementation(async(url:string,init:RequestInit)=>{
    if(url.endsWith('.connections'))return response({site_id:'org',rows:[
      {service:'gmail',connected:'yes',address:'work@example.org',account:'one'},
      ...(linked?[{service:'gmail',connected:'yes',address:'other@example.org',account:'two'}]:[]),
      {service:'gmail',connected:'no',account:'new'}]});
    if(url.endsWith('.search'))return response({site_id:'org',rows:[]});
    if(url.endsWith('.disconnect')){linked=false;return response({site_id:'org',revoked:true});}
    return answer(url,init);
  });
  await launch();await login();await tool('My connections');
  await fireEvent.changeText(await screen.findByLabelText('Search Gmail · other@example.org'),'invoice');
  await press('Search in Gmail · other@example.org');
  expect(JSON.parse(calls().find(([op])=>op==='search')![1])).toEqual({workspace:'p1',service:'gmail',account:'two',query:'invoice'});
  await press('Disconnect Gmail · other@example.org');
  expect(JSON.parse(calls().find(([op])=>op==='disconnect')![1]).account).toBe('two');
  expect(await screen.findByLabelText('Disconnect Gmail · work@example.org')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1338A (docs/spec/clauses/23-mobile.md#mus-spec-23-1338a)
test('a managed inbox reply opens its private agent chat, and only a valid agent reply links', async () => {
  const thread = '4c1b7a1e-9d2f-4a8b-8c3d-2e5f6a7b8c9d';
  spaces = [{...workspace, inbox: true}, {...workspace, id: 'p2', name: 'East yard', inbox: true, agent: false}];
  const inbox = [
    {id: 'a1', title: 'Ravi', detail: 'Three deliveries are late.', source: 'Agent', origin: 'Agent reply', sender: 'Ravi', creation: '2027-01-02 09:00:00', read: '0', conversation: thread},
    {id: 'a2', title: 'Task assignment summary', source: 'Agent', origin: 'Task assignment summary', sender: 'Ravi', creation: '2027-01-02 08:00:00', read: '0'},
    {id: 'a3', title: 'Pump check', source: 'Agent', origin: 'Agent reply', creation: '2027-01-02 07:00:00', read: '0', record_type: 'Task', record_id: 'T1', conversation: thread},
    {id: 'a4', title: 'Forged link', source: 'Agent', origin: 'Agent reply', creation: '2027-01-02 06:00:00', read: '0', conversation: '../chats'},
    {id: 'a5', title: 'Assigned task', source: 'ToDo', creation: '2027-01-02 05:00:00', read: '0', conversation: thread},
  ];
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('.inbox')) return response({site_id: 'org', rows: inbox});
    if (url.endsWith('.messages') && JSON.parse(String(init.body)).conversation === thread)
      return response({site_id: 'org', rows: [{owner: 'me', author: 'Ravi', body: 'Three deliveries are late. Shall I chase them?'}]});
    return answer(url, init);
  });
  await launch();
  await login();
  await tool('Inbox');
  expect(await screen.findByText('Three deliveries are late.')).toBeTruthy();
  expect(screen.getByText('Task assignment summary')).toBeTruthy();
  expect(screen.getAllByLabelText('Open chat')).toHaveLength(1);
  await press('Open chat');
  expect(await screen.findByText('Three deliveries are late. Shall I chase them?')).toBeTruthy();
  expect(JSON.parse(calls().filter(([op]) => op === 'messages').at(-1)![1])).toEqual({
    workspace: 'p1',
    visibility: 'Agent',
    conversation: thread,
  });
  expect(calls().filter(([op]) => op === 'post')).toHaveLength(0);
  await press('Switch context');
  await press('East yard');
  await tool('Inbox');
  expect(await screen.findByText('Three deliveries are late.')).toBeTruthy();
  expect(screen.queryByLabelText('Open chat')).toBeNull();
});

// Spec: MUS-SPEC-23-1338B (docs/spec/clauses/23-mobile.md#mus-spec-23-1338b)
test('managed agent chat shows the daily model budget the site returns, and only in agent chat', async () => {
  const budgets: unknown[] = [
    {used: 85, limit: 100, day: '2027-01-02'},
    {used: 120, limit: 100, day: '2027-01-02'},
    {used: 50, limit: 100, day: '2027-01-02'},
    {used: 90, limit: 0, day: '2027-01-02'},
  ];
  let next: unknown;
  mockFetch.mockImplementation(async (url: string, init: RequestInit) => {
    const op = url.split('.').pop();
    if (op === 'post' || op === 'messages') {
      const args = JSON.parse(String(init.body));
      if (args.visibility === 'Agent') {
        if (op === 'post') next = budgets.shift();
        return response({site_id: 'org', rows: [{owner: 'me', body: args.body || 'Earlier'}, {owner: 'me', author: 'Ravi', body: 'Done'}], budget: next});
      }
      return response({site_id: 'org', rows: [{owner: 'me', body: 'Team reply'}], budget: {used: 99, limit: 100, day: '2027-01-02'}});
    }
    return answer(url, init);
  });
  await launch();
  await login();
  const send = async (text: string) => {
    await fireEvent.changeText(await screen.findByLabelText('Ask a question'), text);
    await press('Send');
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
  };
  await send('How many orders?');
  expect(await screen.findByText(/^85% of your daily model budget used in Mill\. 15 units left\. Larger requests may need more\.$/)).toBeTruthy();
  await send('And suppliers?');
  expect(await screen.findByText(/^100% of your daily model budget used in Mill\. Wait for the daily reset or ask your administrator for more\.$/)).toBeTruthy();
  await send('Anything else?');
  await waitFor(() => expect(screen.queryByText(/daily model budget/)).toBeNull());
  await send('Last one');
  await waitFor(() => expect(screen.queryByText(/daily model budget/)).toBeNull());
  await tool('Team chat');
  expect(await screen.findByText('Team reply')).toBeTruthy();
  expect(screen.queryByText(/daily model budget/)).toBeNull();
});

// Spec: MUS-SPEC-23-1338C (docs/spec/clauses/23-mobile.md#mus-spec-23-1338c)
test('a 24/7 agent card shows its interval and next check in minutes, and falls back without them', async () => {
  const agent = {id: 'r1', name: 'Delivery watch', avatar: 'bear', task: 'Check arrivals', paused: false, updated: 'today'};
  spaces = [{
    ...workspace,
    resident_limit: 3,
    resident_remaining: 0,
    residents: [
      {...agent, interval: '12', next_check: '2027-01-02 13:03:04.561121'},
      {...agent, id: 'r2', name: 'Invoice watch', interval: '999', next_check: 'None'},
      {...agent, id: 'r3', name: 'Stock watch', paused: true, interval: '6', next_check: '2027-01-02 14:00:00'},
    ],
  }];
  await launch();
  await login();
  await press('Open sidebar');
  expect(await screen.findByText('Every 12 h · next check 2027-01-02 13:03')).toBeTruthy();
  expect(screen.queryByText(/561121|13:03:04/)).toBeNull();
  expect(screen.getByText('Scheduled')).toBeTruthy();
  expect(screen.queryByText(/999/)).toBeNull();
  expect(screen.getByText('Paused')).toBeTruthy();
});
