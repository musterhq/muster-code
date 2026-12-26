/** The project lead on the phone (#1098): its answer, the plan that waits, who may apply it, and what a refusal looks like. */
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import * as client from '../src/hostedClient';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),decideWorkspaceReview:jest.fn(),createWorkspaceRequest:jest.fn(),workspaceFiles:jest.fn(),hostedFileLink:jest.fn(),workspaceAgents:jest.fn(),
 workspaceLead:jest.fn(),decideLeadPlan:jest.fn(),
}));
const api=client as jest.Mocked<typeof client>;
const home=(role:client.WorkspaceRole,over={})=>[{id:'p1',name:'Finance',role,...over}];
const row=(title:string,over={})=>({title,check:false,stage:null,ask:null,urgent:null,who:'The worker with the least waiting',after:null,...over});
const plan={key:'k1',request:'Can we pay?',summary:'2 tickets, 1 independent check',otherChanges:0,rows:[row('Read the order',{ask:'Source PO-118.'}),row('Check it',{check:true,who:'Someone who did none of the parts',after:'Starts when every part above is approved'})]};
const lead=(over:Partial<client.WorkspaceLead>={}):client.WorkspaceLead=>({canApply:true,ask:'Can we pay?',reply:'One reading and one check.',answering:false,problem:null,plan,morePlans:0,held:null,...over});
const no=(status:number,message:string,code='service')=>Object.assign(new Error(message),{status,code});
beforeEach(()=>{
 jest.clearAllMocks();
 api.workspaces.mockResolvedValue(home('owner'));
 api.workspaceTickets.mockResolvedValue([{id:'t1',title:'Count the chairs',state:'review',revision:1,updatedAt:'2026-12-20T10:00:00Z',needsYou:true}]);
 api.workspaceReview.mockResolvedValue({review:{stage:1,stages:1,kind:'review',approver:'You',freshness:'r1'},evidence:{summary:['DN-7: received 46'],files:[],tests:0}});
 api.workspaceFiles.mockResolvedValue([]);api.workspaceAgents.mockResolvedValue(null);api.workspaceLead.mockResolvedValue(lead());
});

// Spec: MUS-SPEC-13-1311H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311h)
test('the plan shows what each ticket is, who does it and when, and is decided once by the people who may',async()=>{
 const first=await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('Plan: 2 tickets, 1 independent check')).toBeTruthy();
 expect(screen.getByText('One reading and one check.')).toBeTruthy();
 expect(screen.getByText('1. Read the order')).toBeTruthy();expect(screen.getByText('Source PO-118.')).toBeTruthy();
 expect(screen.getByText('2. Check it (independent check)')).toBeTruthy();
 expect(screen.getByText('Someone who did none of the parts · Starts when every part above is approved')).toBeTruthy();
 // Two quick taps send one decision, for the plan that was shown.
 let finish=()=>{};
 api.decideLeadPlan.mockImplementationOnce(()=>new Promise<void>(ok=>{finish=ok;}));
 const apply=screen.getByRole('button',{name:'Apply plan'});
 await fireEvent.press(apply);await fireEvent.press(apply);
 api.workspaceLead.mockResolvedValue(lead({plan:null}));
 await act(async()=>{finish();});
 expect(await screen.findByText('Plan applied.')).toBeTruthy();
 expect(api.decideLeadPlan.mock.calls).toEqual([['p1','k1','apply']]);
 await waitFor(()=>expect(screen.queryByTestId('workspace-plan')).toBeNull());
 // What was done with that plan is not said under the next question.
 api.workspaceLead.mockResolvedValue(lead({ask:'And the desks?',plan:null}));
 await fireEvent.changeText(screen.getByLabelText('Describe the result you want'),'And the desks?');
 await fireEvent.press(screen.getByLabelText('Send request'));
 expect(await screen.findByText('Asked: And the desks?')).toBeTruthy();expect(screen.queryByText('Plan applied.')).toBeNull();
 await first.unmount();
 // An editor may turn it down but not start it; a viewer reads it.
 api.workspaceLead.mockResolvedValue(lead({canApply:false,held:'budget',morePlans:2}));
 api.workspaces.mockResolvedValue(home('editor'));
 const second=await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText(/Only the project’s owner or an admin can apply a plan/)).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Apply plan'})).toBeNull();
 expect(screen.getByRole('button',{name:'Dismiss'})).toBeTruthy();
 expect(screen.getByText(/The monthly budget is used up/)).toBeTruthy();expect(screen.getByText('2 older plans also wait.')).toBeTruthy();
 await second.unmount();
 api.workspaces.mockResolvedValue(home('viewer'));
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText(/You have view-only access to this project/)).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Dismiss'})).toBeNull();
});

// Spec: MUS-SPEC-13-1311I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311i)
test('while the lead answers the phone says so and looks again, a failure is said, and a project without a lead shows none of it',async()=>{
 jest.useFakeTimers();
 try{
  api.workspaceLead.mockResolvedValue(lead({reply:null,plan:null,answering:true}));
  const first=await render(<WorkspaceScreen projectId="p1"/>);
  expect(await screen.findByText('The lead is answering…')).toBeTruthy();
  api.workspaceLead.mockResolvedValue(lead());
  await act(async()=>{await jest.advanceTimersByTimeAsync(3100);});
  expect(screen.queryByText('The lead is answering…')).toBeNull();expect(screen.getByTestId('workspace-plan')).toBeTruthy();
  // Its answer is there, so the extra reads stop.
  const reads=api.workspaceLead.mock.calls.length;
  await act(async()=>{await jest.advanceTimersByTimeAsync(9000);});
  expect(api.workspaceLead.mock.calls.length).toBe(reads);
  await first.unmount();
 }finally{jest.useRealTimers();}
 api.workspaceLead.mockResolvedValue(lead({reply:null,plan:null,problem:'Your credit balance is too low.'}));
 const second=await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('The lead could not answer. Your credit balance is too low.')).toBeTruthy();
 await second.unmount();
 api.workspaceLead.mockResolvedValue(null);
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByLabelText('Open Count the chairs')).toBeTruthy();
 expect(screen.queryByTestId('workspace-lead')).toBeNull();
});

