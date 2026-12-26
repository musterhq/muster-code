import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react-native';
import {Linking,StyleSheet} from 'react-native';
import * as ReactNative from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {palettes} from '../src/theme';
import {PairScreen} from '../src/screens/PairScreen';
import {WorkspaceList,WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import {createPairingStore,memorySecureStore} from '../src/connection/store';
import * as client from '../src/hostedClient';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 inspectInvite:jest.fn(async()=>({role:'member',project:'Finance',expiresAt:'x'})),acceptInvite:jest.fn(),sessionOrigin:jest.fn(async()=>null),
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),decideWorkspaceReview:jest.fn(),createWorkspaceRequest:jest.fn(),workspaceFiles:jest.fn(),hostedFileLink:jest.fn(),
}));
const api=client as jest.Mocked<typeof client>;
const review=(over={})=>({stage:1,stages:2,kind:'review' as const,approver:'You',freshness:'r1',feedback:undefined,lastDecision:undefined,...over});
const ticket={id:'t1',title:'Resolve a supplier invoice',state:'review' as const,revision:3,updatedAt:'2026-12-20T10:00:00Z'};
const finance={id:'p1',name:'Finance',role:'editor' as const,waiting:1}, people={id:'p2',name:'People',role:'viewer' as const,waiting:0};
beforeEach(()=>{
 jest.clearAllMocks();
 api.workspaces.mockResolvedValue([finance,people]);
 api.workspaceTickets.mockResolvedValue([ticket,{id:'t2',title:'Check travel receipts',state:'running',revision:1,updatedAt:'2026-12-20T09:00:00Z'}]);
 api.workspaceReview.mockResolvedValue({review:review(),evidence:{summary:['Checked 3 records'],files:[{path:'invoice-check.xlsx',status:'added'}],tests:0}});
 api.decideWorkspaceReview.mockResolvedValue(undefined);
 api.workspaceFiles.mockResolvedValue([]);
});

