import {TicketLanes,TicketReview,ticketsIn,type TicketLane} from '../components/TicketReview';
import {AgentAvatar} from '../components/AgentAvatar';
import {useEffect, useRef, useState, type ReactElement} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {TAB_BAR_SPACE} from '../components/GlassTabBar';
import {Icon} from '../components/Icon';
import {ApprovalCard} from '../components/ApprovalCard';
import {QuestionCard} from '../components/QuestionCard';
import {KeyboardFit} from '../components/KeyboardFit';
import {useAccess, useNeeds} from '../hooks';
import {offlineOf} from '../offline/connection';
import type {MobileMethods, MobileProjectTask} from '../shared';
import {radius, space, themed, touch, type, useTheme} from '../theme';
import {clock} from '../time';
import type {ChatSource} from './ChatsScreen';

const stateLabels: Record<MobileProjectTask['state'], string> = {
  backlog:'Backlog', todo:'To do', running:'Running', 'needs-input':'Needs input', blocked:'Blocked',
  review:'In review', implemented:'Implemented', verified:'Verified', failed:'Failed', cancelled:'Cancelled',
};
type OpenChat = (chatId: string, computerId: string) => void;
type Project = MobileMethods['projects.list']['result']['projects'][number];
type Result = MobileMethods['projects.tasks']['result'];

export function ProjectSwitcher({tasks, select}: {tasks:boolean; select(tasks:boolean):void}) {
  const styles = useStyles();
  return <View style={styles.switcher}>
    {['Conversations','Tasks'].map((label,index) => {
      const selected = tasks === (index === 1);
      return <Pressable key={label} accessibilityRole="tab" accessibilityState={{selected}}
        onPress={() => select(index === 1)} style={[styles.option,selected && styles.selected]}>
        <Text style={[styles.optionText,selected && styles.strong]}>{label}</Text>
      </Pressable>;
    })}
  </View>;
}

export function ProjectTasks({sources, header, onOpen, initialProjectId}: {sources:ChatSource[]; header:ReactElement; onOpen:OpenChat; initialProjectId?:string}) {
  const styles = useStyles();
  return <KeyboardFit style={{flex:1}}><ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    {header}
    {sources.map(source => <ComputerTasks key={source.id} source={source} onOpen={onOpen} initialProjectId={initialProjectId}/>)}
  </ScrollView></KeyboardFit>;
}

