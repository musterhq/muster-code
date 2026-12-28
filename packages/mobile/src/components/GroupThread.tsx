import {useContext,useState,type ReactNode} from 'react';
import {KeyboardFit} from './KeyboardFit';
import {Modal,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {TeamBrief} from './TeamBrief';
import type {MobileConnection,MobileItem} from '../shared';
import {Markdown} from './Markdown';
import {AgentAvatar} from './AgentAvatar';
import {AgentProfileContext} from './AgentBubble';
import {radius,space,themed,type,useTheme} from '../theme';

function time(at:string){return new Date(at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});}
const labels={review:'Review',working:'Working',delegate:'Delegated',blocked:'Blocked',summary:'Reported back',answer:'Answered'};
export function GroupThread({root,items,connection,canAct=false}:{root:MobileItem;items:readonly MobileItem[];connection?:MobileConnection;canAct?:boolean}):ReactNode{
 const c=useTheme(),s=useStyles(),[open,setOpen]=useState(false),profile=useContext(AgentProfileContext);
 if(!root.groupRequestId)return null;
 const events=items.filter(item=>item.groupRequestId===root.groupRequestId&&item.id!==root.id);
 if(!events.length&&!connection)return null;
 const replies=events.filter(item=>item.kind==='assistant');
 const byTask=new Map(replies.filter(r=>r.taskId).map(r=>[r.taskId,r]));
 const visible=events.filter(row=>(!connection||!row.briefVersion)&&(row.groupStage!=='working'||!row.taskId||!byTask.has(row.taskId)));
 const people=new Map(visible.filter(r=>r.agentName).map(r=>[r.agentMemberId??r.agentName,r]));
 const count=replies.length===0?'Working…':replies.length===1?'1 reply':replies.length+' replies';
 const lookup=(item:MobileItem)=>profile?.agents.find(agent=>item.agentMemberId?agent.id===item.agentMemberId:agent.name===item.agentName);
 return <>
   <Pressable accessibilityRole="button" accessibilityLabel={count} onPress={()=>setOpen(true)} style={s.pill}>
     {Array.from(people.values()).slice(0,3).map(item=><View key={item.id} style={{marginRight:-4}}>
       <AgentAvatar size={20} name={item.agentName!} avatar={lookup(item)?.avatar}/>
     </View>)}
     <Text style={s.pillText}>{count}</Text>
   </Pressable>
   <Modal visible={open} transparent animationType="slide" onRequestClose={()=>setOpen(false)}>
     <KeyboardFit style={s.root}>
       <Pressable accessibilityRole="button" accessibilityLabel="Dismiss thread" style={s.scrim} onPress={()=>setOpen(false)}/>
       <View style={s.sheet}>
         <View style={s.head}><Text style={s.title}>Group thread</Text>
           <Pressable accessibilityRole="button" accessibilityLabel="Close thread" hitSlop={10} onPress={()=>setOpen(false)}><Text style={s.close}>Done</Text></Pressable>
         </View>
         <Text style={s.meta}>{count}{people.size?' · '+people.size+(people.size===1?' agent':' agents'):''}</Text>
         <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
           <View style={s.prompt}><Text style={s.user}>You · {time(root.createdAt)}</Text><Text style={s.promptText}>{root.text}</Text></View>
           {open&&connection?<TeamBrief key={root.id} rootId={root.id} connection={connection} canAct={canAct} events={events}/>:null}
           {visible.map(item=>{
             const member=lookup(item),name=member?.name??item.agentName??(item.kind==='notice'?'Project':'Agent');
             const parent=byTask.get(item.parentTaskId)?.agentName;
             return <View key={item.id} style={s.reply}>
               <Pressable disabled={!item.agentName} accessibilityRole="button" accessibilityLabel={'Open '+name+' profile'}
                 onPress={()=>{setOpen(false);profile?.open(name,item.agentMemberId);}} style={s.identity}>
                 <AgentAvatar name={name} avatar={member?.avatar} size={30}/>
                 <Text style={s.name}>{name}</Text>
                 {item.groupStage?<Text style={[s.stage,item.groupStage==='blocked'&&{color:c.danger}]}>{labels[item.groupStage]}</Text>:null}
               </Pressable>
               <View style={s.replyBody}>
                 <Text style={s.depth}>{parent&&parent!==name?'From '+parent+' · ':item.parentTaskId&&!parent?'Nested task · ':''}{time(item.createdAt)}</Text>
                 {item.groupProblem?<Text style={{color:c.danger}}>{item.groupProblem}</Text>:null}
                 <Markdown text={item.text}/>
               </View>
             </View>;
           })}
         </ScrollView>
       </View>
     </KeyboardFit>
   </Modal>
 </>;
}
const useStyles=themed(c=>StyleSheet.create({pill:{alignSelf:'flex-start',flexDirection:'row',alignItems:'center',marginTop:6,minHeight:44,justifyContent:'center',paddingHorizontal:space.m,borderRadius:16,backgroundColor:c.accentTint},pillText:{marginLeft:10,color:c.accent,...type.footnote,fontWeight:'600'},root:{flex:1,justifyContent:'flex-end'},scrim:{position:'absolute',top:0,bottom:0,left:0,right:0,backgroundColor:c.scrim},sheet:{maxHeight:'82%',backgroundColor:c.menu,borderTopLeftRadius:radius.sheet,borderTopRightRadius:radius.sheet,padding:space.card},head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},title:{color:c.strong,...type.title2},close:{paddingVertical:space.m,color:c.accent,...type.body,fontWeight:'600'},meta:{color:c.muted,...type.footnote,paddingVertical:space.s},content:{paddingBottom:space.xl,gap:space.l},prompt:{gap:space.xs,paddingBottom:space.s,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:c.border},promptText:{color:c.text,...type.body},reply:{gap:space.s},identity:{flexWrap:'wrap',minHeight:40,flexDirection:'row',alignItems:'center',gap:space.s,alignSelf:'flex-start'},name:{flexShrink:1,color:c.text,...type.subhead,fontWeight:'600'},user:{color:c.muted,...type.subhead,fontWeight:'600'},replyBody:{paddingLeft:38,gap:space.xs},stage:{color:c.accent,...type.footnote,fontWeight:'600'},depth:{color:c.muted,...type.caption}}));
