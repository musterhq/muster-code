/** Team workspaces (#1078): choose a workspace, describe the result you want, and see only the requests that need you.
 *  A workspace is a server project. Work appears on its tickets as Progress, Evidence and Review; there is no runs screen.
 *  Everything goes through existing server commands, and the server decides what this person may see or do. */
import {useCallback,useEffect,useRef,useState,type ComponentRef} from 'react';
import {ActivityIndicator,AppState,Linking,Pressable,RefreshControl,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import Animated from 'react-native-reanimated';
import {useAdaptiveFrame} from '../adaptiveFrame';
import {Button} from '../components/Button';
import {Icon} from '../components/Icon';
import {Markdown} from '../components/Markdown';
import {radius,space,themed,type,useTheme} from '../theme';
import {RETRY_NOTE} from '../../../agent-app/src/shared/run-result.ts';
import * as client from '../hostedClient';
import {KeyboardFit} from '../components/KeyboardFit';
import {useLiveRefresh} from '../hostedLive';
import {rowEnter,rowExit,rowLayout} from '../motion';
import {AGENT_LABEL,groupTickets,money,orchestrationOf,statusOf,untilWake,type Tone} from '../workspaceStatus';

const initial=(name:string)=>(name.trim()[0]??'?').toUpperCase();

export function WorkspaceList({onOpen}:{onOpen(projectId:string):void}){
  const s=useStyles(),c=useTheme();
  const [list,setList]=useState<client.Workspace[]|null>(null),[offline,setOffline]=useState(false),[tick,setTick]=useState(0);
  useEffect(()=>{
    let live=true;
    client.workspaces().then(v=>{if(live){setList(v);setOffline(false);}},()=>{if(live)setOffline(true);});
    const sub=AppState.addEventListener('change',st=>{if(st==='active')setTick(n=>n+1);});
    return()=>{live=false;sub.remove();};
  },[tick]);
  // A ticket changing in any workspace may change how many are waiting for you.
  const liveState=useLiveRefresh(useCallback(()=>setTick(n=>n+1),[]));
  return <ScrollView style={s.page} contentContainerStyle={s.content}>
    <Text accessibilityRole="header" style={s.title}>Workspaces</Text>
    {liveState==='down'&&!offline?<Text style={s.muted}>Live updates paused. Reconnecting; this list still refreshes every 30 seconds.</Text>:null}
    {offline?<Offline onRetry={()=>setTick(n=>n+1)}/>:null}
    {list===null&&!offline?<ActivityIndicator/>:null}
    {list?.length===0?<Text style={s.muted}>You are not in a workspace yet. Ask your team for an invitation.</Text>:null}
    {list?.map(w=><Pressable key={w.id} accessibilityRole="button" accessibilityLabel={w.waiting?`${w.name}, ${w.waiting} waiting for you`:w.name} onPress={()=>onOpen(w.id)} style={({pressed})=>[s.row,pressed&&{opacity:.7}]}>
      <View style={s.badge}><Text style={s.badgeText}>{initial(w.name)}</Text></View>
      <View style={{flex:1}}><Text numberOfLines={1} style={s.name}>{w.name}</Text><Text style={s.muted}>{w.role==='viewer'?'View only':'Team workspace'}</Text></View>
      {w.waiting?<View style={s.pill}><Text style={s.pillText}>{w.waiting}</Text></View>:null}
      <Icon name="chevR" size={18} color={c.muted}/>
    </Pressable>)}
  </ScrollView>;
}

function Offline({onRetry}:{onRetry():void}){
  const s=useStyles();
  return <View style={s.notice}><Text accessibilityRole="alert" style={[s.muted,{flex:1}]}>You’re offline. What you see may be out of date, and requests and approvals are paused.</Text><Button label="Retry" small kind="tint" onPress={onRetry}/></View>;
}

const MAX_FILES=20;
const sizeLabel=(bytes:number)=>bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(bytes<10240?1:0)+' KB':(bytes/1048576).toFixed(1)+' MB';
const isAuth=(failure:unknown)=>(failure as {code?:string}|null)?.code==='auth';
/** A refusal in the server's own words, which say what to do; anything else gets the fallback. */
const refusal=(failure:unknown,fallback:string)=>{const f=failure as {status?:number;message?:string}|null;return f?.message&&[400,403,409].includes(f.status??0)?f.message:fallback;};
/** How often to look again while the lead is writing its answer. */
const ANSWER_POLL=3000;

/** `loading` and `none` (no access, or access ended) both mean no composer and no review controls. */
type Access=client.WorkspaceRole|'loading'|'none';
const canAct=(access:Access)=>access==='owner'||access==='editor';

/** `ticketId` is a deep link (an alert or a shared link). It only ever opens a ticket the signed-in person's own list contains; any other
 *  id, a hidden one, one from another workspace or one that never existed, gets the same neutral note. */
export function WorkspaceScreen({projectId,ticketId}:{projectId:string;ticketId?:string}){
  const s=useStyles(),c=useTheme(),pane=useAdaptiveFrame();
  const [workspace,setWorkspace]=useState<client.Workspace|null>(null);
  const [access,setAccess]=useState<Access>('loading');
  const [tickets,setTickets]=useState<client.WorkspaceTicket[]|null>(null);
  const [offline,setOffline]=useState(false),[tick,setTick]=useState(0),[ended,setEnded]=useState(false),[refreshing,setRefreshing]=useState(false);
  const [agents,setAgents]=useState<client.WorkspaceAgent[]|null>(null),[doneOpen,setDoneOpen]=useState(false);
  const [openId,setOpenId]=useState<string|null>(null),[linked,setLinked]=useState<'pending'|'opened'|'unavailable'>('pending');
  const [draft,setDraft]=useState(''),[sending,setSending]=useState(false),[sendError,setSendError]=useState('');
  const [lead,setLead]=useState<client.WorkspaceLead|null>(null);
  /** The server's own answer: may this person start and stop work here (the project's owner or an admin). */
  const [control,setControl]=useState(false);
  const sendingNow=useRef(false);
  // The server says a ticket here changed: refresh now rather than at the next 30-second poll.
  const liveState=useLiveRefresh(useCallback(()=>setTick(n=>n+1),[]),projectId);
  const revoke=useCallback(()=>{setAccess('none');setTickets(null);setOpenId(null);setDraft('');setWorkspace(null);setLead(null);setControl(false);setEnded(true);},[]);
  /** True when access has really ended. A 403 can also be the server refusing one action, so the person's own list decides: still in it, they stay and read why. */
  const lost=useCallback(async(failure:unknown):Promise<boolean>=>{
    if(!isAuth(failure))return false;
    if((failure as {status?:number}).status===403){
      const still=await client.workspaces().then(all=>all.find(w=>w.id===projectId),again=>isAuth(again)?undefined:null);
      if(still){setWorkspace(still);setAccess(still.role);}
      if(still!==undefined)return false;
    }
    revoke();return true;
  },[projectId,revoke]);
  useEffect(()=>{
    let live=true;
    async function refresh(){
      try{
        const all=await client.workspaces();
        if(!live)return;
        const mine=all.find(w=>w.id===projectId);
        if(!mine){revoke();return;}
        setWorkspace(mine);setAccess(mine.role);setEnded(false);
        const list=await client.workspaceTickets(projectId,mine.name);
        if(live){setTickets(list);setOffline(false);if(ticketId)setLinked(prev=>prev!=='pending'?prev:list.some(t=>t.id===ticketId)?'opened':'unavailable');}
        // Null for a project whose work is not on the shared server. A failed read keeps what was shown; the next refresh tries again.
        const said=await Promise.resolve().then(()=>client.workspaceLead(projectId)).catch(()=>undefined);
        if(live&&said!==undefined)setLead(said);
        // A failed or unsupported read offers no control; the server refuses anyway.
        const may=await Promise.resolve().then(()=>client.workspaceControl(projectId)).catch(()=>false);
        if(live)setControl(may===true);
        // The always-on agents are an extra: an older server, a storage without them or no access to them leaves this block out and never fails the list.
        const found=await Promise.resolve().then(()=>client.workspaceAgents(projectId)).catch(()=>null);
        if(live)setAgents(found??null);
      }catch(failure){
        if(!live)return;
        if(isAuth(failure))revoke();
        else{setOffline(true);}
      }finally{if(live)setRefreshing(false);}
    }
    void refresh();
    const timer=setInterval(()=>{if(AppState.currentState!=='background')void refresh();},30000);
    const sub=AppState.addEventListener('change',st=>{if(st==='active')void refresh();});
    return()=>{live=false;clearInterval(timer);sub?.remove();};
  },[projectId,tick,revoke,ticketId]);
  useEffect(()=>{if(linked==='opened'&&ticketId)setOpenId(ticketId);},[linked,ticketId]);
  // Tickets announce their changes; the lead's typing does not, so look again until its answer is there.
  useEffect(()=>{
    if(!lead?.answering||offline)return;
    const again=setTimeout(()=>{if(AppState.currentState!=='background')void client.workspaceLead(projectId).then(setLead,()=>setLead(v=>v&&{...v}));},ANSWER_POLL);
    return()=>clearTimeout(again);
  },[lead,offline,projectId]);
  const acting=canAct(access)&&!offline;
  const groups=groupTickets(tickets??[]);
  const plan=tickets?orchestrationOf(tickets,agents):null;
  const pull=useCallback(()=>{setRefreshing(true);setTick(n=>n+1);},[]);
  /** The lead answers at the top of the list, out of sight of someone who has scrolled down to the tickets. */
  const top=useRef<ComponentRef<typeof ScrollView>>(null);
  async function send(){
    const text=draft.trim();
    if(!text||sendingNow.current||!acting)return;
    sendingNow.current=true;setSending(true);setSendError('');
    try{await client.createWorkspaceRequest(projectId,text);setDraft('');setTick(n=>n+1);top.current?.scrollTo({y:0});}
    catch(failure){if(!await lost(failure))setSendError(refusal(failure,'Could not send this request. Check your access and try again.'));}
    finally{sendingNow.current=false;setSending(false);}
  }
  const open=tickets?.find(t=>t.id===openId)??null;
  const wide=pane.rail>0;
  const detail=open?<Detail key={open.id} projectId={projectId} ticket={open} all={tickets??[]} agents={agents} access={access} control={control} offline={offline} onChanged={()=>setTick(n=>n+1)} onLost={lost}/>:null;
  const toggle=(t:client.WorkspaceTicket)=>setOpenId(openId===t.id?null:t.id);
  const list=<ScrollView ref={top} testID="workspace-list" style={wide?{width:pane.rail,flexGrow:0}:{flex:1}} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={c.muted}/>}>
    <Text accessibilityRole="header" style={s.title} numberOfLines={2}>{workspace?.name??'Workspace'}</Text>
    {ended?<Text accessibilityRole="alert" style={s.alert}>Your access to this workspace has ended. Ask the team owner if this is a mistake.</Text>:null}
    {offline&&!ended?<Offline onRetry={()=>setTick(n=>n+1)}/>:null}
    {liveState==='down'&&!offline&&!ended?<Text style={s.muted}>Live updates paused. Reconnecting; this list still refreshes every 30 seconds.</Text>:null}
    {linked==='unavailable'&&!ended?<Text accessibilityRole="alert" style={s.muted}>That ticket isn’t available here.</Text>:null}
    {tickets===null&&!offline&&!ended?<ActivityIndicator/>:null}
    {plan&&plan.total?<Strip plan={plan}/>:null}
    {lead&&workspace?.signInAgain&&canAct(access)?<Text accessibilityRole="alert" style={s.alert}>To approve work here, sign out and sign in again. This phone signed in before the app could approve work on a shared server.</Text>:null}
    {lead&&(lead.ask||lead.plan)?<LeadBlock projectId={projectId} lead={lead} access={access} offline={offline} onChanged={()=>setTick(n=>n+1)} onLost={lost}/>:null}
    {groups.map(g=>{
      const isDone=g.id==='done',expanded=!isDone||doneOpen||g.items.some(t=>t.id===openId);
      return <Animated.View key={g.id} layout={rowLayout} style={s.group}>
        {isDone?<Pressable accessibilityRole="button" accessibilityLabel={`${g.title}, ${g.items.length}`} accessibilityState={{expanded}} onPress={()=>setDoneOpen(v=>!v)} style={s.sectionRow}>
          <Text accessibilityRole="header" style={s.section}>{g.title} · {g.items.length}</Text><Icon name={expanded?'chevU':'chevD'} size={16} color={c.muted}/>
        </Pressable>:<Text accessibilityRole="header" style={s.section}>{g.title} · {g.items.length}</Text>}
        {expanded?g.items.map(t=><View key={t.id} style={{gap:space.s}}>
          <TicketRow ticket={t} on={openId===t.id} onPress={()=>toggle(t)}/>
          {!wide&&open?.id===t.id?detail:null}
        </View>):null}
      </Animated.View>;
    })}
    {agents&&agents.length?<AgentsBlock agents={agents}/>:null}
    {tickets?.length===0?<Text style={s.muted}>Nothing here yet.{acting?' Describe a result below to get started.':''}</Text>:null}
  </ScrollView>;
  return <View testID="workspace-frame" ref={pane.ref} onLayout={pane.onLayout} style={s.page}><KeyboardFit style={s.page} offset={pane.frame.y}>
    <View style={[s.panes,{paddingLeft:pane.safe.left,paddingRight:pane.safe.right}]}>
      {list}
      {wide?<ScrollView testID="workspace-detail" style={{flex:1}} contentContainerStyle={s.content}>{detail??<Text style={s.muted}>Choose a ticket to see its progress, evidence and review.</Text>}</ScrollView>:null}
    </View>
    {access==='loading'||ended?null
      :acting?<View testID="workspace-composer" style={[s.composer,{marginBottom:Math.max(space.m,pane.safe.bottom),marginLeft:Math.max(space.m,pane.safe.left),marginRight:Math.max(space.m,pane.safe.right)}]}>
        <TextInput multiline accessibilityLabel="Describe the result you want" placeholder="Describe the result you want" placeholderTextColor={c.muted} value={draft} onChangeText={setDraft} editable={!sending} maxLength={3000} style={s.input}/>
        <Pressable accessibilityRole="button" accessibilityLabel="Send request" accessibilityState={{disabled:!draft.trim()||sending}} disabled={!draft.trim()||sending} onPress={()=>void send()} style={[s.send,!draft.trim()&&{opacity:.4}]}><Icon name="up" size={20} color={c.background}/></Pressable>
      </View>
      :offline?null:<Text testID="workspace-composer-note" style={[s.muted,{padding:space.margin,paddingBottom:Math.max(space.margin,pane.safe.bottom)}]}>You can read this workspace. Ask an editor to make requests.</Text>}
    {sendError?<Text accessibilityRole="alert" style={[s.error,{paddingHorizontal:space.margin}]}>{sendError}</Text>:null}
  </KeyboardFit></View>;
}