// Spec: MUS-SPEC-13-1311J (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311j)
test('a refusal keeps the person where they are and says why, and only a lost workspace ends the screen',async()=>{
 const own=no(403,'You did this ticket, so someone else decides.','auth');
 api.decideWorkspaceReview.mockRejectedValue(own);
 api.workspaces.mockResolvedValue(home('owner',{signInAgain:true}));
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText(/To approve work here, sign out and sign in again/)).toBeTruthy();
 await fireEvent.press(await screen.findByLabelText('Open Count the chairs'));
 await fireEvent.press(await screen.findByRole('button',{name:'Approve'}));
 await fireEvent.press(await screen.findByRole('button',{name:'Confirm approval'}));
 expect(await screen.findByText('You did this ticket, so someone else decides.')).toBeTruthy();
 expect(screen.getByLabelText('Open Count the chairs')).toBeTruthy();
 expect(api.decideWorkspaceReview).toHaveBeenCalledTimes(1);
 // The lead's plan was applied by someone else meanwhile: said in the server's words, and the list is read again.
 api.decideLeadPlan.mockRejectedValueOnce(no(409,'This plan was already applied.'));
 await fireEvent.press(screen.getByRole('button',{name:'Dismiss'}));
 expect(await screen.findByText('This plan was already applied.')).toBeTruthy();
 // Now the workspace is really gone.
 api.createWorkspaceRequest.mockImplementationOnce(async()=>{api.workspaces.mockResolvedValue([]);throw no(403,'forbidden','auth');});
 await fireEvent.changeText(screen.getByLabelText('Describe the result you want'),'Do it');
 await fireEvent.press(screen.getByRole('button',{name:'Send request'}));
 expect(await screen.findByText(/access to this workspace has ended/)).toBeTruthy();
 expect(screen.queryByTestId('workspace-lead')).toBeNull();
});

// Spec: MUS-SPEC-13-1311K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311k)
test('a ticket others contradict shows both values and cannot be approved without a reason',async()=>{
 api.workspaceLead.mockResolvedValue(null);
 api.workspaceReview.mockResolvedValue({review:{stage:1,stages:1,kind:'review',approver:'You',freshness:'r1',conflicts:[{source:'DN-7',key:'received',value:'46',others:[{value:'50',tickets:['Count again']}]}]},evidence:{summary:['DN-7: received 46'],files:[],tests:0}});
 await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open Count the chairs'));
 expect(await screen.findByText('Tickets disagree on received. This one reports 46 from DN-7. “Count again” reports 50.')).toBeTruthy();
 await fireEvent.press(screen.getByRole('button',{name:'Approve'}));
 expect(screen.queryByRole('button',{name:'Confirm approval'})).toBeNull();
 await fireEvent.changeText(screen.getByLabelText('Review note'),'Signed for 46.');
 await fireEvent.press(screen.getByRole('button',{name:'Approve'}));
 await fireEvent.press(await screen.findByRole('button',{name:'Confirm approval'}));
 await waitFor(()=>expect(api.decideWorkspaceReview).toHaveBeenCalledWith('p1','t1',{decision:'approve',note:'Signed for 46.',freshness:'r1'}));
});

// Spec: MUS-SPEC-13-1311N (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311n)
test('a ticket names the agent that did it, before and after, and does not guess when the account is not one it knows',async()=>{
 const agent={id:'w1',account:'u-7',name:'orders-runner',state:'sleeping' as const,doingNow:null,nextWake:null,costTodayMicro:0,dailyCapMicro:null};
 const ticket={id:'t1',title:'Count the chairs',state:'review',revision:1,updatedAt:'2026-12-20T10:00:00Z',needsYou:true,owner:'user' as const,ownerId:'u-7'};
 const open=async(over:object,read:object={},who:Omit<typeof agent,'account'>=agent)=>{
  api.workspaceAgents.mockResolvedValue([who]);api.workspaceTickets.mockResolvedValue([{...ticket,...over}]);api.workspaceReview.mockResolvedValue({evidence:{summary:[],files:[],tests:0},...read});
  const view=await render(<WorkspaceScreen projectId="p1"/>);
  await fireEvent.press(await screen.findByLabelText(/^Open Count the chairs/));await screen.findByText('Progress');
  return view;
 };
 const review={stage:1,stages:1,kind:'review' as const,approver:'You',freshness:'r1'};
 let view=await open({},{review});expect(await screen.findByText('Done by orders-runner (always-on agent)')).toBeTruthy();await view.unmount();
 view=await open({},{review:{...review,problem:'The run broke.'}});expect(await screen.findByText('The run broke.',{exact:false})).toBeTruthy();expect(screen.getByText('Held by orders-runner (always-on agent)')).toBeTruthy();await view.unmount();
 view=await open({state:'todo',needsYou:false});expect(screen.getByText('Held by orders-runner (always-on agent)')).toBeTruthy();await view.unmount();
 view=await open({ownerId:'u-9'},{review});await screen.findByText('Review');expect(screen.queryByText(/Done by|Held by|a person/)).toBeNull();await view.unmount();
 // An older server sends neither account: two unknowns are not a match.
 const {account:_,...old}=agent;
 view=await open({ownerId:undefined},{review},old);await screen.findByText('Review');expect(screen.queryByText(/Done by|Held by/)).toBeNull();await view.unmount();
});
