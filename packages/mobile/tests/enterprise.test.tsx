import {createHash} from 'node:crypto';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import {Text} from 'react-native';
import {SettingsScreen} from '../src/screens/SettingsScreen';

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
  agent_avatar: 'spark',
  agent_description: '',
  annotations: false,
  model: 'Office model',
  learning: true,
  reviewer: true,
  gmail: false,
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
  await render(
    <SettingsScreen computers={[]} onPair={jest.fn()} onUnpair={jest.fn()} onOrganisation={open} />,
  );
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
        url.startsWith('https://factory.example/') &&
        init.credentials === 'omit' &&
        init.redirect === 'error',
    ),
  ).toBe(true);
  expect(JSON.stringify([...mockStore])).not.toContain('secret');
});

// Spec: MUS-SPEC-23-1100C (docs/spec/clauses/23-mobile.md#mus-spec-23-1100c)
test('assigned workspaces isolate private notes, team chat, orders, agent and approved memory', async () => {
  await launch();
  await login();
  await press('Mill');
  expect(await screen.findByText('Team reply')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Message the team'), 'Draft');
  await press('My notes');
  expect(screen.queryByDisplayValue('Draft')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('Write a private note'), 'Only mine');
  await press('Save note');
  expect(await screen.findByText('Only mine')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'post')![1])).toMatchObject({
    workspace: 'p1',
    visibility: 'Private',
    body: 'Only mine',
  });
  await press('Purchase orders');
  expect(await screen.findByText('PO-1')).toBeTruthy();
  await press('PO-1');
  expect(await screen.findByText('INR 1600')).toBeTruthy();
  expect(JSON.parse(calls().find(([op]) => op === 'order')![1])).toEqual({workspace: 'p1', order: 'PO-1'});
  await press('Back to orders');
  expect(screen.queryByText('Warehouse')).toBeNull();
  await press('Ravi');
  expect(await screen.findByText('Agent reply')).toBeTruthy();
  expect(screen.getByText('Office model')).toBeTruthy();
  spaces = [{...workspace, model: ''}];
  await press('Refresh');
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
  await press('Memory');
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
  await press('Mill');
  expect(await screen.findByText('Team reply')).toBeTruthy();
  spaces = [];
  await press('Refresh');
  expect(await screen.findByText('No workspaces assigned')).toBeTruthy();
  expect(screen.queryByText('Team reply')).toBeNull();
  spaces = [workspace];
  mockFetch.mockRejectedValueOnce(new Error('offline'));
  await press('Refresh');
  await press('Reconnect');
  let finish!: (r: Response) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await press('Mill');
  await press('Sign out');
  await waitFor(() => expect(calls().filter(([op]) => op === 'revoke_token')).toHaveLength(2));
  spaces = [{...workspace, team: false, orders: false}];
  await login('second.example');
  await press('Mill');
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
  await press('Preferences');
  await press('Compact spacing');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(true);
  expect(mockFetch).toHaveBeenCalledTimes(count);
  await press('Sign out');
  await login('second.example');
  await press('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(false);
  await press('Sign out');
  account = 'other';
  await login();
  await press('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(false);
  await press('Sign out');
  account = 'me';
  await login();
  await press('Preferences');
  expect(screen.getByLabelText('Compact spacing').props.accessibilityState.checked).toBe(true);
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
  await press('Mill');
  await press('My connections');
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
  await press('Team chat');
  expect(screen.queryByText('Private receipt')).toBeNull();
  expect(calls().some(([op]) => op === 'post')).toBe(false);
  await press('My connections');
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
  await press('Refresh');
  expect(screen.queryByLabelText('My connections')).toBeNull();
  await act(async () =>
    finish(response({site_id: 'org', rows: [{title: 'Late file', detail: '', url: ''}]})),
  );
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
  await press('Mill');
  await press('Ravi');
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
  await press('Records');
  await press('Mill project');
  expect(await screen.findByText('Project details')).toBeTruthy();
  await press('Purchase orders');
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
  await press('Refresh');
  expect(screen.queryByText('Handover for Mill')).toBeNull();
  expect(screen.queryByLabelText('Records')).toBeNull();
  spaces = [{...workspace, documents: true}];
  await press('Refresh');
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
  await press('Mill');
  await press('My connections');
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
  await press('Refresh');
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
  await press('Refresh');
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
  await press('Mill');
  await press('Ravi');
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
  await press('Refresh');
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
  const listen = jest.spyOn(ReactNative.AppState, 'addEventListener').mockImplementation(((
    _event: string,
    handler: (state: string) => void,
  ) => {
    events.add(handler);
    return {remove: () => events.delete(handler)};
  }) as never);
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
  await press('Mill');
  await press('Inbox');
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
  await press('Drafts');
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
  await press('Records');
  await press('Mill project');
  await press('Open Plan.pdf');
  expect(mockPreview).toHaveBeenCalledTimes(1);
  await press('Close preview');
  expect(mockDelete).toHaveBeenLastCalledWith(mockPreview.mock.calls[0]![0]);
  spaces = [workspace];
  await press('Refresh');
  expect(screen.queryByLabelText('Drafts')).toBeNull();
  expect(screen.queryByLabelText('Inbox')).toBeNull();
  expect(calls().some(([op]) => op === 'post')).toBe(false);
  listen.mockRestore();
});
