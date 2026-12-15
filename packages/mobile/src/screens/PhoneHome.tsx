import {ChatEdges} from '../components/ChatEdges';
import {useEffect,useState} from 'react';
import {ActivityIndicator,StyleSheet,Text,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import {MenuButton,AssistantShortcut} from '../components/WorkspaceMenu';
import {Button} from '../components/Button';
import {ThreadTools,type ThreadDestination} from '../components/ThreadTools';
import {pickAttachment} from '../connection/pickers';
import type {ComputerView} from '../connection/computers';
import {type,themed} from '../theme';
import {ChatScreen} from './ChatScreen';
import {StartConversation} from './StartConversation';

const key=(id:string)=>'muster.lastThread.'+id;
export const rememberThread=(computer:string,id:string)=>SecureStore.setItemAsync(key(computer),id).catch(()=>{});

export function PhoneHome({view,onOpen,onOptions,fresh=false,onRetry}:{
 view:ComputerView; onOpen(path:ThreadDestination,id:string,file?:string):void;onOptions():void;fresh?:boolean;onRetry?():void;
}){

 const [id,setId]=useState<string|null|undefined>(fresh?null:undefined);
 const [failed,setFailed]=useState(false),[attempt,retry]=useState(0);
 const s=styles(),safe=useSafeAreaInsets(),connection=view.connection;
 useEffect(()=>{
   if(!connection||fresh)return;
   let live=true;
   setFailed(false);
   void Promise.all([connection.call('chats.list',{}),SecureStore.getItemAsync(key(view.id)).catch(()=>null)])
    .then(([{chats},last])=>{
     if(!live)return;
     const visible=chats.filter(item=>!item.assistant);
     const current=visible.find(c=>c.id===last)??visible.find(c=>!c.projectId&&!c.folderId&&!c.place);
     setId(previous=>previous&&visible.some(c=>c.id===previous)?previous:current?.id??null);
    },()=>{if(live)setFailed(true);});
   return ()=>{live=false;};
 },[connection,view.id,fresh,attempt]);
 const bar=(title:string,changes=0)=><View style={[s.header,{paddingTop:safe.top+4}]}>
   <MenuButton/><Text accessibilityRole="header" style={s.title} numberOfLines={1}>{title}</Text>
   {id?<ThreadTools changes={changes} onOpen={path=>onOpen(path,id)}/>:<AssistantShortcut/>}
 </View>;
 if(id&&connection)return <ChatEdges onOpen={path=>onOpen(path,id)}><ChatScreen key={view.id+id} chatId={id} connection={connection} path={view.path} pickAttachment={pickAttachment}
   header={(chat,changes)=>bar(chat?.title??view.name,changes)}
   onReview={()=>onOpen('/changes',id)} onDiff={file=>onOpen('/changes',id,file)}/></ChatEdges>;
 return <ChatEdges><View style={s.page}>
   {bar(fresh?'New chat':'Muster')}
   {failed||!connection?<View style={s.empty}><Text style={s.note}>Waiting for {view.name}</Text>
    <Button label="Reconnect" onPress={()=>{onRetry?.();retry(n=>n+1);}}/></View>
    :id===undefined?<ActivityIndicator style={s.empty}/>:<StartConversation connection={connection} onCreated={created=>{setId(created);void rememberThread(view.id,created);}} onOptions={onOptions}/>}
 </View></ChatEdges>;
}
const styles=themed(c=>StyleSheet.create({
 page:{flex:1,backgroundColor:c.background},header:{flexDirection:'row',alignItems:'center',paddingHorizontal:8,paddingBottom:6,gap:6},
 title:{...type.headline,color:c.text,flex:1},empty:{flex:1,alignItems:'center',justifyContent:'center',gap:14},note:{...type.body,color:c.muted},
}));