const toneColor=(c:ReturnType<typeof useTheme>,tone:Tone)=>({accent:c.accent,warning:c.warning,danger:c.danger,success:c.success,muted:c.faint})[tone];
function TicketRow({ticket,on,onPress}:{ticket:client.WorkspaceTicket;on:boolean;onPress():void}){
  const s=useStyles(),c=useTheme(),st=statusOf(ticket);
  return <Animated.View layout={rowLayout} entering={rowEnter} exiting={rowExit}>
    <Pressable accessibilityRole="button" accessibilityLabel={'Open '+(ticket.key?ticket.key+' ':'')+ticket.title} accessibilityValue={{text:st.label}} accessibilityState={{expanded:on}} onPress={onPress} style={({pressed})=>[s.ticket,pressed&&{opacity:.7}]}>
      <View style={[s.dot,{backgroundColor:toneColor(c,st.tone)}]}/>
      <View style={{flex:1,gap:2}}>{ticket.key?<Text style={s.muted}>{ticket.key}</Text>:null}<Text numberOfLines={2} style={s.name}>{ticket.title}</Text><Text style={[s.muted,s.statusText]}>{st.label}</Text></View>
      <Icon name={on?'chevU':'chevD'} size={16} color={c.muted}/>
    </Pressable>
  </Animated.View>;
}

