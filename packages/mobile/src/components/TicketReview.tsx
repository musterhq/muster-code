import {useEffect,useState} from 'react';
import {ActivityIndicator,Modal,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {type MobileConnection,type MobileProjectTask,type MobileTicketRun} from '../shared';
import {themed,type,space,useTheme} from '../theme';
import {DiffScreen} from '../screens/DiffScreen';
import {AgentAvatar} from './AgentAvatar';
import {Icon} from './Icon';

const lanes=['All','To do','Waiting','Working','Needs you','In review','Done','Cancelled'] as const;
export type TicketLane=typeof lanes[number];
function laneFor(task:MobileProjectTask):TicketLane {
  switch(task.state){
    case 'cancelled':return 'Cancelled';
    case 'verified':return 'Done';
    case 'implemented':case 'review':return 'In review';
    case 'blocked':case 'needs-input':case 'failed':return 'Needs you';
    case 'running':return 'Working';
    default:return task.blockedBy?'Waiting':'To do';
  }
}
export const ticketsIn=(tasks:MobileProjectTask[],lane:TicketLane)=>lane==='All'?tasks:tasks.filter(task=>laneFor(task)===lane);
export function TicketLanes({tasks,lane,onSelect}:{tasks:MobileProjectTask[];lane:TicketLane;onSelect:(lane:TicketLane)=>void}){
 const s=styles();
 return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow:0}} contentContainerStyle={s.lanes}>
   {lanes.map(name=>{
     const count=ticketsIn(tasks,name).length;
     if(!count&&name!=='All'&&lane!==name)return null;
     return <Pressable key={name} accessibilityRole="tab" accessibilityState={{selected:lane===name}}
       accessibilityLabel={name+', '+count+(count===1?' ticket':' tickets')} onPress={()=>onSelect(name)}
       style={[s.lane,lane===name&&s.active]}>
       <Text style={[s.label,lane===name&&s.accent]}>{name}</Text><Text style={s.meta}>{count}</Text>
     </Pressable>;
   })}
 </ScrollView>;
}

interface Selection {path:string;run:MobileTicketRun}
export function TicketReview({connection,projectId,task,close,onOpen}:{connection:MobileConnection;projectId:string;task:MobileProjectTask;close():void;onOpen(id:string):void}){
 const c=useTheme(),s=styles();
 const [runs,setRuns]=useState<MobileTicketRun[]>(),[error,setError]=useState(false),[revision,refresh]=useState(0);
 const [selection,select]=useState<Selection>();
 const back=()=>selection?select(undefined):close();
 useEffect(()=>{
   let live=true;setError(false);
   void connection.call('projects.evidence',{projectId,taskId:task.id}).then(result=>{
     if(live)setRuns(result.runs);
   },()=>{if(live)setError(true);});
   return()=>{live=false;};
 },[connection,projectId,task.id,revision]);
 return <Modal visible animationType="slide" onRequestClose={back}>
   <SafeAreaView style={s.page}>
     <View style={s.header}>
       <Pressable style={s.icon} accessibilityRole="button" accessibilityLabel={selection?'Back to ticket':'Close ticket'} onPress={back}>
         <Icon name={selection?'chevL':'x'} color={c.text} size={20}/>
       </Pressable>
       <Text numberOfLines={1} ellipsizeMode="middle" style={s.heading}>{selection?.path??task.key??'Ticket'}</Text>
     </View>
     {selection?<DiffScreen key={selection.run.runId+selection.path} connection={connection}
       path={selection.path} chatId={selection.run.chatId}
       recorded={{projectId,taskId:task.id,runId:selection.run.runId}}/>:
       <ScrollView contentContainerStyle={s.content}>
         <Text style={s.title}>{task.title}</Text>
         <View style={s.identity}>
           <AgentAvatar name={task.owner} avatar={task.avatar} size={36}/>
           <View style={s.body}><Text style={s.label}>{task.owner}</Text><Text style={s.meta}>{laneFor(task)}</Text></View>
           {task.run?.chatId&&<Pressable style={s.lane} accessibilityRole="button" onPress={()=>{close();onOpen(task.run!.chatId!);}}><Text style={s.accent}>Open run</Text></Pressable>}
         </View>
         <Text style={s.section}>Evidence</Text>
         {error?<View><Text style={s.meta}>Could not load recorded changes from this computer.</Text>
           <Pressable style={s.retry} accessibilityRole="button" onPress={()=>refresh(n=>n+1)}><Text style={s.accent}>Retry</Text></Pressable></View>
           :!runs?<ActivityIndicator/>:runs.length===0?<Text style={s.meta}>No recorded runs for this ticket yet.</Text>:null}
         {runs?.map(run=><View key={run.runId} style={s.receipt}>
           <Text style={s.label}>{new Date(run.endedAt).toLocaleString()}</Text>
           <Text style={s.meta}>{run.tests} test {run.tests===1?'command':'commands'} · {run.files===null?'No baseline':run.files.length+' changed '+(run.files.length===1?'file':'files')}</Text>
           {run.files?.map(file=><Pressable accessibilityRole="button" accessibilityLabel={'View recorded code for '+file.path}
             key={file.path} style={s.file} onPress={()=>select({path:file.path,run})}>
             <Icon name="file" size={18} color={c.muted}/><Text style={s.path} numberOfLines={2} ellipsizeMode="middle">{file.path}</Text>
             {file.adds!==null&&<Text style={{color:c.success}}>+{file.adds}</Text>}
             {file.dels!==null&&<Text style={{color:c.danger}}>−{file.dels}</Text>}
             <Icon name="chevR" size={14} color={c.muted}/>
           </Pressable>)}
         </View>)}
       </ScrollView>}
   </SafeAreaView>
 </Modal>;
}
const styles=themed(c=>StyleSheet.create({
 page:{flex:1,backgroundColor:c.background},header:{flexDirection:'row',gap:8,alignItems:'center',minHeight:52,paddingHorizontal:10},
 heading:{flex:1,...type.headline,color:c.text},icon:{alignItems:'center',justifyContent:'center',height:44,width:44},
 lanes:{gap:6,paddingBottom:10},lane:{flexDirection:'row',alignItems:'center',gap:6,minHeight:44,paddingHorizontal:13,borderRadius:18,backgroundColor:c.fill},
 active:{backgroundColor:c.accentTint},label:{...type.subhead,fontWeight:'600',color:c.text},meta:{...type.footnote,color:c.muted},
 content:{paddingHorizontal:space.margin,paddingVertical:space.m,gap:16},body:{flex:1,minWidth:0},identity:{flexDirection:'row',alignItems:'center',gap:10},
 title:{...type.title2,color:c.strong},section:{...type.headline,color:c.text,marginTop:8},accent:{...type.subhead,color:c.accent,fontWeight:'600'},
 receipt:{borderRadius:20,backgroundColor:c.surface,padding:16,gap:7},retry:{minHeight:44,justifyContent:'center'},
 file:{minHeight:52,flexDirection:'row',alignItems:'center',gap:8,borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.border},
 path:{flex:1,...type.subhead,color:c.text},
}));
