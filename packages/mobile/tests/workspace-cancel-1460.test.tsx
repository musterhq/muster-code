/** Cancelling and restarting one shared ticket on the phone (13-1460): who is offered it, the confirm step, and what a refusal looks like. */
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import * as client from '../src/hostedClient';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),decideWorkspaceReview:jest.fn(),createWorkspaceRequest:jest.fn(),workspaceFiles:jest.fn(),hostedFileLink:jest.fn(),workspaceAgents:jest.fn(),
 workspaceLead:jest.fn(),decideLeadPlan:jest.fn(),workspaceControl:jest.fn(),cancelWorkspaceTicket:jest.fn(),restartWorkspaceTicket:jest.fn(),
}));
const api=client as jest.Mocked<typeof client>;
const home=(role:client.WorkspaceRole)=>[{id:'p1',name:'Finance',role}];
const ticket=(id:string,title:string,state:string)=>({id,title,state,revision:1,updatedAt:'2026-12-20T10:00:00Z'});
const no=(status:number,message:string,code='service')=>Object.assign(new Error(message),{status,code});
const open=async(title:string)=>{await fireEvent.press(await screen.findByRole('button',{name:'Open '+title}));};
beforeEach(()=>{
 jest.clearAllMocks();
 api.workspaces.mockResolvedValue(home('owner'));
 api.workspaceTickets.mockResolvedValue([ticket('t1','Collect bank statements','todo'),ticket('t2','Count the chairs','review'),ticket('t3','Export the ledger','cancelled')]);
 api.workspaceReview.mockResolvedValue({evidence:{summary:[],files:[],tests:0}});
 api.workspaceFiles.mockResolvedValue([]);api.workspaceAgents.mockResolvedValue(null);api.workspaceLead.mockResolvedValue(null);
 api.workspaceControl.mockResolvedValue(true);
 api.cancelWorkspaceTicket.mockResolvedValue({changed:true});api.restartWorkspaceTicket.mockResolvedValue({changed:true});
});

// Spec: MUS-SPEC-13-1460A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1460a)
test('On the phone, an owner or admin cancels one open ticket after confirming once, and restarts a cancelled one; nobody else is offered either',async()=>{
 const first=await render(<WorkspaceScreen projectId="p1"/>);
 await open('Collect bank statements');
 await fireEvent.press(await screen.findByRole('button',{name:'Cancel ticket…'}));
 // Keep it closes the question without sending anything.
 await fireEvent.press(screen.getByRole('button',{name:'Keep it'}));
 expect(api.cancelWorkspaceTicket).not.toHaveBeenCalled();
 await fireEvent.press(screen.getByRole('button',{name:'Cancel ticket…'}));
 expect(screen.getByText(/A worker already on it is stopped/)).toBeTruthy();
 // Two quick taps send one cancel, for this ticket.
 let finish=(_:client.TicketControlResult)=>{};
 api.cancelWorkspaceTicket.mockImplementationOnce(()=>new Promise(ok=>{finish=ok;}));
 const confirm=screen.getByRole('button',{name:'Cancel this ticket'});
 await fireEvent.press(confirm);await fireEvent.press(confirm);
 await act(async()=>{finish({changed:true});});
 expect(await screen.findByText('Cancelled. Nothing more is charged for it.')).toBeTruthy();
 expect(api.cancelWorkspaceTicket.mock.calls).toEqual([['p1','t1']]);
 // A ticket in review offers neither; a cancelled one offers Restart.
 await open('Count the chairs');
 await waitFor(()=>expect(screen.queryByRole('button',{name:'Cancel ticket…'})).toBeNull());
 expect(screen.queryByRole('button',{name:'Restart ticket'})).toBeNull();
 await fireEvent.press(screen.getByRole('button',{name:/^Done/}));
 await open('Export the ledger');
 await fireEvent.press(await screen.findByRole('button',{name:'Restart ticket'}));
 expect(await screen.findByText('Restarted: back on the board for a worker.')).toBeTruthy();
 expect(api.restartWorkspaceTicket.mock.calls).toEqual([['p1','t3']]);
 await first.unmount();
 // An editor and a viewer are offered neither: the server says they may not start or stop work.
 for(const role of ['editor','viewer'] as const){
  api.workspaces.mockResolvedValue(home(role));api.workspaceControl.mockResolvedValue(false);
  const view=await render(<WorkspaceScreen projectId="p1"/>);
  await open('Collect bank statements');
  expect(await screen.findByText('Progress')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Cancel ticket…'})).toBeNull();
  await view.unmount();
 }
});

// Spec: MUS-SPEC-13-1460B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1460b)
test('On the phone, a refused cancel or restart shows the server\'s own reason and keeps the person in the workspace, and offline hides both',async()=>{
 api.cancelWorkspaceTicket.mockRejectedValueOnce(no(409,'This ticket is no longer open: it is waiting for review or already decided, so there is no work to cancel.'));
 const first=await render(<WorkspaceScreen projectId="p1"/>);
 await open('Collect bank statements');
 await fireEvent.press(await screen.findByRole('button',{name:'Cancel ticket…'}));
 const reads=api.workspaceTickets.mock.calls.length;
 await fireEvent.press(screen.getByRole('button',{name:'Cancel this ticket'}));
 expect(await screen.findByText(/This ticket is no longer open/)).toBeTruthy();
 await waitFor(()=>expect(api.workspaceTickets.mock.calls.length).toBeGreaterThan(reads));
 // A 403 from a person who is still in the workspace is the server refusing this action, not access ending.
 api.restartWorkspaceTicket.mockRejectedValueOnce(no(403,'Only the project owner or an administrator can start or stop work here.','auth'));
 await fireEvent.press(screen.getByRole('button',{name:/^Done/}));
 await open('Export the ledger');
 await fireEvent.press(await screen.findByRole('button',{name:'Restart ticket'}));
 expect(await screen.findByText('Only the project owner or an administrator can start or stop work here.')).toBeTruthy();
 expect(screen.queryByText(/Your access to this workspace has ended/)).toBeNull();
 await first.unmount();
 // Offline: the list cannot refresh, so nothing can be stopped or started from here.
 api.workspaceTickets.mockResolvedValueOnce([ticket('t1','Collect bank statements','todo')]).mockRejectedValue(no(0,'Network request failed','network'));
 const second=await render(<WorkspaceScreen projectId="p1"/>);
 await open('Collect bank statements');
 expect(await screen.findByRole('button',{name:'Cancel ticket…'})).toBeTruthy();
 await act(async()=>{screen.getByTestId('workspace-list').props.refreshControl.props.onRefresh();});
 expect(await screen.findByText('You’re offline. Reconnect to cancel or restart this ticket.')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Cancel ticket…'})).toBeNull();
 await second.unmount();
});