/** Where the work stands, counted from what the server returned: tickets done of all, what is moving, what waits on you, and (when the server
 *  reports its always-on agents) how many are active and what they have cost today. Nothing is estimated and nothing is shown that is not known. */
function Strip({plan}:{plan:ReturnType<typeof orchestrationOf>}){
  const s=useStyles(),c=useTheme();
  const pct=plan.total?Math.round(plan.done/plan.total*100):0;
  const ag=plan.agents;
  const bits=[`${plan.working} working now`,plan.needYou?`${plan.needYou} waiting on you`:null,
    ag?`${ag.active} of ${ag.total} always-on ${ag.total===1?'agent':'agents'} active`:null,
    ag?`Agents today ${money(ag.costTodayMicro)}${ag.capMicro?` of ${money(ag.capMicro)} cap`:''}`:null].filter((x):x is string=>!!x);
  return <Animated.View layout={rowLayout} testID="workspace-strip" accessible accessibilityLabel={`Progress: ${plan.done} of ${plan.total} tickets done. ${bits.join('. ')}`} style={s.strip}>
    <View style={s.stripTop}><Text style={s.stripMain}>{plan.done} of {plan.total} done</Text><Text style={s.muted}>{pct}%</Text></View>
    <View style={s.bar}><View style={[s.barFill,{width:`${pct}%`,backgroundColor:c.success}]}/></View>
    <View style={s.chips}>{bits.map(b=><View key={b} style={s.chip}><Text style={s.chipText}>{b}</Text></View>)}</View>
  </Animated.View>;
}

