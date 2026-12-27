import {useEffect,useState} from 'react';
import {AppState,Pressable,StyleSheet,Text,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ComputerView} from '../connection/computers';
import {themed,type,space,useTheme} from '../theme';
import {Icon} from './Icon';
import {haptics} from '../haptics';
import {notifyAgentReply} from '../notifications';

type Reply={computer:string;chatId:string;itemId:string;name:string};
export function ReplyBanner({views,onOpen}:{views:readonly ComputerView[];onOpen(chat:string,computer:string):void}){
  const [queue,setQueue]=useState<Reply[]>([]);
  const top=useSafeAreaInsets().top,c=useTheme(),styles=useStyles();
  useEffect(()=>{
    const off=views.map(view=>view.connection?.on(event=>{
      if(event.type!=='agentReply')return;
      if (AppState.currentState === 'background') void notifyAgentReply({chatId:event.chatId,computer:view.id}).catch(() => {});
      setQueue(prev=>prev.some(row=>row.computer===view.id&&row.itemId===event.itemId)?prev:
        [...prev.slice(-4),{computer:view.id,chatId:event.chatId,itemId:event.itemId,name:event.agentName}]);
    }));
    return ()=>off.forEach(stop=>stop?.());
  },[views]);
  const first=queue[0];
  const host=views.find(view=>view.id===first?.computer&&view.path!=='revoked');
  useEffect(()=>{
    if(!first)return;
    if(!host){setQueue(prev=>prev.slice(1));return;}
    haptics.light();
    const timer=setTimeout(()=>setQueue(prev=>prev[0]===first?prev.slice(1):prev),7000);
    return ()=>clearTimeout(timer);
  },[first,!!host]);
  if(!first||!host)return null;
  const hide=()=>setQueue(prev=>prev.slice(1));
  return <View style={[styles.banner,{top:top+space.s}]} accessibilityLiveRegion="polite">
    <Pressable accessibilityRole="button" accessibilityLabel={`Open reply from ${first.name} on ${host.name}`} style={styles.open}
      onPress={()=>{hide();onOpen(first.chatId,first.computer);}}>
      <Text style={styles.name} numberOfLines={1}>{first.name} replied</Text>
      <Text style={styles.host} numberOfLines={1}>{host.name}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss reply" onPress={hide} style={styles.close}><Icon name="x" size={16} color={c.muted}/></Pressable>
  </View>;
}
const useStyles=themed(c=>StyleSheet.create({
  banner:{position:'absolute',left:space.card,right:space.card,backgroundColor:c.surface,borderRadius:18,flexDirection:'row',alignItems:'center',elevation:6,shadowColor:c.text,shadowRadius:10,shadowOpacity:0.14,shadowOffset:{width:0,height:3}},
  open:{flex:1,paddingHorizontal:space.l,paddingVertical:space.m},
  name:{...type.body,fontWeight:'600',color:c.text},
  host:{...type.footnote,color:c.muted},
  close:{width:44,height:44,alignItems:'center',justifyContent:'center'}
}));
