import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {AppState,Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {Icon,type IconName} from './Icon';
import {MusterMark} from './MusterMark';
import {WorkspaceDrawer} from './WorkspaceDrawer';
import {listAssistants,sessionOrigin,type HostedAssistant} from '../hostedClient';
import type {ComputerView} from '../connection/computers';
import type {MobileChat} from '../shared';
import {radius,space,themed,type,useTheme} from '../theme';
import {haptics} from '../haptics';

export type Destination='index'|'needs-you'|'projects'|'settings'|'hosted'|'chat'|'search'|'new-chat'|'pair';
type Navigate=(name:Destination,id?:string)=>void;
const Menu=createContext<{open():void;assistant?:HostedAssistant;quick():void}|null>(null);

export function MenuButton(){
  const menu=useContext(Menu),c=useTheme(),s=useStyles();
  if(!menu)return <MusterMark size={26}/>;
  return <Pressable accessibilityRole="button" accessibilityLabel="Open sidebar" style={s.toggle} onPress={menu.open}>
    <Icon name="sidebar" size={24} color={c.text} stroke={1.7}/>
  </Pressable>;
}
export function AssistantShortcut(){
  const menu=useContext(Menu),s=useStyles(),c=useTheme();
  if(!menu)return null;
  const name=menu.assistant?.title||'Assistants';
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open '+name} onPress={menu.quick} style={s.quick}>
    <Icon name="sparkle" size={18} color={c.accent}/>
    <Text numberOfLines={1} style={s.quickText}>{name}</Text>
  </Pressable>;
}

export function WorkspaceMenu({children,navigate,selected,needs,path}:{
  children:ReactNode;navigate:Navigate;selected:ComputerView|null;needs:number;path:string;
}){
  const s=useStyles(),c=useTheme();
  const [open,setOpen]=useState(false);
  const [people,setPeople]=useState<HostedAssistant[]>([]);
  const [recent,setRecent]=useState<MobileChat[]>([]);
  useEffect(()=>{
    let live=true;
    async function refresh(){
      try{
        if(!(await sessionOrigin())){if(live)setPeople([]);return;}
        const list=await listAssistants();
        if(live)setPeople(list.filter(p=>!('archived' in p&&p.archived)));
      }catch{if(live)setPeople([]);}
    }
    void refresh();
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void refresh();});
    return ()=>{live=false;sub.remove();};
  },[path,open]);
  useEffect(()=>{
    setRecent([]);
    const connection=selected?.connection;
    if(!open||!connection)return;
    let live=true,updated=false;
    const off=connection.on(event=>{if(event.type==='chats'){updated=true;setRecent(event.chats);}});
    void connection.call('chats.list',{}).then(({chats})=>{if(live&&!updated)setRecent(chats);},()=>{});
    return ()=>{live=false;off();};
  },[open,selected?.connection]);
  const one=people.length===1?people[0]:undefined;
  function go(name:Destination,id?:string){
    setOpen(false);haptics.select();navigate(name,id);
  }
  function row(icon:IconName,title:string,to:Destination,id?:string,count?:number){
    const active=to==='index'?path==='/':to!=='hosted'&&path==='/'+to;
    return <Pressable key={to+':'+(id??title)} accessibilityRole="button" accessibilityLabel={title}
      accessibilityState={{selected:active}} onPress={()=>go(to,id)}
      style={({pressed})=>[s.row,(active||pressed)&&s.active]}>
      <Icon name={icon} size={21} stroke={1.7} color={icon==='sparkle'?c.accent:c.text}/>
      <Text numberOfLines={1} style={s.label}>{title}</Text>
      {count?<Text style={s.count}>{count}</Text>:null}
    </Pressable>;
  }
  const local=recent.filter(chat=>chat.assistant);
  const threads=recent.filter(chat=>!chat.assistant).slice(0,8);
  return <Menu.Provider value={{open:()=>setOpen(true),assistant:one,quick:()=>go('hosted',one?.id??'only')}}>
    {children}
    <WorkspaceDrawer open={open} onClose={()=>setOpen(false)}>
      <View style={s.brand}><MusterMark size={24}/><Text style={s.title}>Muster</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close sidebar" onPress={()=>setOpen(false)} style={s.toggle}><Icon name="x" size={20} color={c.muted}/></Pressable>
      </View>
      <ScrollView style={{flex:1}} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {selected?.access==='act'&&row('compose','New chat','new-chat')}
        {row('chats','Chats','index')}
        {people.map(person=>row('sparkle',person.title,'hosted',person.id))}
        {local.map(chat=>row('sparkle',chat.title,'chat',chat.id))}
        {!people.length&&row('sparkle','Assistants','hosted')}
        {row('search','Search chats','search')}
        {row('needs','Needs you','needs-you',undefined,needs)}
        {row('projects','Projects','projects')}
        {threads.length>0&&<Text style={s.group}>Recent chats</Text>}
        {threads.map(chat=>row('chats',chat.title,'chat',chat.id))}
      </ScrollView>
      <View style={s.footer}>
        {row('laptop',selected?.name||'Pair a computer',selected?'settings':'pair')}
        {row('gear','Settings','settings')}
      </View>
    </WorkspaceDrawer>
  </Menu.Provider>;
}
const useStyles=themed(c=>StyleSheet.create({
  toggle:{width:44,height:44,alignItems:'center',justifyContent:'center'},
  quick:{flexDirection:'row',alignItems:'center',gap:7,borderRadius:24,backgroundColor:c.surface,paddingHorizontal:14,minHeight:44,maxWidth:'52%'},
  quickText:{...type.headline,fontSize:16,color:c.text,flexShrink:1},
  brand:{flexDirection:'row',alignItems:'center',gap:10,paddingLeft:10,marginBottom:14},
  title:{...type.title2,flex:1,color:c.strong},
  row:{flexDirection:'row',alignItems:'center',gap:13,minHeight:46,paddingHorizontal:12,paddingVertical:8,borderRadius:radius.m},
  active:{backgroundColor:c.fill},label:{...type.body,color:c.text,flex:1},
  count:{...type.footnote,color:c.accent,backgroundColor:c.accentTint,borderRadius:12,paddingHorizontal:8,paddingVertical:3,overflow:'hidden'},
  group:{...type.footnote,color:c.muted,marginTop:space.xl,marginBottom:space.s,paddingLeft:12,fontWeight:'600'},
  footer:{borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.border,paddingTop:space.s},
}));
