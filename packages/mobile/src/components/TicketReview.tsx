import {useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Alert,Modal,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {type MobileConnection,type MobileProjectTask,type MobileTicketReview,type MobileTicketRun} from '../shared';
import {themed,type,space,useTheme} from '../theme';
import {DiffScreen} from '../screens/DiffScreen';
import {AgentAvatar} from './AgentAvatar';
import {Icon} from './Icon';
import {KeyboardFit} from './KeyboardFit';
import {useAccess} from '../hooks';
import {offlineOf} from '../offline/connection';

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
export function TicketReview({connection,projectId,task,close,onOpen,onDecided}:{connection:MobileConnection;projectId:string;task:MobileProjectTask;close():void;onOpen(id:string):void;onDecided?():void}){
 const c=useTheme(),s=styles();
 const [runs,setRuns]=useState<MobileTicketRun[]>(),[review,setReview]=useState<MobileTicketReview>(),[error,setError]=useState(false),[revision,refresh]=useState(0),[note,setNote]=useState(''),[decisionBusy,setDecisionBusy]=useState(false),[decisionError,setDecisionError]=useState('');
 const [selection,select]=useState<Selection>();
 const pending=useRef(false);
 const canAct=useAccess(connection)==='act'&&!connection.closed&&!offlineOf(connection);
 const back=()=>selection?select(undefined):close();
 useEffect(()=>{
   let live=true;setError(false);setReview(undefined);setRuns(undefined);setDecisionError('');
   void connection.call('projects.evidence',{projectId,taskId:task.id}).then(result=>{
     if(live){setRuns(result.runs);setReview(result.review);}
   },()=>{if(live)setError(true);});
   return()=>{live=false;};
 },[connection,projectId,task.id,revision]);
 async function submit(decision:'approve'|'request_changes'){
   if(pending.current||!review||connection.closed||connection.access!=='act'||offlineOf(connection))return;
   if(decision==='request_changes'&&!note.trim())return;
   pending.current=true;
   setDecisionBusy(true);
   try{
     await connection.call('projects.decide',{projectId,taskId:task.id,token:review.token,decision,note:note.trim()});
     onDecided?.();
     close();
   }catch{
     setDecisionError('Could not confirm your decision. Reload to check the current review.');
   }finally{
     pending.current=false;
     setDecisionBusy(false);
   }
 }
 const confirm=()=>Alert.alert('Approve this ticket?','This records approval for the current review.',[
   {text:'Cancel',style:'cancel'},{text:'Approve',onPress:()=>void submit('approve')}
 ]);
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
       <KeyboardFit style={{flex:1}}><ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
         <Text style={s.title}>{task.title}</Text>
         <View style={s.identity}>
           <AgentAvatar name={task.owner} avatar={task.avatar} size={36}/>
           <View style={s.body}><Text style={s.label}>{task.owner}</Text><Text style={s.meta}>{laneFor(task)}</Text></View>
           {task.run?.chatId&&<Pressable style={s.lane} accessibilityRole="button" onPress={()=>{close();onOpen(task.run!.chatId!);}}><Text style={s.accent}>Open run</Text></Pressable>}
         </View>
         {review&&<View style={s.review}>
           <Text style={s.label}>{review.kind==='approval'?'Approval':'Review'} · Stage {review.stage} of {review.stages}</Text>
           {review.lastDecision&&<Text style={s.meta}>Last decision · {review.lastDecision}</Text>}
           {review.feedback&&<Text style={s.meta}>{review.feedback}</Text>}
           {canAct?<>
             <TextInput accessibilityLabel="Review note" placeholder="Add a note to request changes" placeholderTextColor={c.muted}
               multiline maxLength={4000} editable={!decisionBusy} value={note} onChangeText={setNote} style={s.noteInput}/>
             <View style={s.decisions}>
               <Pressable accessibilityRole="button" accessibilityLabel="Approve review" disabled={decisionBusy||!!decisionError} onPress={confirm} style={s.approve}>
                 <Text style={s.approveText}>Approve</Text>
               </Pressable>
               <Pressable accessibilityRole="button" accessibilityLabel="Request changes" disabled={decisionBusy||!!decisionError||!note.trim()}
                 onPress={()=>void submit('request_changes')} style={[s.request,!note.trim()&&{opacity:0.5}]}>
                 <Text style={s.requestText}>Request changes</Text>
               </Pressable>
             </View>
           </>:<Text style={s.meta}>Review on your computer while this phone is offline or read-only.</Text>}
           {!!decisionError&&<View>
             <Text accessibilityRole="alert" style={s.error}>{decisionError}</Text>
             <Pressable accessibilityRole="button" style={s.retry} onPress={()=>refresh(n=>n+1)}><Text style={s.accent}>Reload review</Text></Pressable>
           </View>}
         </View>}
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
       </ScrollView></KeyboardFit>}
   </SafeAreaView>
 </Modal>;
}
const styles=themed(c=>StyleSheet.create({
 page:{flex:1,backgroundColor:c.background},header:{flexDirection:'row',gap:8,alignItems:'center',minHeight:52,paddingHorizontal:10},
 heading:{flex:1,...type.headline,color:c.text},icon:{alignItems:'center',justifyContent:'center',height:44,width:44},
 lanes:{gap:6,paddingBottom:10},lane:{flexDirection:'row',alignItems:'center',gap:6,minHeight:44,paddingHorizontal:13,borderRadius:18,backgroundColor:c.fill},
 active:{backgroundColor:c.accentTint},label:{...type.subhead,fontWeight:'600',color:c.text},meta:{...type.footnote,color:c.muted},
 content:{paddingHorizontal:space.margin,paddingVertical:space.m,gap:16},body:{flex:1,minWidth:0},identity:{flexDirection:'row',alignItems:'center',gap:10},
 title:{...type.title2,color:c.strong},section:{...type.headline,color:c.text,marginTop:8},review:{borderRadius:16,backgroundColor:c.surface,padding:12,gap:8},noteInput:{minHeight:42,borderRadius:12,backgroundColor:c.fill,color:c.text,paddingHorizontal:12,...type.subhead},decisions:{flexDirection:'row',gap:8,flexWrap:'wrap'},approve:{minHeight:40,borderRadius:20,paddingHorizontal:16,justifyContent:'center',backgroundColor:c.successTint},approveText:{color:c.success,...type.subhead,fontWeight:'600'},request:{minHeight:40,borderRadius:20,paddingHorizontal:16,justifyContent:'center',backgroundColor:c.dangerTint},requestText:{color:c.danger,...type.subhead,fontWeight:'600'},error:{color:c.danger,...type.footnote},accent:{...type.subhead,color:c.accent,fontWeight:'600'},
 receipt:{borderRadius:20,backgroundColor:c.surface,padding:16,gap:7},retry:{minHeight:44,justifyContent:'center'},
 file:{minHeight:52,flexDirection:'row',alignItems:'center',gap:8,borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.border},
 path:{flex:1,...type.subhead,color:c.text},
}));