// Spec: MUS-SPEC-23-1078A (docs/spec/clauses/23-mobile.md#mus-spec-23-1078a)
test('first-run separates a team workspace invitation from pairing a computer',async()=>{
 const open=jest.spyOn(Linking,'openURL').mockResolvedValue(undefined as never);
 await render(<PairScreen pairWith={jest.fn()} store={createPairingStore(memorySecureStore())}/>);
 const team=screen.getByRole('tab',{name:'Team workspace'}),computer=screen.getByRole('tab',{name:'My computer'});
 expect(computer.props.accessibilityState.selected).toBe(true);
 expect(screen.getByPlaceholderText('Pairing link')).toBeTruthy();
 await fireEvent.press(team);
 expect(screen.queryByPlaceholderText('Pairing link')).toBeNull();
 expect(screen.getByText(/Your team gave you an invitation/)).toBeTruthy();
 await fireEvent.changeText(screen.getByLabelText('Invitation link or server address'),'https://team.example.com/invite/abcdefghij1234');
 await fireEvent.press(screen.getByRole('button',{name:'Accept invitation'}));
 expect(await screen.findByLabelText('Choose a password')).toBeTruthy();
 expect(open).not.toHaveBeenCalled();
 await fireEvent.press(screen.getByRole('button',{name:'Back'}));
 await fireEvent.changeText(screen.getByLabelText('Invitation link or server address'),'http://team.example.com');
 expect(screen.getByRole('button',{name:'Accept invitation'}).props.accessibilityState.disabled).toBe(true);
 await fireEvent.press(computer);
 expect(screen.getByPlaceholderText('Pairing link')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1078B (docs/spec/clauses/23-mobile.md#mus-spec-23-1078b)
test('workspaces list what needs me and no runs screen',async()=>{
 const opened=jest.fn();
 await render(<WorkspaceList onOpen={opened}/>);
 expect(await screen.findByLabelText('Finance, 1 waiting for you')).toBeTruthy();
 expect(screen.getByLabelText('People')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Finance, 1 waiting for you'));
 expect(opened).toHaveBeenCalledWith('p1');
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText("Needs your decision \u00b7 1")).toBeTruthy();
 expect(screen.getByText('Check travel receipts')).toBeTruthy();
 expect(screen.queryByText(/Runs/)).toBeNull();
 await fireEvent.press(screen.getByLabelText('Open Resolve a supplier invoice'));
 for(const label of ['Progress','Evidence','Review'])expect(await screen.findByText(label)).toBeTruthy();
 expect(screen.getByText('invoice-check.xlsx')).toBeTruthy();
 await fireEvent.changeText(screen.getByLabelText('Describe the result you want'),'Summarise this month’s refunds');
 await fireEvent.press(screen.getByRole('button',{name:'Send request'}));
 await waitFor(()=>expect(api.createWorkspaceRequest).toHaveBeenCalledWith('p1','Summarise this month’s refunds'));
});

// Spec: MUS-SPEC-23-1078C (docs/spec/clauses/23-mobile.md#mus-spec-23-1078c)
test('a hosted approval is current, confirmed once and honest when offline or read-only',async()=>{
 const first=await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open Resolve a supplier invoice'));
 expect(screen.getByRole('button',{name:'Request changes'}).props.accessibilityState.disabled).toBe(true);
 await fireEvent.press(await screen.findByRole('button',{name:'Approve'}));
 await fireEvent.press(await screen.findByRole('button',{name:'Confirm approval'}));
 expect(screen.queryByRole('button',{name:'Confirm approval'})).toBeNull();
 await waitFor(()=>expect(api.decideWorkspaceReview).toHaveBeenCalledTimes(1));
 expect(api.decideWorkspaceReview).toHaveBeenCalledWith('p1','t1',{decision:'approve',note:'',freshness:'r1'});
 // The review moved on before the second person pressed: refuse and reload.
 api.decideWorkspaceReview.mockRejectedValueOnce(Object.assign(new Error('changed'),{code:'stale'}));
 await fireEvent.press(screen.getByLabelText('Open Resolve a supplier invoice'));
 await fireEvent.press(screen.getByLabelText('Open Resolve a supplier invoice'));
 await fireEvent.changeText(await screen.findByLabelText('Review note'),'Please hold the missing four');
 await fireEvent.press(screen.getByRole('button',{name:'Request changes'}));
 expect(await screen.findByText(/This review changed/)).toBeTruthy();
 expect(api.workspaceReview.mock.calls.length).toBeGreaterThan(1);
 // Read-only role: reason, no buttons.
 await first.unmount();
 const readOnly=await render(<WorkspaceScreen projectId="p2"/>);
 await fireEvent.press(await screen.findByLabelText('Open Resolve a supplier invoice'));
 expect(await screen.findByText(/only an editor can decide/)).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Approve'})).toBeNull();
 await readOnly.unmount();
 // Offline: reason, no approve.
 api.workspaceTickets.mockRejectedValueOnce(new Error('offline'));
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText(/You’re offline/)).toBeTruthy();
});


const deny=()=>Object.assign(new Error('forbidden'),{status:403,code:'auth'});
const view=(role:'owner'|'editor'|'viewer')=>({id:'p1',name:'Finance',role,waiting:1});

// Spec: MUS-SPEC-23-1078E (docs/spec/clauses/23-mobile.md#mus-spec-23-1078e)
test('composer and review fail closed while the role is missing, read-only or revoked',async()=>{
 // Role still loading: nothing that writes is on screen.
 let release=(_v:client.Workspace[])=>{};
 api.workspaces.mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
 const first=await render(<WorkspaceScreen projectId="p1"/>);
 expect(screen.queryByLabelText('Describe the result you want')).toBeNull();
 expect(screen.queryByRole('button',{name:'Send request'})).toBeNull();
 await act(async()=>{release([view('editor')]);});
 expect(await screen.findByLabelText('Describe the result you want')).toBeTruthy();
 // Role absent from the server answer (project missing): treated as no access.
 await first.unmount();
 api.workspaces.mockResolvedValue([people]);
 const missing=await render(<WorkspaceScreen projectId="p-gone"/>);
 expect(await screen.findByText(/access to this workspace has ended/)).toBeTruthy();
 expect(screen.queryByLabelText('Describe the result you want')).toBeNull();
 await missing.unmount();
 // Revoked while a review is open: the next foreground refresh clears tickets, draft and the review.
 const handlers:Array<(state:string)=>void>=[];
 const listen=jest.spyOn(ReactNative.AppState,'addEventListener').mockImplementation(((_t:string,h:(s:string)=>void)=>{handlers.push(h);return {remove:()=>undefined};}) as never);
 api.workspaces.mockResolvedValue([view('editor')]);
 const live=await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open Resolve a supplier invoice'));
 await fireEvent.changeText(await screen.findByLabelText('Review note'),'draft note');
 api.workspaces.mockResolvedValue([view('viewer')]);
 await act(async()=>{handlers.forEach(h=>h('active'));});
 expect(await screen.findByText(/only an editor can decide/)).toBeTruthy();
 expect(screen.queryByLabelText('Describe the result you want')).toBeNull();
 expect(screen.queryByRole('button',{name:'Approve'})).toBeNull();
 api.workspaces.mockResolvedValue([]);
 await act(async()=>{handlers.forEach(h=>h('active'));});
 expect(await screen.findByText(/access to this workspace has ended/)).toBeTruthy();
 expect(screen.queryByLabelText('Review note')).toBeNull();
 expect(screen.queryByText('Resolve a supplier invoice')).toBeNull();
 listen.mockRestore();
 await live.unmount();
 // A 403 on the decision, with the workspace gone from the person's list, clears everything and never retries.
 api.workspaces.mockResolvedValue([view('editor')]);
 api.decideWorkspaceReview.mockReset().mockImplementation(async()=>{api.workspaces.mockResolvedValue([]);throw deny();});
 await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open Resolve a supplier invoice'));
 await fireEvent.press(await screen.findByRole('button',{name:'Approve'}));
 await fireEvent.press(await screen.findByRole('button',{name:'Confirm approval'}));
 expect(await screen.findByText(/access to this workspace has ended/)).toBeTruthy();
 expect(api.decideWorkspaceReview).toHaveBeenCalledTimes(1);
 expect(screen.queryByLabelText('Review note')).toBeNull();
 expect(screen.queryByRole('button',{name:'Approve'})).toBeNull();
 expect(screen.queryByText('Resolve a supplier invoice')).toBeNull();
 // The server refusing a request on a 403 also revokes locally.
});

test('a request refused with 403 ends access and an offline workspace keeps requests paused',async()=>{
 api.workspaces.mockResolvedValue([view('owner')]);
 api.createWorkspaceRequest.mockImplementationOnce(async()=>{api.workspaces.mockResolvedValue([]);throw deny();});
 const a=await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.changeText(await screen.findByLabelText('Describe the result you want'),'Do it');
 await fireEvent.press(screen.getByRole('button',{name:'Send request'}));
 expect(await screen.findByText(/access to this workspace has ended/)).toBeTruthy();
 expect(screen.queryByLabelText('Describe the result you want')).toBeNull();
 await a.unmount();
 api.workspaces.mockResolvedValue([view('owner')]);
 api.workspaceTickets.mockRejectedValueOnce(new Error('offline'));
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText(/You’re offline/)).toBeTruthy();
 expect(screen.queryByLabelText('Describe the result you want')).toBeNull();
 api.workspaceTickets.mockResolvedValue([ticket]);
 await fireEvent.press(screen.getByRole('button',{name:'Retry'}));
 expect(await screen.findByLabelText('Describe the result you want')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1078G (docs/spec/clauses/23-mobile.md#mus-spec-23-1078g)
test('an invitation signs a person up in the app over a safe origin with consent and no leaked link',async()=>{
 const {InviteJoin}=require('../src/screens/InviteJoin');
 const hostedSession=require('../src/hostedClient') as jest.Mocked<typeof client>;
 const logs=['log','info','warn','error','debug'].map(k=>jest.spyOn(console,k as 'log').mockImplementation(()=>undefined));
 const link='https://team.example.com/invite/abcdefghij1234SECRET';
 const joined=jest.fn(),cancel=jest.fn();
 (hostedSession.sessionOrigin as jest.Mock).mockResolvedValue('https://old.example.org');
 const view=await render(<InviteJoin link={link} onJoined={joined} onCancel={cancel}/>);
 expect(await screen.findByText(/invited to the Finance workspace on team.example.com/)).toBeTruthy();
 expect(screen.queryByText(/abcdefghij1234SECRET/)).toBeNull();
 await fireEvent.changeText(screen.getByLabelText('Choose a username'),'anika');
 await fireEvent.changeText(screen.getByLabelText('Choose a password'),'correct horse');
 // Different saved server: joining needs explicit consent.
 expect(screen.getByRole('button',{name:'Join workspace'}).props.accessibilityState.disabled).toBe(true);
 await fireEvent.press(screen.getByLabelText(/Switch from old.example.org to team.example.com/));
 await fireEvent.press(screen.getByRole('button',{name:'Join workspace'}));
 await waitFor(()=>expect(hostedSession.acceptInvite).toHaveBeenCalledWith(link,{username:'anika',password:'correct horse',displayName:undefined}));
 expect(joined).toHaveBeenCalledTimes(1);
 expect(screen.getByLabelText('Choose a password').props.value).toBe('');
 for(const spy of logs)expect(JSON.stringify(spy.mock.calls)).not.toMatch(/SECRET|abcdefghij1234|correct horse/);
 await view.unmount();
 // Plain HTTP is refused unless it is loopback; a link with a query or userinfo is refused too.
 const {hostedInvite,hostedWorkspaceOrigin}=require('../src/hosted-workspace');
 expect(hostedInvite('http://team.example.com/invite/abcdefghij1234')).toBeNull();
 expect(hostedWorkspaceOrigin('http://team.example.com')).toBeNull();
 expect(hostedWorkspaceOrigin('http://localhost:8787')).toBe('http://localhost:8787');
 expect(hostedWorkspaceOrigin('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
 expect(hostedInvite('https://u:p@team.example.com/invite/abcdefghij1234')).toBeNull();
 expect(hostedInvite('https://team.example.com/invite/abcdefghij1234?next=x')).toBeNull();
 logs.forEach(spy=>spy.mockRestore());
});

const channel=(v:number)=>{const x=v/255;return x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4;};
const lum=(hex:string)=>{const n=parseInt(hex.replace('#',''),16);return 0.2126*channel((n>>16)&255)+0.7152*channel((n>>8)&255)+0.0722*channel(n&255);};
const ratio=(a:string,b:string)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x!+0.05)/(y!+0.05);};
const longName='Quarterly supplier reconciliation for the north-west distribution centres and every subcontracted carrier ';
const manyFiles=Array.from({length:60},(_,i)=>({path:`finance/very/deeply/nested/folder/structure/for/month-${i}/reconciliation-with-an-extremely-long-file-name-that-never-ends.xlsx`,status:'added'}));
beforeEach(()=>{ReactNative.Platform.OS='ios';});
// Spec: MUS-SPEC-23-1078I (docs/spec/clauses/23-mobile.md#mus-spec-23-1078i)
test('the workspace screen respects safe areas and keyboard and survives long names at 320 and tablet widths in both themes',async()=>{
 for(const [scheme,width,height] of [['dark',320,568],['dark',1024,768],['light',320,568],['light',1024,768]] as const){
 jest.spyOn(ReactNative,'useColorScheme').mockReturnValue(scheme as 'dark');
 const palette=palettes[scheme as 'dark'|'light'];
 api.workspaces.mockResolvedValue([{...view('editor'),name:longName.repeat(2)}]);
 api.workspaceTickets.mockResolvedValue([{...ticket,title:longName.repeat(3)},{id:'t2',title:longName,state:'running',revision:1,updatedAt:'x'}]);
 api.workspaceReview.mockResolvedValue({review:review(),evidence:{summary:['60 files changed'],files:manyFiles,tests:3}});
 const rendered=await render(<SafeAreaProvider initialMetrics={{frame:{x:0,y:0,width,height},insets:{top:47,bottom:34,left:44,right:44}}}><WorkspaceScreen projectId="p1"/></SafeAreaProvider>);
 await fireEvent(screen.getByTestId('workspace-frame'),'layout',{nativeEvent:{layout:{width,height,x:0,y:0}}});
 await fireEvent.press((await screen.findAllByLabelText(/^Open Quarterly/))[0]!);
 await screen.findByText(/and 40 more/);
 // Safe area: the composer clears the bottom and side insets.
 const composer=StyleSheet.flatten(screen.getByTestId('workspace-composer').props.style);
 expect(composer.marginBottom).toBeGreaterThanOrEqual(34);
 expect(composer.marginLeft).toBeGreaterThanOrEqual(44);
 expect(composer.marginRight).toBeGreaterThanOrEqual(44);
 // Keyboard: the frame is wrapped in a keyboard-avoiding view.
 // Keyboard: on iOS the composer sits inside a padding-behaviour keyboard-avoiding frame, so a keyboard lifts it.
 let node:any=screen.getByTestId('workspace-composer').parent,avoiding=false;
 while(node){const st=StyleSheet.flatten(node.props?.style);if(st&&'paddingBottom' in st){avoiding=true;break;}node=node.parent;}
 expect(avoiding).toBe(true);
 expect(screen.getByLabelText('Describe the result you want').props.multiline).toBe(true);
 // Long text truncates rather than pushing controls off screen; evidence is capped.
 expect(screen.getAllByLabelText(/^Open Quarterly/)[0]).toBeTruthy();
 for(const node of screen.getAllByText(/^Quarterly supplier/))expect(node.props.numberOfLines).toBeGreaterThan(0);
 expect(screen.getAllByText(/very\/deeply/).length).toBe(20);
 for(const node of screen.getAllByText(/very\/deeply/))expect(node.props.numberOfLines).toBe(1);
 // Tablet: list and detail sit side by side; phone: one column.
 expect(Boolean(screen.queryByTestId('workspace-detail'))).toBe(width>=720);
 if(width>=720)expect(within(screen.getByTestId('workspace-detail')).getByLabelText('Review note')).toBeTruthy();
 // Contrast of the main text and the secondary text on the screen background.
 const title=screen.getAllByRole('header')[0]!,muted=screen.getByText('Needs your decision \u00b7 1');
 expect(ratio(StyleSheet.flatten(title.props.style).color as string,palette.background)).toBeGreaterThanOrEqual(7);
 expect(ratio(StyleSheet.flatten(muted.props.style).color as string,palette.background)).toBeGreaterThanOrEqual(4.5);
 await rendered.unmount();
}
});

// Spec: MUS-SPEC-23-1228B (docs/spec/clauses/23-mobile.md#mus-spec-23-1228b)
test('a workspace ticket row shows its key so it can be named across chat, board and CLI',async()=>{
 api.workspaceTickets.mockResolvedValue([{...ticket,key:'FIN-3'},{id:'t2',title:'Check travel receipts',state:'running',revision:1,updatedAt:'x'}]);
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('FIN-3')).toBeTruthy();
 expect(screen.getByLabelText('Open FIN-3 Resolve a supplier invoice')).toBeTruthy();
 expect(screen.getByLabelText('Open Check travel receipts')).toBeTruthy();
 expect(api.workspaceTickets).toHaveBeenCalledWith('p1','Finance');
});

// Spec: MUS-SPEC-23-1228C (docs/spec/clauses/23-mobile.md#mus-spec-23-1228c)
test('a ticket deep link opens only a ticket in the person’s own list and says the same thing for every other id',async()=>{
 api.workspaceReview.mockClear();
 const first=await render(<WorkspaceScreen projectId="p1" ticketId="t2"/>);
 await waitFor(()=>expect(api.workspaceReview).toHaveBeenCalledWith('p1','t2'));
 expect(screen.queryByText(/isn’t available/)).toBeNull();
 await act(async()=>{first.unmount();});
 for(const missing of ['t-other-workspace','t-hidden','t-never-existed']){
  api.workspaceReview.mockClear();
  const view=await render(<WorkspaceScreen projectId="p1" ticketId={missing}/>);
  expect(await screen.findByText('That ticket isn’t available here.')).toBeTruthy();
  expect(api.workspaceReview).not.toHaveBeenCalled();
  expect(screen.queryByText(missing)).toBeNull();
  await act(async()=>{view.unmount();});
 }
 api.workspaces.mockResolvedValue([people]);
 await render(<WorkspaceScreen projectId="p1" ticketId="t1"/>);
 expect(await screen.findByText(/Your access to this workspace has ended/)).toBeTruthy();
 expect(api.workspaceReview).not.toHaveBeenCalled();
 expect(screen.queryByText('Resolve a supplier invoice')).toBeNull();
});

const FILE_ID='0b6f0c1e-3c1f-4c55-9d52-1a2b3c4d5e6f';
const sha='ab12cd34ef56'+'0'.repeat(52);
// Spec: MUS-SPEC-23-1275A (docs/spec/clauses/23-mobile.md#mus-spec-23-1275a)
test('a ticket lists its files with size and checksum, opens one through a one-use link, and shows too-large and removed files without an action',async()=>{
 api.workspaceFiles.mockResolvedValue([
  {id:FILE_ID,name:'variance.csv',size:2048,sha256:sha,state:'stored'},
  {id:'1b6f0c1e-3c1f-4c55-9d52-1a2b3c4d5e6f',name:'scan.pdf',size:20*1048576,sha256:sha,state:'too-large'},
  {id:'2b6f0c1e-3c1f-4c55-9d52-1a2b3c4d5e6f',name:'old.txt',size:10,sha256:sha,state:'removed'},
 ]);
 api.hostedFileLink.mockResolvedValue('https://muster.example/api/outputs/'+FILE_ID+'?link=ol_x');
 const open=jest.spyOn(Linking,'openURL').mockResolvedValue(undefined as never);
 await render(<WorkspaceScreen projectId="p1" ticketId="t1"/>);
 expect(await screen.findByText('variance.csv')).toBeTruthy();
 expect(screen.getByText('2.0 KB · sha ab12cd34ef56')).toBeTruthy();
 expect(screen.getByText('Too large, not kept (20.0 MB)')).toBeTruthy();
 expect(screen.getByText('Removed')).toBeTruthy();
 expect(screen.getAllByRole('button',{name:'Open or save'})).toHaveLength(1);
 expect(screen.queryByText(/Runs/)).toBeNull();
 await fireEvent.press(screen.getByRole('button',{name:'Open or save'}));
 await waitFor(()=>expect(open).toHaveBeenCalledWith('https://muster.example/api/outputs/'+FILE_ID+'?link=ol_x'));
 expect(api.hostedFileLink).toHaveBeenCalledWith(FILE_ID);
 // The link is asked for again on every press: a spent link is never reused.
 await fireEvent.press(screen.getByRole('button',{name:'Open or save'}));
 await waitFor(()=>expect(api.hostedFileLink).toHaveBeenCalledTimes(2));
});

// Spec: MUS-SPEC-23-1275B (docs/spec/clauses/23-mobile.md#mus-spec-23-1275b)
test('a file that cannot be opened says so in plain words and nothing is opened',async()=>{
 api.workspaceFiles.mockResolvedValue([{id:FILE_ID,name:'variance.csv',size:5,sha256:sha,state:'stored'}]);
 const open=jest.spyOn(Linking,'openURL').mockResolvedValue(undefined as never);
 api.hostedFileLink.mockRejectedValueOnce(Object.assign(new Error('File not found.'),{status:404}));
 await render(<WorkspaceScreen projectId="p1" ticketId="t1"/>);
 await fireEvent.press(await screen.findByRole('button',{name:'Open or save'}));
 expect(await screen.findByText('This file is no longer available.')).toBeTruthy();
 api.hostedFileLink.mockRejectedValueOnce(Object.assign(new Error('boom'),{status:503}));
 await fireEvent.press(screen.getByRole('button',{name:'Open or save'}));
 expect(await screen.findByText(/Could not open this file/)).toBeTruthy();
 expect(open).not.toHaveBeenCalled();
});

// Spec: MUS-SPEC-23-1275C (docs/spec/clauses/23-mobile.md#mus-spec-23-1275c)
test('a ticket with no files, or a server that cannot list them, shows no Files section and still shows evidence',async()=>{
 api.workspaceFiles.mockRejectedValue(new Error('unsupported'));
 await render(<WorkspaceScreen projectId="p1" ticketId="t1"/>);
 expect(await screen.findByText('Checked 3 records')).toBeTruthy();
 expect(screen.queryByText('Files')).toBeNull();
});
