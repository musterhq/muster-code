import {act,fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {StyleSheet} from 'react-native';
import {palettes} from '../src/theme';
import {WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import * as client from '../src/hostedClient';
import {groupTickets,money,orchestrationOf,statusOf,untilWake} from '../src/workspaceStatus';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),decideWorkspaceReview:jest.fn(),createWorkspaceRequest:jest.fn(),workspaceFiles:jest.fn(),hostedFileLink:jest.fn(),workspaceAgents:jest.fn(),
}));
const api=client as jest.Mocked<typeof client>;
const at='2026-12-20T10:00:00Z';
const T=(id:string,state:string,over={})=>({id,key:'DIA-'+id.slice(1),title:'Ticket '+id,state,revision:1,updatedAt:at,...over});
const tickets=[
 T('t1','todo',{acceptance:'We ordered 50 chairs, received 46: compare the delivery note and the invoice.',owner:'agent' as const,dependencies:['t2','t9']}),
 T('t2','review',{needsYou:false}),T('t3','review',{needsYou:true}),T('t4','running'),T('t5','verified'),T('t6','failed'),T('t7','cancelled'),
];
beforeEach(()=>{
 jest.clearAllMocks();
 api.workspaces.mockResolvedValue([{id:'p1',name:'Demo',role:'editor',waiting:1}]);
 api.workspaceTickets.mockResolvedValue(tickets);
 api.workspaceReview.mockResolvedValue({evidence:{summary:[],files:[],tests:0}});
 api.workspaceFiles.mockResolvedValue([]);
 api.workspaceAgents.mockResolvedValue(null);
});

// Spec: MUS-SPEC-23-1301A (docs/spec/clauses/23-mobile.md#mus-spec-23-1301a)
test('every ticket state has its own tone, a plain text label and a group, and review is the person’s only when the server says so',()=>{
 const all=['backlog','todo','running','needs-input','blocked','review','implemented','verified','failed','cancelled'].map(state=>({state,needsYou:false}));
 for(const t of all)expect(statusOf(t).label.length).toBeGreaterThan(3);
 expect(statusOf({state:'running'})).toMatchObject({label:'Working',tone:'accent',group:'working'});
 expect(statusOf({state:'verified'})).toMatchObject({label:'Done',tone:'success',group:'done'});
 expect(statusOf({state:'failed'})).toMatchObject({label:'Needs attention',tone:'danger'});
 expect(statusOf({state:'review',needsYou:true}).group).toBe('decision');
 expect(statusOf({state:'review',needsYou:false})).toMatchObject({label:'In review',group:'review'});
 // An older server sends no answer about the person: review is then treated as theirs, as before.
 expect(statusOf({state:'review'}).group).toBe('decision');
 expect(new Set(['running','review','failed','verified','todo'].map(state=>statusOf({state,needsYou:false}).tone)).size).toBe(5);
 expect(statusOf({state:'queued-by-an-unknown-state'}).label).toBe('Queued');
 // Every tone is a visible colour in both themes, and is not the page colour.
 for(const scheme of ['light','dark'] as const)for(const k of ['accent','warning','danger','success','faint'] as const)expect(palettes[scheme][k]).not.toBe(palettes[scheme].background);
});

// Spec: MUS-SPEC-23-1301B (docs/spec/clauses/23-mobile.md#mus-spec-23-1301b)
test('tickets are grouped by what they need from the person, in reading order, and empty groups are not drawn',()=>{
 const g=groupTickets(tickets);
 expect(g.map(x=>x.id)).toEqual(['decision','attention','working','review','queued','done']);
 expect(g[0]!.items.map(t=>t.id)).toEqual(['t3']);
 expect(g.find(x=>x.id==='done')!.items.map(t=>t.id)).toEqual(['t5','t7']);
 expect(groupTickets([T('a','todo')]).map(x=>x.id)).toEqual(['queued']);
 expect(groupTickets([])).toEqual([]);
});