/** Read only. Starting, pausing and the wake rules stay with the owners on the web and the desktop app. */
function AgentsBlock({agents}:{agents:client.WorkspaceAgent[]}){
  const s=useStyles();
  return <Animated.View layout={rowLayout} testID="workspace-agents" style={s.group}>
    <Text accessibilityRole="header" style={s.section}>Always-on agents · {agents.length}</Text>
    {agents.map(a=>{
      const wake=a.nextWake?`Wakes ${untilWake(a.nextWake.at)}${a.nextWake.reason==='quiet-hours-end'?' (quiet hours end)':''}`:null;
      const cost=`${money(a.costTodayMicro)} today${a.dailyCapMicro!==null?` of ${money(a.dailyCapMicro)}`:''}`;
      const doing=a.doingNow?a.doingNow.title:null;
      return <View key={a.id} accessible accessibilityLabel={[a.name,AGENT_LABEL[a.state],doing?`working on ${doing}`:null,wake,cost].filter(Boolean).join(', ')} style={s.agent}>
        <View style={s.stripTop}><Text numberOfLines={1} style={[s.name,{flex:1}]}>{a.name}</Text><View style={s.chip}><Text style={s.chipText}>{AGENT_LABEL[a.state]}</Text></View></View>
        {doing?<Text numberOfLines={2} style={s.body}>{doing}</Text>:null}
        <Text style={s.muted}>{[wake,cost].filter(Boolean).join(' · ')}</Text>
      </View>;
    })}
  </Animated.View>;
}

