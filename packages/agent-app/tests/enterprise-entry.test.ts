import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ManagedSession, siteOrigin, needsEntry, type Transport } from '../src/main/enterprise/session.ts';

function fixture() {
  let logout = false,
    hold = false,
    release = () => {};
  const pending = new Promise<void>((resolve) => (release = resolve));
  let challenge = '',
    calls = 0;
  const send: Transport = async (url, init) => {
    calls++;
    const method = new URL(url).pathname.split('.').at(-1);
    if (method === 'discover')
      return { message: { version: 1, client_id: 'test-client', site_id: 'site-001', name: 'North' } };
    if (method === 'get_token') {
      const v = new URLSearchParams(String(init.body));
      assert.equal(createHash('sha256').update(v.get('code_verifier')!).digest('base64url'), challenge);
      assert.equal(v.get('code'), 'local-code');
      return { access_token: 'fixture-access' };
    }
    if (method === 'revoke_token') return {};
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer fixture-access');
    if (hold) await pending;
    if (logout) throw new Error('expired');
    return {
      message: { site_id: 'site-001', user: 'buyer', workspaces: [{ id: 'one', name: 'Purchasing' }] },
    };
  };
  const session = new ManagedSession(send);
  async function start() {
    const begin = await session.begin('north.example');
    const url = new URL(begin.url);
    assert.equal(url.origin, 'https://north.example');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    challenge = url.searchParams.get('code_challenge')!;
    return url.searchParams.get('state')!;
  }
  return {
    session,
    start,
    calls: () => calls,
    pause() {
      hold = true;
    },
    expire() {
      logout = true;
    },
    release,
  };
}

// Spec: MUS-SPEC-13-1099A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099a)
test('a managed site accepts only a compatible public client and authenticates its owner', async () => {
  const f = fixture();
  const state = await f.start();
  await assert.rejects(f.session.finish('incorrect', 'anything'));
  const data = await f.session.finish(state, 'local-code');
  assert.equal(data.user, 'buyer');
  assert.doesNotMatch(JSON.stringify(data), /fixture-access/);
  await assert.rejects(f.session.finish(state, 'local-code'));
  const absent = new ManagedSession(async () => ({ message: { version: 2 } }));
  await assert.rejects(absent.begin('north.example'));
});

// Spec: MUS-SPEC-13-1100A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1100a)
test('first launch offers individual work without contacting a company', () => {
  const f = fixture();
  assert.equal(needsEntry(null, false), true);
  assert.equal(needsEntry(null, true), false);
  assert.equal(needsEntry('individual', false), false);
  assert.equal(needsEntry('enterprise', true), true);
  f.session.clear();
  assert.equal(f.calls(), 0);
});

// Spec: MUS-SPEC-13-1100B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1100b)
test('switching organisations clears the previous session and denies stale data', async () => {
  for (const x of [
    'http://unknown.example',
    'https://u:p@erp.example',
    'file:///etc',
    'https://erp.example/path',
    'https://erp.example?x=1',
    'https://example.org#test',
  ])
    assert.throws(() => siteOrigin(x));
  const f = fixture();
  await f.session.finish(await f.start(), 'local-code');
  f.pause();
  const pending = f.session.call('home');
  f.session.clear();
  f.release();
  await assert.rejects(pending);
  await assert.rejects(f.session.call('home'));
  const g = fixture();
  await g.session.finish(await g.start(), 'local-code');
  g.expire();
  await assert.rejects(g.session.call('home'));
});

// Spec: MUS-SPEC-13-1099B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099b)
test('site membership limits private conversations, shared work and order reads', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(
    new URL('../../../integrations/frappe/muster_enterprise/tests/access.py', import.meta.url)
  );
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', script, 'Access.test_workspace']);
});