function ComputerTasks({source,onOpen,initialProjectId}:{source:ChatSource;onOpen:OpenChat;initialProjectId?:string}) {
  const {connection,name,id} = source;
  const styles = useStyles(), c = useTheme();
  const [revision,refresh] = useState(0);
  const [selected,select] = useState<string|null>(null);
  const [list,setList] = useState<Project[]>();
  const [result,setResult] = useState<Result>();
  const [error,setError] = useState('');
  const [lane,setLane]=useState<TicketLane>('All');
  const [ticket,selectTicket]=useState<string>();
  const filtered=ticketsIn(result?.tasks??[],lane);
  const opened=result?.tasks.find(task=>task.id===ticket);
  const [limit,setLimit] = useState(20);
  const didSelectInitial=useRef<string|undefined>(undefined);
  const offline = connection.closed || Boolean(offlineOf(connection));
  const canAct = useAccess(connection) === 'act' && !offline;
  const watching = !offline && !!result?.tasks.some(t => t.run?.chatId && (t.state === 'needs-input' || t.run.status === 'running'));
  const decisions = useNeeds(connection, watching);
  const [change, changed] = useState(0);
  useEffect(() => {
    if (!selected || offline) return;
    // Follow status changes, not the timestamp of every streamed chunk.
    let signature: string | undefined;
    return connection.on(event => {
      if (event.type === 'needs' && watching) changed(n => n + 1);
      if (event.type === 'chats') {
        const next = event.chats.filter(c => c.projectId === selected).map(c => c.id+'='+c.status).sort().join(',');
        if (next !== signature) changed(n => n + 1);
        signature = next;
      }
    });
  }, [connection, watching, selected, offline]);

  useEffect(() => {
    let live = true;
    setList(undefined); setResult(undefined); setError('');
    if (offline) return;
    void connection.call('projects.list', {}).then(({projects}) => {
      if (live) { setList(projects); if(initialProjectId&&didSelectInitial.current!==initialProjectId&&projects.some(project=>project.id===initialProjectId)){select(initialProjectId);didSelectInitial.current=initialProjectId;} }
    }, cause => {
      if (live) setError(cause?.code === 'bad-request'
        ? 'Update Muster on this computer to browse tasks. Conversations are still available.'
        : 'Could not load projects. Check the connection and retry.');
    });
    return () => { live = false; };
  }, [connection, revision, offline, initialProjectId]);

  useEffect(() => {
    let live = true;
    if (offline || !selected || !list?.some(project=>project.id === selected)) return;
    void connection.call('projects.tasks', {projectId:selected}).then(response => {
      if (live) { setResult(response); setError(''); }
    }, () => {
      if (live) setError('Could not load tasks. Refresh to check the project on this computer.');
    });
    return () => { live = false; };
  }, [connection, list, selected, offline, change]);

  return <View style={styles.group}>
    <View style={styles.line}>
      <Text style={[styles.name,styles.flex]}>{name}</Text>
      {!offline && <Pressable accessibilityRole="button" accessibilityLabel={'Refresh projects on '+name}
        onPress={()=>refresh(value=>value+1)} style={styles.action}><Text style={styles.link}>{error?'Retry':'Refresh'}</Text></Pressable>}
    </View>
    {offline ? <Text style={styles.note}>Offline · Reconnect to read tasks on this computer.</Text>
      : error ? <Text accessibilityRole="alert" style={styles.note}>{error}</Text>
      : !list ? <Text style={styles.note}>Loading projects…</Text>
      : !list.length ? <Text style={styles.note}>No active projects on this computer.</Text> : null}
    {!offline && list?.map(project => {
      const expanded = project.id === selected;
      return <View key={project.id} style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} style={styles.line}
          onPress={()=>{setResult(undefined);setError('');setLane('All');selectTicket(undefined);setLimit(20);select(expanded?null:project.id);}}>
          <Icon name="projects" size={20} color={c.accent}/>
          <Text style={[styles.name,styles.flex]}>{project.name}</Text>
          <Icon name={expanded?'chevU':'chevD'} size={18} color={c.muted}/>
        </Pressable>
        {expanded && !error && (!result ? <Text style={styles.note}>Loading tasks…</Text> : <>
          <Text style={styles.note}>Checked {clock(Date.parse(result.checkedAt))}</Text>
          {decisions.error && <Text accessibilityRole="alert" style={styles.note}>Could not load pending requests. Open the run to check.</Text>}
          {!result.tasks.length && <Text style={styles.note}>No tasks yet.</Text>}
          {result.tasks.length>0&&<TicketLanes tasks={result.tasks} lane={lane} onSelect={next=>{setLimit(20);setLane(next);}}/>}
          {opened&&<TicketReview key={opened.id} projectId={project.id} task={opened} connection={connection} onDecided={()=>changed(n=>n+1)} close={()=>selectTicket(undefined)} onOpen={chatId=>onOpen(chatId,id)}/>}
          {filtered.slice(0,limit).map(task=>{
            const run = task.run, chatId = run?.chatId;
            const attention = ['blocked','needs-input','failed'].includes(task.state);
            return <View key={task.id} style={styles.task}>
              <Pressable accessibilityRole="button" accessibilityLabel={'Open ticket '+(task.key??task.title)} onPress={()=>selectTicket(task.id)} style={styles.line}>
                <AgentAvatar name={task.owner} avatar={task.avatar} size={32}/>
                <View style={styles.flex}>
                  {task.key&&<Text style={styles.meta}>{task.key}</Text>}
                  <Text style={styles.title}>{task.title}</Text>
                </View>
                <Icon name="chevR" size={15} color={c.muted}/>
              </Pressable>
              <Text style={styles.meta}><Text style={{color:attention?c.danger:c.text}}>{stateLabels[task.state]}</Text> · {task.owner}</Text>
              {!!task.blockedBy && <Text style={styles.meta}>Waiting on {task.blockedBy} {task.blockedBy===1?'dependency':'dependencies'}</Text>}
              {run && <Text style={styles.meta}>Latest run · {run.status} · {run.trigger} · {clock(Date.parse(run.startedAt))}</Text>}
              {chatId && (task.state === 'needs-input' || run.status === 'running') && decisions.needs?.filter(need => need.chatId === chatId).map(need => (
                need.kind === 'approval'
                  ? <ApprovalCard key={need.itemId} connection={connection} itemId={need.itemId} canAct={canAct}
                      fallback={need.summary} createdAt={need.createdAt} {...(need.approval ? {approval: need.approval} : {})}/>
                  : <QuestionCard key={need.itemId} connection={connection} itemId={need.itemId} canAct={canAct} questions={need.questions ?? []}/>
              ))}
              {chatId && <Pressable accessibilityRole="button" accessibilityLabel={'Open run for '+task.title+' on '+name}
                onPress={()=>onOpen(chatId,id)} style={styles.action}>
                <Text style={styles.link}>Open run</Text><Icon name="chevR" size={15} color={c.accent}/>
              </Pressable>}
            </View>;
          })}
          {limit<filtered.length && <Pressable accessibilityRole="button" style={styles.action} onPress={()=>setLimit(n=>n+20)}>
            <Text style={styles.link}>Show more tasks</Text>
          </Pressable>}
          {result.truncated && <Text style={styles.note}>More tasks are available on the computer.</Text>}
        </>)}
      </View>;
    })}
  </View>;
}

const useStyles = themed(c => StyleSheet.create({
  page:{paddingBottom:TAB_BAR_SPACE+space.xl},
  group:{marginHorizontal:space.card,marginTop:space.s},
  switcher:{flexDirection:'row',marginHorizontal:space.card,marginBottom:space.s,padding:3,borderRadius:radius.well,backgroundColor:c.fill},
  option:{flex:1,minHeight:touch,alignItems:'center',justifyContent:'center',borderRadius:radius.well-2,paddingHorizontal:space.xs},
  selected:{backgroundColor:c.raised},
  optionText:{...type.subhead,color:c.muted},
  strong:{color:c.strong,fontWeight:'600'},
  line:{flexDirection:'row',alignItems:'center',gap:space.s,minHeight:touch},
  name:{...type.headline,color:c.text},
  flex:{flex:1},
  card:{backgroundColor:c.surface,borderRadius:radius.card,paddingHorizontal:space.l,paddingVertical:space.s,marginBottom:space.s},
  task:{gap:space.xs,borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.border,paddingVertical:space.m},
  title:{...type.body,color:c.strong,fontWeight:'500'},
  meta:{...type.footnote,color:c.muted},
  note:{...type.subhead,color:c.muted,paddingBottom:space.m},
  action:{minHeight:touch,alignSelf:'flex-start',flexDirection:'row',alignItems:'center',gap:space.xs},
  link:{...type.subhead,color:c.accent,fontWeight:'600'},
}));