/** What the lead last answered and the plan that waits. The rows are what the server holds, so what a person reads here is what gets applied. */
function LeadBlock({projectId,lead,access,offline,onChanged,onLost}:{projectId:string;lead:client.WorkspaceLead;access:Access;offline:boolean;onChanged():void;onLost(failure:unknown):Promise<boolean>}){
  const s=useStyles(),c=useTheme();
  const [busy,setBusy]=useState<'apply'|'dismiss'|null>(null),[message,setMessage]=useState<{text:string;bad:boolean;ask:string|null}|null>(null);
  const pending=useRef(false),plan=lead.plan;
  async function decide(decision:'apply'|'dismiss'){
    if(!plan||pending.current||offline)return;
    pending.current=true;setBusy(decision);setMessage(null);
    try{await client.decideLeadPlan(projectId,plan.key,decision);setMessage({text:decision==='apply'?'Plan applied.':'Plan dismissed.',bad:false,ask:lead.ask});}
    catch(failure){if(await onLost(failure))return;setMessage({text:refusal(failure,'Could not confirm your decision. Reload and check the plan.'),bad:true,ask:lead.ask});}
    finally{pending.current=false;setBusy(null);}
    onChanged();
  }
  return <Animated.View layout={rowLayout} testID="workspace-lead" style={s.group}>
    <Text accessibilityRole="header" style={s.section}>Project lead</Text>
    <View style={s.agent}>
      {lead.ask?<Text style={s.muted} numberOfLines={4}>Asked: {lead.ask}</Text>:null}
      {lead.reply?<Markdown text={lead.reply}/>:null}
      {lead.answering?<View style={s.answering}><ActivityIndicator size="small" color={c.muted}/><Text accessibilityLiveRegion="polite" style={s.muted}>The lead is answering…</Text></View>:null}
      {lead.problem&&!lead.answering?<Text accessibilityRole="alert" style={s.error}>The lead could not answer. {lead.problem}</Text>:null}
    </View>
    {plan?<View testID="workspace-plan" style={s.detail}>
      <Text style={s.name}>Plan: {plan.summary}</Text>
      {plan.request&&plan.request!==lead.ask?<Text style={s.muted} numberOfLines={3}>For: {plan.request}</Text>:null}
      {plan.rows.map((r,i)=><View key={i} style={{gap:2}}>
        <Text style={s.body}>{i+1}. {r.title}{r.check?' (independent check)':''}</Text>
        {r.ask?<Text style={s.muted} numberOfLines={4}>{r.ask}</Text>:null}
        <Text style={s.muted}>{[r.who,r.urgent,r.after].filter(Boolean).join(' · ')}</Text>
      </View>)}
      {lead.held?<Text style={s.muted}>{lead.held==='budget'?'The monthly budget is used up. The tickets are created, but nothing starts until a person raises it.':'The project is paused. The tickets are created, but nothing starts until a person resumes it.'}</Text>:null}
      {offline?<Text style={s.muted}>You’re offline. Reconnect to decide on this plan.</Text>:<>
        {lead.canApply?<Button label="Apply plan" kind="primary" disabled={busy!==null} busy={busy==='apply'} onPress={()=>void decide('apply')}/>
          :<Text style={s.muted}>{access==='viewer'?'You have view-only access to this project. Its owner or an admin applies the plan.':'Only the project’s owner or an admin can apply a plan, because it starts work. Ask them.'}</Text>}
        {canAct(access)?<Button label="Dismiss" kind="secondary" disabled={busy!==null} busy={busy==='dismiss'} onPress={()=>void decide('dismiss')}/>:null}</>}
      {lead.morePlans?<Text style={s.muted}>{lead.morePlans===1?'1 older plan also waits.':`${lead.morePlans} older plans also wait.`}</Text>:null}
    </View>:null}
    {message&&message.ask===lead.ask?<Text accessibilityRole="alert" style={message.bad?s.error:s.muted}>{message.text}</Text>:null}
  </Animated.View>;
}

/** The tickets the server lets a person cancel: nothing has been handed in for them yet (13-1430). */
const CANCELLABLE=new Set(['todo','backlog','blocked']);
/** Cancel one open ticket, or restart a cancelled one, for the people the server lets start and stop work. One confirm before a cancel;
 *  a refusal is said in the server's own words and the list reloads. Nothing is offered for a ticket in review or done. */
