import {fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {Linking} from 'react-native';
import {PairScreen} from '../src/screens/PairScreen';
import {WorkspaceList,WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import {createPairingStore,memorySecureStore} from '../src/connection/store';
import * as client from '../src/hostedClient';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),decideWorkspaceReview:jest.fn(),createWorkspaceRequest:jest.fn(),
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
 await waitFor(()=>expect(open).toHaveBeenCalledWith('https://team.example.com/invite/abcdefghij1234'));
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
 expect(await screen.findByText('Needs your review')).toBeTruthy();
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

// Layout and theme coverage for the same screens; the clause's own test is above.
test.each([['dark',320],['dark',1024],['light',320],['light',1024]])('workspace list and first-run render in %s at %i wide with readable controls',async(scheme,width)=>{
 const {Appearance}=require('react-native');
 jest.spyOn(require('react-native/Libraries/Utilities/useColorScheme'),'default').mockReturnValue(scheme);
 jest.spyOn(Appearance,'getColorScheme').mockReturnValue(scheme);
 const {View}=require('react-native');
 const view=await render(<View style={{width}}><WorkspaceList onOpen={jest.fn()}/></View>);
 expect(await screen.findByLabelText('Finance, 1 waiting for you')).toBeTruthy();
 await view.unmount();
 await render(<View style={{width}}><PairScreen pairWith={jest.fn()} store={createPairingStore(memorySecureStore())}/></View>);
 expect(screen.getByRole('tab',{name:'Team workspace'})).toBeTruthy();
 expect(screen.getByRole('tab',{name:'My computer'})).toBeTruthy();
});