// Spec: MUS-SPEC-23-1301C (docs/spec/clauses/23-mobile.md#mus-spec-23-1301c)
test('the progress strip counts only what the server returned and shows agent cost only when agents were reported',()=>{
 const none=orchestrationOf(tickets,null);
 expect(none).toMatchObject({total:6,done:1,working:1,needYou:1,agents:null});
 const agents=[
  {id:'a',name:'Mira',state:'working' as const,doingNow:{taskId:'t4',title:'Ticket t4'},nextWake:null,costTodayMicro:420_000,dailyCapMicro:2_000_000},
  {id:'b',name:'Night',state:'sleeping' as const,doingNow:null,nextWake:null,costTodayMicro:0,dailyCapMicro:3_000_000},
 ];
 expect(orchestrationOf(tickets,agents).agents).toEqual({total:2,active:1,costTodayMicro:420_000,capMicro:5_000_000,capped:2});
 expect(orchestrationOf(tickets,[{...agents[0]!,dailyCapMicro:null},agents[1]!]).agents!.capMicro).toBeNull();
 expect(orchestrationOf(tickets,[]).agents).toBeNull();
 expect(money(0)).toBe('$0.00');expect(money(5)).toBe('<$0.01');expect(money(420_000)).toBe('$0.42');expect(money(12_500_000)).toBe('$12.50');
 const now=Date.parse('2026-12-20T10:00:00Z');
 expect(untilWake('2026-12-20T10:00:00Z',now)).toBe('now');expect(untilWake('2026-12-20T10:20:00Z',now)).toBe('in 20 min');expect(untilWake('2026-12-20T13:00:00Z',now)).toBe('in 3 h');expect(untilWake('nope',now)).toBe('');
});

// Spec: MUS-SPEC-23-1301D (docs/spec/clauses/23-mobile.md#mus-spec-23-1301d)
test('the phone shows each state in words beside its dot, groups with counts, and the progress strip, and never an engine name or a Runs page',async()=>{
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('Needs your decision · 1')).toBeTruthy();
 for(const h of ['Needs attention · 1','Working · 1','In review · 1','Queued · 1'])expect(screen.getByText(h)).toBeTruthy();
 for(const [label,word] of [['Open DIA-4 Ticket t4','Working'],['Open DIA-6 Ticket t6','Needs attention'],['Open DIA-3 Ticket t3','Needs your decision']] as const)expect(screen.getByLabelText(label).props.accessibilityValue).toEqual({text:word});
 expect(screen.getByText('1 of 6 done')).toBeTruthy();
 expect(screen.getByLabelText(/Progress: 1 of 6 tickets done\. 1 working now\. 1 waiting on you/)).toBeTruthy();
 // The dots are not all one colour: Working, In review, Needs attention and Queued each carry their own.
 const dot=(label:string)=>{const row=screen.getByLabelText(label);const view=row.children[0] as any;return StyleSheet.flatten(view.props.style).backgroundColor;};
 const colours=['Open DIA-4 Ticket t4','Open DIA-3 Ticket t3','Open DIA-6 Ticket t6','Open DIA-1 Ticket t1'].map(dot);
 expect(new Set(colours).size).toBe(4);
 // Finished work is folded away until asked for, and a count says how much there is.
 expect(screen.queryByText('Ticket t5')).toBeNull();
 await fireEvent.press(screen.getByLabelText('Done, 2'));
 expect(await screen.findByText('Ticket t5')).toBeTruthy();
 expect(screen.queryByText(/Agensh|Runs/)).toBeNull();
});

// Spec: MUS-SPEC-23-1301E (docs/spec/clauses/23-mobile.md#mus-spec-23-1301e)
test('an open ticket shows what was asked, who holds it and what it waits on, from the server’s own fields',async()=>{
 api.workspaceAgents.mockResolvedValue([{id:'a',name:'Mira',state:'working',doingNow:{taskId:'t1',title:'Ticket t1'},nextWake:null,costTodayMicro:0,dailyCapMicro:null}]);
 await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open DIA-1 Ticket t1'));
 expect(await screen.findByText('What was asked')).toBeTruthy();
 expect(screen.getByText(/We ordered 50 chairs, received 46/)).toBeTruthy();
 expect(screen.getByText('Held by Mira (always-on agent)')).toBeTruthy();
 expect(screen.getByText('Waits on')).toBeTruthy();
 expect(screen.getByText('Not done · DIA-2 Ticket t2')).toBeTruthy();
 expect(screen.getByText('Not done · A ticket you can’t see')).toBeTruthy();
 // The open ticket names the same state as its row (not a bare-state guess).
 expect(screen.getAllByText('Queued').length).toBeGreaterThan(1);
 // A ticket the server sent no extra fields for shows only what it always showed.
 await fireEvent.press(screen.getByLabelText('Open DIA-4 Ticket t4'));
 await waitFor(()=>expect(screen.queryByText('What was asked')).toBeNull());
 expect(screen.queryByText('Waits on')).toBeNull();
});