function TicketControl({projectId,ticket,control,offline,onChanged,onLost}:{projectId:string;ticket:client.WorkspaceTicket;control:boolean;offline:boolean;onChanged():void;onLost(failure:unknown):Promise<boolean>}){
  const s=useStyles();
  const [asking,setAsking]=useState(false),[busy,setBusy]=useState(false),[said,setSaid]=useState<{text:string;bad:boolean}|null>(null);
  const pending=useRef(false);
  const cancelled=ticket.state==='cancelled',cancellable=CANCELLABLE.has(ticket.state);
  if(!control||(!cancelled&&!cancellable))return said?<Text accessibilityRole="alert" style={said.bad?s.error:s.muted}>{said.text}</Text>:null;
  async function act(command:'cancel'|'restart'){
    if(pending.current||offline)return;
    pending.current=true;setBusy(true);setSaid(null);
    try{
      await (command==='cancel'?client.cancelWorkspaceTicket:client.restartWorkspaceTicket)(projectId,ticket.id);
      setSaid({text:command==='cancel'?'Cancelled. Nothing more is charged for it.':'Restarted: back on the board for a worker.',bad:false});
    }catch(failure){
      if(await onLost(failure))return;
      setSaid({text:refusal(failure,'Could not confirm that. Check your connection and reload the ticket.'),bad:true});
    }finally{pending.current=false;setBusy(false);setAsking(false);onChanged();}
  }
  return <View testID="ticket-control" style={{gap:space.s}}>
    {offline?<Text style={s.muted}>You’re offline. Reconnect to cancel or restart this ticket.</Text>
      :cancelled?<Button label="Restart ticket" kind="secondary" disabled={busy} busy={busy} onPress={()=>void act('restart')}/>
      :asking?<>
        <Text style={s.body}>Stop this ticket? A worker already on it is stopped and nothing more is charged. You can restart it later.</Text>
        <Button label="Cancel this ticket" kind="danger" disabled={busy} busy={busy} onPress={()=>void act('cancel')}/>
        <Button label="Keep it" kind="secondary" disabled={busy} onPress={()=>setAsking(false)}/></>
      :<Button label="Cancel ticket…" kind="secondary" disabled={busy} onPress={()=>{setSaid(null);setAsking(true);}}/>}
    {said?<Text accessibilityRole="alert" style={said.bad?s.error:s.muted}>{said.text}</Text>:null}
  </View>;
}