// Spec: MUS-SPEC-13-1100C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1100c)
test('an established profile can open a separate organisation window from File', async () => {
  const { buildMenuTemplate } = await import('../src/main/menu.ts');
  let count = 0;
  const noop = () => {};
  const items = buildMenuTemplate({
    isMac: true,
    isPackaged: true,
    helpAvailable: false,
    send: noop,
    addFolder: noop,
    stopRun: noop,
    openHelp: noop,
    toggleDevTools: noop,
    openOrganisation: () => count++,
  });
  const file = items.find((i) => i.label === 'File')!;
  assert.ok(Array.isArray(file.submenu));
  const action = file.submenu.find((item) => item.label === 'Open Organisation…');
  assert.ok(action?.click);
  (action.click as () => void)();
  assert.equal(count, 1);
});

// Spec: MUS-SPEC-13-1099C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099c)
test('company content requires OAuth even when a browser session is present', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(
    new URL('../../../integrations/frappe/muster_enterprise/tests/access.py', import.meta.url)
  );
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', script, 'Access.test_oauth']);
});

// Spec: MUS-SPEC-13-1099D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1099d)
test('personal restrictions only narrow group access and requests stay inside one tenant', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/tenant.py', import.meta.url)),
  ]);
});

// Spec: MUS-SPEC-13-1101A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1101a)
test('independent reviewers publish a specific revision and recall suppresses withdrawn lessons', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(
      new URL('../../../integrations/frappe/muster_enterprise/tests/learning.py', import.meta.url)
    ),
  ]);
});

// Spec: MUS-SPEC-13-1102A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1102a)
test('mail and drive connections require personal consent and reject a changed account or policy', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(
      new URL('../../../integrations/frappe/muster_enterprise/tests/google_access.py', import.meta.url)
    ),
  ]);
});

// Spec: MUS-SPEC-13-1105A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1105a)
test('a scheduled order check delivers once and stops when access changes', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(
      new URL('../../../integrations/frappe/muster_enterprise/tests/routines.py', import.meta.url)
    ),
  ]);
});

// Spec: MUS-SPEC-13-1107C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1107c)
test('live records require project access and unambiguous instructions', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(
      new URL('../../../integrations/frappe/muster_enterprise/tests/records.py', import.meta.url)
    ),
  ]);
});

// Spec: MUS-SPEC-13-1107A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1107a)
test('a managed document opens from a reply and rejects unknown formats and responses from another tenant', async () => {
  let wrongSite = false;
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'north', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'secret' };
    if (url.endsWith('.home'))
      return {
        message: {
          site_id: 'north',
          user: 'buyer',
          workspaces: [{ id: 'a', name: 'Purchasing', orders: true, documents: true }],
        },
      };
    if (url.endsWith('.post'))
      return {
        message: {
          site_id: 'north',
          rows: [
            {
              body: 'Draft',
              owner: 'buyer',
              author: 'Mira',
              document_id: 'doc1',
              document_format: 'xlsx',
              document_title: 'Handover',
            },
          ],
        },
      };
    assert.deepEqual(JSON.parse(String(init.body)), { workspace: 'a', document: 'doc1', format: 'preview' });
    return {
      message: {
        site_id: wrongSite ? 'south' : 'north',
        rows: [{ kind: 'handover', title: 'Handover', columns: '["Item"]', values: '[["Kit"]]' }],
      },
    };
  });
  const start = await session.begin('north.example');
  const home = await session.finish(new URL(start.url).searchParams.get('state')!, 'code');
  assert.equal(home.workspaces[0].documents, true);
  const reply = await session.call('post', {
    workspace: 'a',
    visibility: 'Agent',
    body: 'Prepare a handover',
  });
  const request = { workspace: 'a', document: reply.rows[0].document_id, format: 'preview' };
  assert.equal((await session.call('document', request)).rows[0].values, '[["Kit"]]');
  await assert.rejects(session.call('document', { ...request, format: 'html' }));
  wrongSite = true;
  await assert.rejects(session.call('document', request));
});