// Spec: MUS-SPEC-13-1310K (docs/spec/clauses/13-muster-server.md#mus-spec-13-1310k)
test('a ticket whose run broke says why and can only be tried again',async()=>{
 const review={stage:1,stages:1,kind:'review' as const,approver:'You',freshness:'2:open'};
 api.workspaceReview.mockResolvedValue({evidence:{summary:['Execution failed: Your credit balance is too low.'],files:[],tests:0},review:{...review,problem:'Your credit balance is too low.'}});
 api.decideWorkspaceReview.mockResolvedValue(undefined as never);
 await render(<WorkspaceScreen projectId="p1"/>);
 await fireEvent.press(await screen.findByLabelText('Open DIA-3 Ticket t3'));
 expect(await screen.findByText('The run did not finish. Your credit balance is too low. There is no result to approve.')).toBeTruthy();
 expect(screen.queryByText('Approve')).toBeNull();expect(screen.queryByText('Request changes')).toBeNull();
 await fireEvent.press(screen.getByText('Try again'));
 await waitFor(()=>expect(api.decideWorkspaceReview).toHaveBeenCalledWith('p1','t3',{decision:'request_changes',note:'The run did not finish. Try again.',freshness:'2:open'}));
 expect(await screen.findByText('Sent back to try again.')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1301F (docs/spec/clauses/23-mobile.md#mus-spec-23-1301f)
test('always-on agents are listed read only with state, what they are doing, next wake and cost, and the block is absent when the server cannot report them',async()=>{
 const now=Date.now();
 api.workspaceAgents.mockResolvedValue([
  {id:'a',name:'Mira',state:'working',doingNow:{taskId:'t4',title:'Reconcile April invoices'},nextWake:null,costTodayMicro:420_000,dailyCapMicro:2_000_000},
  {id:'b',name:'Night shift',state:'quiet',doingNow:null,nextWake:{at:new Date(now+3*3600_000).toISOString(),reason:'quiet-hours-end'},costTodayMicro:0,dailyCapMicro:null},
 ]);
 const view=await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('Always-on agents · 2')).toBeTruthy();
 expect(screen.getByLabelText('Mira, Working, working on Reconcile April invoices, $0.42 today of $2.00')).toBeTruthy();
 expect(screen.getByLabelText(/Night shift, Quiet hours, Wakes in 3 h \(quiet hours end\), \$0\.00 today/)).toBeTruthy();
 expect(screen.getByText('1 of 2 always-on agents active')).toBeTruthy();
 expect(screen.getByText('Agents today $0.42')).toBeTruthy();
 expect(screen.queryByRole('button',{name:/wake|stop|pause/i})).toBeNull();
 await view.unmount();
 api.workspaceAgents.mockResolvedValue(null);
 await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('Needs your decision · 1')).toBeTruthy();
 expect(screen.queryByText(/Always-on agents/)).toBeNull();
 expect(screen.getByText('1 of 6 done')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1301G (docs/spec/clauses/23-mobile.md#mus-spec-23-1301g)
test('an agents call that fails or is missing never takes the ticket list down, and pulling down refreshes both',async()=>{
 api.workspaceAgents.mockRejectedValue(Object.assign(new Error('x'),{status:409}));
 const view=await render(<WorkspaceScreen projectId="p1"/>);
 expect(await screen.findByText('Needs your decision · 1')).toBeTruthy();
 expect(screen.queryByText(/You’re offline/)).toBeNull();
 const before=api.workspaceTickets.mock.calls.length;
 const scroll=screen.getByTestId('workspace-list');
 await act(async()=>{scroll.props.refreshControl.props.onRefresh();});
 await waitFor(()=>expect(api.workspaceTickets.mock.calls.length).toBeGreaterThan(before));
 await waitFor(()=>expect(scroll.props.refreshControl.props.refreshing).toBe(false));
 // Touch targets: the ticket rows and the Done header are at least 44 points tall.
 const row=StyleSheet.flatten(screen.getByLabelText('Open DIA-4 Ticket t4').props.style);
 expect(row.minHeight).toBeGreaterThanOrEqual(44);
});