function Detail({projectId,ticket,all,agents,access,control,offline,onChanged,onLost}:{projectId:string;ticket:client.WorkspaceTicket;all:client.WorkspaceTicket[];agents:client.WorkspaceAgent[]|null;access:Access;control:boolean;offline:boolean;onChanged():void;onLost(failure:unknown):Promise<boolean>}){
  const s=useStyles(),c=useTheme();
  const [data,setData]=useState<client.WorkspaceReview|null>(null),[note,setNote]=useState(''),[confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[tick,setTick]=useState(0);
  const pending=useRef(false);
  const [files,setFiles]=useState<client.WorkspaceFile[]>([]),[fileNote,setFileNote]=useState(''),[opening,setOpening]=useState<string|null>(null);
  const load=useCallback(()=>setTick(n=>n+1),[]);
  useEffect(()=>{
    let live=true;
    client.workspaceReview(projectId,ticket.id).then(v=>{if(live)setData(v);},async failure=>{if(live&&!await onLost(failure))setMessage(refusal(failure,'Could not load this ticket. Check your connection and reopen it.'));});
    return()=>{live=false;};
  },[projectId,ticket.id,ticket.revision,tick,onLost]);
  // Files are listed apart from the review: a ticket without any, or a server that cannot list them, still shows its evidence and review.
  useEffect(()=>{
    let live=true;
    client.workspaceFiles(projectId,ticket.id).then(v=>{if(live)setFiles(v);},failure=>{if(live)void onLost(failure);});
    return()=>{live=false;};
  },[projectId,ticket.id,ticket.revision,tick,onLost]);
  /** The server makes a one-use link for this person; the system browser downloads it, which is the phone's own save and share flow. */
  async function openFile(file:client.WorkspaceFile){
    if(opening||offline)return;
    setOpening(file.id);setFileNote('');
    try{await Linking.openURL(await client.hostedFileLink(file.id));}
    catch(failure){
      if(await onLost(failure))return;
      setFileNote((failure as {status?:number}|null)?.status===404?'This file is no longer available.':'Could not open this file. Check your connection and try again.');
      load();
    }finally{setOpening(null);}
  }
  async function decide(decision:'approve'|'request_changes'){
    const review=data?.review;
    if(!review||pending.current||offline||!canAct(access))return;
    const said=note.trim()||(review.problem&&decision==='request_changes'?RETRY_NOTE:'');
    if(decision==='request_changes'&&!said)return;
    pending.current=true;setBusy(true);setMessage('');
    try{
      await client.decideWorkspaceReview(projectId,ticket.id,{decision,note:said,freshness:review.freshness});
      setNote('');setConfirming(false);setMessage(decision==='approve'?'Approved.':review.problem?'Sent back to try again.':'Sent back with your note.');onChanged();load();
    }catch(failure){
      setConfirming(false);
      if(await onLost(failure))return;
      setMessage((failure as {code?:string}).code==='stale'?'This review changed while you were looking. We reloaded it; check it before deciding.':refusal(failure,'Could not confirm your decision. Reload and check the current review.'));
      load();
    }finally{pending.current=false;setBusy(false);}
  }
  const review=data?.review,disagree=review?.conflicts??[],unexplained=disagree.length>0&&note.trim().length<3,readOnly=access==='viewer',unknown=access==='loading'||access==='none';
  // An always-on agent files its tickets under an account, like a person: only a match says who it is, so no match says nothing.
  const holder=agents?.find(a=>a.doingNow?.taskId===ticket.id||(!!a.account&&a.account===ticket.ownerId));
  const owner=holder?`${holder.name} (always-on agent)`:ticket.owner==='agent'?'an agent':null;
  const needs=(ticket.dependencies??[]).map(id=>{const t=all.find(x=>x.id===id);return t?{id,text:(t.key?t.key+' ':'')+t.title,done:statusOf(t).group==='done'}:{id,text:'A ticket you can’t see',done:false};});
  return <Animated.View entering={rowEnter} exiting={rowExit} layout={rowLayout} style={s.detail}>
    <Text style={s.name} numberOfLines={3}>{ticket.title}</Text>
    {ticket.acceptance?<><Text style={s.label}>What was asked</Text><Text style={s.body} numberOfLines={12}>{ticket.acceptance}</Text></>:null}
    <Text style={s.label}>Progress</Text>
    <Text style={s.body}>{statusOf(ticket).label}{review?` · ${review.kind==='approval'?'Approval':'Review'} ${review.stage} of ${review.stages}`:''}</Text>
    {owner?<Text style={s.muted}>{ticket.state==='verified'||(review&&!review.problem)?'Done by':'Held by'} {owner}</Text>:null}
    <TicketControl projectId={projectId} ticket={ticket} control={control} offline={offline} onChanged={onChanged} onLost={onLost}/>
    {needs.length?<><Text style={s.label}>Waits on</Text>{needs.map(n=><Text key={n.id} style={n.done?s.muted:s.body}>{n.done?'Done · ':'Not done · '}{n.text}</Text>)}</>:null}
    {review?.lastDecision?<Text style={s.muted}>{review.lastDecision}</Text>:null}
    <Text style={s.label}>Evidence</Text>
    {data===null?<ActivityIndicator/>:data.evidence.summary.length||data.evidence.files.length?<>
      {data.evidence.summary.map(line=><Text key={line} style={s.body}>{line}</Text>)}
      {data.evidence.files.slice(0,MAX_FILES).map(f=><Text key={f.path} numberOfLines={1} ellipsizeMode="middle" style={s.file}>{f.path}</Text>)}
      {data.evidence.files.length>MAX_FILES?<Text style={s.muted}>and {data.evidence.files.length-MAX_FILES} more</Text>:null}
    </>:<Text style={s.muted}>No evidence recorded yet.</Text>}
    {files.length?<>
      <Text style={s.label}>Files</Text>
      {files.map(f=><View key={f.id} style={s.fileRow}>
        <View style={{flex:1}}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={s.file}>{f.name}</Text>
          <Text style={s.muted}>{f.state==='stored'?sizeLabel(f.size)+' · sha '+f.sha256.slice(0,12):f.state==='too-large'?'Too large, not kept ('+sizeLabel(f.size)+')':'Removed'}</Text>
        </View>
        {f.state==='stored'?<Button label="Open or save" small kind="tint" disabled={offline||opening!==null} busy={opening===f.id} onPress={()=>void openFile(f)}/>:null}
      </View>)}
      {fileNote?<Text accessibilityRole="alert" style={s.error}>{fileNote}</Text>:null}
    </>:null}
    <Text style={s.label}>Review</Text>
    {!review?<Text style={s.muted}>Nothing is waiting on you here.</Text>
      :unknown?<Text style={s.muted}>Checking your access…</Text>
      :readOnly?<Text style={s.muted}>You can read this workspace, but only an editor can decide.</Text>
      :offline?<Text style={s.muted}>You’re offline. Reconnect to approve or send this back.</Text>
      :<>
        {review.feedback?<Text style={s.muted}>{review.feedback}</Text>:null}
        {review.problem?<Text accessibilityRole="alert" style={s.error}>The run did not finish. {review.problem} There is no result to approve.</Text>:null}
        {disagree.map(x=><Text key={x.source+'|'+x.key} style={s.body}>Tickets disagree on {x.key}. This one reports {x.value} from {x.source}. {x.others.map(o=>`${o.tickets.map(t=>`“${t}”`).join(', ')} ${o.tickets.length===1?'reports':'report'} ${o.value}`).join('; ')}.</Text>)}
        {disagree.length?<Text style={s.muted}>Approving keeps this ticket’s {disagree.length===1?'value':'values'} and needs the reason. If the other value is right, request changes instead.</Text>:null}
        <TextInput accessibilityLabel="Review note" placeholder={review.problem?'Note for the next attempt (optional)':disagree.length?'Why this value stands, or what to change':'Add a review note'} placeholderTextColor={c.muted} multiline maxLength={disagree.length?600:4000} editable={!busy} value={note} onChangeText={setNote} style={s.note}/>
        {review.problem?<Button label="Try again" kind="primary" disabled={busy} busy={busy} onPress={()=>void decide('request_changes')}/>:<>
        {confirming?<Button label="Confirm approval" kind="primary" disabled={busy||unexplained} busy={busy} onPress={()=>void decide('approve')}/>
          :<Button label="Approve" kind="primary" disabled={busy||unexplained} onPress={()=>setConfirming(true)}/>}
        <Button label="Request changes" kind="secondary" disabled={busy||!note.trim()} onPress={()=>void decide('request_changes')}/></>}
      </>}
    {message?<Text accessibilityRole="alert" style={message.startsWith('Approved')||message.startsWith('Sent')?s.muted:s.error}>{message}</Text>:null}
  </Animated.View>;
}

const useStyles=themed(c=>StyleSheet.create({
  page:{flex:1,backgroundColor:c.background},panes:{flex:1,flexDirection:'row'},alert:{...type.subhead,color:c.text,backgroundColor:c.warningTint,borderRadius:radius.well,padding:space.m},
  content:{width:'100%',maxWidth:640,alignSelf:'center',padding:space.margin,gap:space.m,paddingBottom:space.xl},
  title:{...type.title1,color:c.text},section:{...type.footnote,color:c.muted,fontWeight:'600',marginTop:space.m},
  muted:{...type.footnote,color:c.muted},body:{...type.subhead,color:c.text},error:{...type.footnote,color:c.danger},
  row:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.card,padding:space.l,minHeight:64},
  badge:{width:40,height:40,borderRadius:12,backgroundColor:c.accentTint,alignItems:'center',justifyContent:'center'},badgeText:{...type.headline,color:c.accent},
  name:{...type.headline,color:c.text,flexShrink:1},group:{gap:space.s},sectionRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:44},statusText:{fontWeight:'600'},
  strip:{backgroundColor:c.surface,borderRadius:radius.well,padding:space.l,gap:space.s},stripTop:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:space.s},stripMain:{...type.headline,color:c.text},
  bar:{height:6,borderRadius:3,backgroundColor:c.fill,overflow:'hidden'},barFill:{height:6,borderRadius:3},chips:{flexDirection:'row',flexWrap:'wrap',gap:space.s},chip:{backgroundColor:c.fill,borderRadius:12,paddingHorizontal:10,paddingVertical:4},chipText:{...type.footnote,color:c.text},
  answering:{flexDirection:'row',alignItems:'center',gap:space.s},
  agent:{backgroundColor:c.surface,borderRadius:radius.well,padding:space.l,gap:space.xs,minHeight:56},pill:{backgroundColor:c.warningTint,borderRadius:12,paddingHorizontal:9,paddingVertical:2},pillText:{...type.footnote,color:c.warning,fontWeight:'700'},
  notice:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.well,padding:space.m},
  ticket:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.well,padding:space.l,minHeight:56},dot:{width:10,height:10,borderRadius:5},
  detail:{backgroundColor:c.raised,borderRadius:radius.well,padding:space.l,gap:space.s},label:{...type.footnote,color:c.muted,fontWeight:'600',marginTop:space.s},
  file:{...type.code,color:c.text},fileRow:{flexDirection:'row',alignItems:'center',gap:space.m},note:{...type.body,color:c.text,backgroundColor:c.surface,borderRadius:radius.well,padding:space.m,minHeight:72,textAlignVertical:'top'},
  composer:{flexDirection:'row',alignItems:'flex-end',gap:space.s,backgroundColor:c.surface,borderRadius:26,margin:space.m,padding:7},
  input:{flex:1,...type.body,color:c.text,padding:10,maxHeight:140},send:{width:44,height:44,borderRadius:22,backgroundColor:c.text,alignItems:'center',justifyContent:'center'},
}));