// Spec: MUS-SPEC-13-1110A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1110a)
test('design files and code search use the signed-in grant and the exact assigned resource', async () => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
    '-B',
    fileURLToPath(
      new URL('../../../integrations/frappe/muster_enterprise/tests/providers.py', import.meta.url)
    ),
  ]);
});

// Spec: MUS-SPEC-13-1110C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1110c)
test('a private cell note uses the current document and never sends an owner override', async () => {
  const session = new ManagedSession(async (url, init) => {
    if (url.endsWith('.discover')) return { message: { version: 1, site_id: 'a', client_id: 'desktop' } };
    if (url.endsWith('.get_token')) return { access_token: 'fixture' };
    if (url.endsWith('.home'))
      return {
        message: {
          site_id: 'a',
          user: 'buyer',
          workspaces: [{ id: 'w', name: 'Team', orders: true, documents: true, annotations: true }],
        },
      };
    const data = JSON.parse(String(init.body));
    assert.deepEqual(data, {
      workspace: 'w',
      document: 'd',
      anchor: 'Cell A5',
      format: 'xlsx',
      body: 'Check units',
    });
    return { message: { site_id: 'a', rows: [{ id: 'n', ...data, privateField: 'hidden' }] } };
  });
  const start = await session.begin('example.org');
  const home = await session.finish(new URL(start.url).searchParams.get('state')!, 'test');
  assert.ok(home.workspaces[0].annotations);
  const args = {
    workspace: 'w',
    document: 'd',
    anchor: 'Cell A5',
    format: 'xlsx',
    body: 'Check units',
    owner: 'someone-else',
  };
  const answer = await session.call('annotate', args);
  assert.equal(answer.rows[0].body, 'Check units');
  assert.equal(answer.rows[0].privateField, undefined);
  await assert.rejects(session.call('annotate', { ...args, body: 'x'.repeat(1001) }));
});

// Spec: MUS-SPEC-13-1111A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1111a)
test('a plan requires permitted PDF bytes and a measured valid footprint', async()=>{
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  execFileSync(process.platform==='win32'?'python':'python3',['-B',fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/drawings.py',import.meta.url))]);
});

// Spec: MUS-SPEC-13-1111B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1111b)
test('a private draft editor sends revisions without taking ownership from the client',async()=>{
  let n=0;
  const session=new ManagedSession(async(url,init)=>{
    if(url.endsWith('.discover'))return {message:{version:1,site_id:'a',client_id:'desktop'}};
    if(url.endsWith('.get_token'))return {access_token:'fixture'};
    if(url.endsWith('.home'))return {message:{site_id:'a',user:'buyer',workspaces:[{id:'w',name:'Site',drafts:true}]}};
    const data=JSON.parse(String(init.body));
    assert.equal(data.owner,undefined);
    if(n++)assert.equal(data.base,'v1');
    return {message:{site_id:'a',rows:[{...data,id:'D',base:'v'+n}]}};
  });
  const start=await session.begin('site.example');
  const home=await session.finish(new URL(start.url).searchParams.get('state')!,'test');
  assert.equal(home.workspaces[0].drafts,true);
  const params={workspace:'w',kind:'letter',title:'Delivery',body:'a'.repeat(25000),owner:'another'};
  const [saved]=(await session.call('saveDraft',params)).rows;
  assert.equal(saved.body.length,25000);
  assert.equal((await session.call('saveDraft',{...params,draft:saved.id,base:saved.base})).rows[0].base,'v2');
  await assert.rejects(session.call('saveDraft',{...params,body:'a'.repeat(50001)}));
});

// Spec: MUS-SPEC-13-1111C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1111c)
test('employee inbox drops revoked records and sends no message contents with wake events',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {fileURLToPath}=await import('node:url');
  execFileSync(process.platform==='win32'?'python':'python3',['-B',fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/inbox.py',import.meta.url))]);
});
