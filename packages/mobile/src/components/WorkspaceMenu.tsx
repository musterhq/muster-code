import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {foldForLayout,useWindowLayout} from '../folding';
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {AppState,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {Icon,type IconName} from './Icon';
import {AgentAvatar} from './AgentAvatar';
import {MusterMark} from './MusterMark';
import {WorkspaceDrawer} from './WorkspaceDrawer';
import {listAssistants,sessionOrigin,type HostedAssistant} from '../hostedClient';
import type {ComputerView} from '../connection/computers';
import type {MobileChat} from '../shared';
import {radius,space,themed,type,useTheme} from '../theme';
import {haptics} from '../haptics';
import {personalAgentsAllowed,usePolicy} from '../teamPolicy';
import {SECTIONS,useSidebarSections,type Section} from '../sidebarSections';

export type Destination='project'|'new-folder-chat'|'computer'|'needs-you'|'projects'|'settings'|'hosted'|'workspaces'|'chat'|'search'|'new-chat'|'pair';
type Navigate=(name:Destination,id?:string)=>void;
const Menu=createContext<{open():void;docked:boolean;assistant?:HostedAssistant;quick():void;agents:boolean}|null>(null);

export const useWorkspaceMenu=()=>useContext(Menu);
export function MenuButton(){
  const menu=useContext(Menu),c=useTheme(),s=useStyles();
  if(!menu)return <MusterMark size={26}/>;
  return <Pressable accessibilityRole="button" accessibilityLabel={menu.docked?'Hide sidebar':'Open sidebar'} style={s.toggle} onPress={menu.open}>
    <Icon name="sidebar" size={24} color={c.text} stroke={1.7}/>
  </Pressable>;
}
export function AssistantShortcut(){
  const menu=useContext(Menu),s=useStyles(),c=useTheme();
  if(!menu||!menu.agents)return null;
  const name=menu.assistant?.title||'Agents';
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open '+name} onPress={menu.quick} style={s.quick}>
    <AgentAvatar name={name} avatar={menu?.assistant?.assistantAvatar} size={28}/>
    <Text numberOfLines={1} style={s.quickText}>{name}</Text>
  </Pressable>;
}

export function WorkspaceMenu({children,navigate,selected,needs,path,width=0}:{
  children:ReactNode;width?:number;navigate:Navigate;selected:ComputerView|null;needs:number;path:string;
}){
  const s=useStyles(),c=useTheme();
  const [open,setOpen]=useState(false);
  const [collapsed,collapse]=useState(false);
  const safe=useSafeAreaInsets();
  const fold=foldForLayout(useWindowLayout());
  const book=fold?.orientation==='vertical'&&fold.bounds.left>=210&&width-fold.bounds.right>=300;
  const wide=book||width>=600;
  const docked=book||(wide&&!collapsed);
  const [searching,search]=useState(false);
  const shown=docked||open;
  const sideWidth=book?fold.bounds.left-6:Math.min(340,Math.max(210,Math.round(width*.35)));
  const toggle=()=>{if(!book&&wide)collapse(!collapsed);else if(!wide)setOpen(true);};
  useEffect(()=>{if(wide)setOpen(false);},[wide]);
  const [people,setPeople]=useState<HostedAssistant[]>([]);
  const [team,setTeam]=useState(false);
  const policy=usePolicy(team);
  const agentsOn=!team||personalAgentsAllowed(policy);
  const [folders,setFolders]=useState<Array<{id:string;name:string}>>([]);
  const [projects,setProjects]=useState<Array<{id:string;name:string}>>([]);
  const [query,setQuery]=useState('');
  const [agentsOpen,setAgentsOpen]=useState(false);
  const [eyeOpen,setEyeOpen]=useState(false);
  const sections=useSidebarSections(selected?.id);
  const [expanded,setExpanded]=useState<string|null>(null);
  const [recent,setRecent]=useState<MobileChat[]>([]);
  useEffect(()=>{
    let live=true;
    async function refresh(){
      try{
        if(!(await sessionOrigin())){if(live){setPeople([]);setTeam(false);}return;}
        if(live)setTeam(true);
        const list=await listAssistants();
        if(live)setPeople(list.filter(p=>!('archived' in p&&p.archived)));
      }catch{/* Preserve the current account list during brief network drops. */}
    }
    void refresh();
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void refresh();});
    return ()=>{live=false;sub.remove();};
  },[path,open]);
  useEffect(()=>{
    setRecent([]);setFolders([]);setProjects([]);setExpanded(null);
  },[selected?.connection]);
  useEffect(()=>{
    const connection=selected?.connection;
    if(!shown||!connection)return;
    let live=true,updated=false;
    void connection.call('folders.list',{}).then(r=>{if(live)setFolders(r.folders??[]);},()=>{});
    void connection.call('projects.list',{}).then(r=>{if(live)setProjects(r.projects??[]);},()=>{});
    const off=connection.on(event=>{if(event.type==='chats'){updated=true;setRecent(event.chats);}});
    void connection.call('chats.list',{}).then(({chats})=>{if(live&&!updated)setRecent(chats);},()=>{});
    return ()=>{live=false;off();};
  },[shown,selected?.connection]);
  const one=people.find(person=>person.title.toLowerCase()==='mira')??people[0];
  const needle=query.toLowerCase().trim();
  const results=needle?recent.filter(chat=>[chat.title,chat.place].join(' ').toLowerCase().includes(needle)):[];
  function go(name:Destination,id?:string){
    search(false);setOpen(false);setQuery('');haptics.select();navigate(name,id);
  }
  function row(icon:IconName,title:string,to:Destination,id?:string,count?:number){
    const active=to==='chat'?path==='/chat/'+id:to==='workspaces'?path.startsWith('/workspace'):to!=='hosted'&&path==='/'+to;
    return <Pressable key={to+':'+(id??title)} accessibilityRole="button" accessibilityLabel={title}
      accessibilityState={{selected:active}} onPress={()=>go(to,id)}
      style={({pressed})=>[s.row,(active||pressed)&&s.active]}>
      <Icon name={icon} size={21} stroke={1.7} color={icon==='sparkle'?c.accent:c.text}/>
      <Text numberOfLines={1} style={s.label}>{title}</Text>
      {count?<Text style={s.count}>{count}</Text>:null}
    </Pressable>;
  }
  const local=recent.filter(chat=>chat.assistant);
  // Only chats the computer itself marks pinned; a computer that sends no flag has none, and nothing is invented.
  const isPinned=(chat:MobileChat)=>(chat as MobileChat&{pinned?:boolean}).pinned===true&&!chat.assistant;
  const pinned=recent.filter(isPinned);
  const pinnedKnown=recent.some(chat=>'pinned' in chat);
  const threads=recent.filter(chat=>!chat.assistant&&!chat.projectId&&!chat.folderId&&!chat.place&&!isPinned(chat));
  const folderMap=new Map(folders.map(f=>[f.id,f.name]));
  for(const chat of recent)if(!chat.assistant&&!chat.projectId&&chat.place&&!chat.folderId&&!folders.some(f=>f.name===chat.place))
    folderMap.set('legacy:'+chat.place,chat.place);
  const newChat=selected?.access==='act'?<Pressable testID="independent-new-chat" accessibilityRole="button" accessibilityLabel="New chat"
    accessibilityHint="Start outside folders and projects" onPress={()=>go('new-chat')}
    style={({pressed})=>[s.create,pressed&&{opacity:0.75}]}>
    <Icon name="compose" size={21} color="#fff"/>{docked&&<Text style={s.createLabel}>New chat</Text>}
  </Pressable>:null;
  const content=<>
      <View style={s.brand}><MusterMark size={22}/><Text style={s.title}>Muster</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Find a conversation" onPress={()=>{search(v=>!v);setQuery('');}} style={s.toggle}><Icon name="search" size={21} color={c.text}/></Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Show or hide sections" accessibilityState={{expanded:eyeOpen}} onPress={()=>setEyeOpen(v=>!v)} style={s.toggle}><Icon name="eye" size={20} color={eyeOpen?c.accent:c.text}/></Pressable>
        {!docked&&<Pressable accessibilityRole="button" accessibilityLabel="Close sidebar" onPress={()=>setOpen(false)} style={s.toggle}><Icon name="sidebar" size={20} color={c.text}/></Pressable>}
      </View>
      {eyeOpen?<View testID="sidebar-sections" style={s.popover}>
        {SECTIONS.map(name=>{
          const label=name[0]!.toUpperCase()+name.slice(1),unavailable=name==='pinned'&&!pinned.length;
          return <Pressable key={name} accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{checked:sections.visible[name],disabled:unavailable}}
            disabled={unavailable} onPress={()=>sections.set(name as Section,!sections.visible[name])} style={[s.switchRow,unavailable&&{opacity:.5}]}>
            <View style={{flex:1}}><Text style={s.label}>{label}</Text>{unavailable?<Text style={s.total}>{pinnedKnown?'No pinned chats yet':'Pinned chats are not shared by this computer'}</Text>:null}</View>
            <View style={[s.track,sections.visible[name]&&!unavailable&&{backgroundColor:c.accentFill}]}><View style={[s.knob,sections.visible[name]&&!unavailable&&{alignSelf:'flex-end'}]}/></View>
          </Pressable>;})}
        <View style={s.bulk}>
          <Pressable accessibilityRole="button" accessibilityLabel="Hide all" onPress={()=>sections.setAll(false)} style={s.bulkButton}><Text style={s.label}>Hide all</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Show all" onPress={()=>sections.setAll(true)} style={s.bulkButton}><Text style={s.label}>Show all</Text></Pressable>
        </View>
      </View>:null}
      <ScrollView style={{flex:1}} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

        {agentsOn?<View style={s.agentRow}>
          <Pressable accessibilityRole="button" accessibilityLabel={one?.title??'Agents'} style={s.agentMain}
            onPress={()=>go('hosted',one?.id)}>
            <AgentAvatar name={one?.title??'Mira'} avatar={one?.assistantAvatar} size={38}/>
            <View style={{flex:1}}><Text style={s.agentName} numberOfLines={1}>{one?.title??'Set up an agent'}</Text>
              <Text style={s.agentMeta}>24/7 agent</Text>
            </View>
          </Pressable>
          <Pressable accessibilityLabel="Other agents" accessibilityRole="button" accessibilityState={{expanded:agentsOpen}}
            style={s.toggle} onPress={()=>setAgentsOpen(v=>!v)}><Icon name={agentsOpen?'chevU':'chevD'} size={17} color={c.muted}/></Pressable>
        </View>:null}
        {agentsOpen&&agentsOn?<View style={s.nested}>
          {people.filter(person=>person.id!==one?.id).map(person=><Pressable key={person.id} accessibilityRole="button" accessibilityLabel={person.title} onPress={()=>go('hosted',person.id)} style={s.row}><AgentAvatar name={person.title} avatar={person.assistantAvatar} size={24}/><Text style={s.label} numberOfLines={1}>{person.title}</Text></Pressable>)}
          {local.map(chat=>row('sparkle',chat.title,'chat',chat.id))}
          {row('plus','Manage agents','hosted')}
        </View>:null}
        {searching&&<View style={s.find}>
          <Icon name="search" size={17} color={c.muted}/>
          <TextInput autoFocus accessibilityLabel="Search chats" value={query} onChangeText={setQuery}
            placeholder="Search chats" placeholderTextColor={c.muted} style={s.search} autoCorrect={false}/>
          {query?<Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={8} onPress={()=>setQuery('')}><Icon name="x" size={17} color={c.muted}/></Pressable>:null}
        </View>}
        {needle?<View>{results.length?results.map(chat=>row('chats',chat.title,'chat',chat.id)):<Text style={s.empty}>No matching chats</Text>}</View>:<>
        {needs>0&&row('needs','Needs you','needs-you',undefined,needs)}
        {team&&row('cloud','Team workspaces','workspaces')}
        {sections.visible.pinned&&pinned.length>0?<><Text accessibilityRole="header" style={s.group}>Pinned</Text>
          {pinned.map(chat=>row('chats',chat.title,'chat',chat.id))}</>:null}
        {sections.visible.folders?<>
        <Text accessibilityRole="header" style={s.group}>Folders</Text>
        {Array.from(folderMap).map(([id,name])=>{
          const shown=expanded===id;
          const inFolder=recent.filter(chat=>!chat.projectId&&!chat.assistant&&
            (chat.folderId===id||(!chat.folderId&&chat.place===name&&folders.filter(f=>f.name===name).length<2)));
          return <View key={id}>
            <Pressable accessibilityLabel={'Folder '+name} accessibilityRole="button" accessibilityState={{expanded:shown}}
              style={s.row} onPress={()=>setExpanded(shown?null:id)}>

              <Icon name="folder" size={19} color={c.text}/>
              <Text numberOfLines={1} style={s.label}>{name}</Text>
              <Text style={s.total}>{inFolder.length||''}</Text><Icon name={shown?'chevD':'chevR'} size={14} color={c.muted}/>
            </Pressable>
            {shown?<View style={s.nested}>
              {selected?.access==='act'&&!id.startsWith('legacy:')&&row('compose','New chat in folder','new-folder-chat',id)}
              {inFolder.map(chat=>row('chats',chat.title,'chat',chat.id))}
              {!inFolder.length?<Text style={s.group}>No conversations yet</Text>:null}
            </View>:null}
          </View>;
        })}
        {!folderMap.size?<Text style={s.empty}>No folders on this computer</Text>:null}
        </>:null}
        {sections.visible.projects?<>
        <View style={s.section}>
          <Text accessibilityRole="header" style={[s.group,{flex:1}]}>Projects</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Manage projects" onPress={()=>go('projects')} style={s.toggle}><Icon name="projects" size={17} color={c.muted}/></Pressable>
        </View>
        <View>{projects.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityLabel={'Project '+p.name}
          onPress={()=>go('project',p.id)} style={s.row}><Icon name="projects" size={17} color={c.muted}/><Text numberOfLines={1} style={s.label}>{p.name}</Text></Pressable>)}</View>
        </>:null}
        {sections.visible.chats?<>
        <Text accessibilityRole="header" style={s.group}>Chats</Text>
        {threads.map(chat=>row('chats',chat.title,'chat',chat.id))}
        {!threads.length?<Text style={s.empty}>No chats yet</Text>:null}
        </>:null}
        </>}
      </ScrollView>
      <View style={[s.footer,docked&&{flexDirection:"column",alignItems:"stretch"}]}>
        <View style={[s.dock,docked&&{flex:0,maxWidth:340}]}>
          {([{icon:'laptop',title:selected?.name||'Pair a computer',to:selected?'computer':'pair'},
            {icon:'needs',title:'Inbox',to:'needs-you'},{icon:'projects',title:'All projects',to:'projects'},
            {icon:'gear',title:'Settings',to:'settings'}] as const).map(item=>
            <Pressable key={item.to} accessibilityRole="button" accessibilityLabel={item.title} onPress={()=>go(item.to)}
              style={({pressed})=>[s.dockAction,pressed&&s.active]}><Icon name={item.icon} color={c.text} size={20}/></Pressable>)}
        </View>{newChat}
      </View>
  </>;
  return <Menu.Provider value={{open:toggle,docked,assistant:agentsOn?one:undefined,agents:agentsOn,quick:()=>go('hosted',one?.id??'only')}}>
    <View style={s.shell}>
      {docked?<View testID="workspace-sidebar" style={[s.side,{width:sideWidth,paddingTop:safe.top+4,paddingBottom:safe.bottom+6,paddingLeft:safe.left+8,marginRight:book?fold.bounds.right-fold.bounds.left+12:0}]}>{content}</View>:null}
      <View testID="workspace-detail" style={s.detail}>{children}</View>
    </View>
    {!wide?<WorkspaceDrawer open={open} onClose={()=>{setOpen(false);setQuery('');}}>{content}</WorkspaceDrawer>:null}
  </Menu.Provider>;
}
const useStyles=themed(c=>StyleSheet.create({
  create:{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:7,borderRadius:17,height:50,minWidth:50,paddingHorizontal:12,backgroundColor:c.accentFill},
  createLabel:{fontWeight:'600',fontSize:14,color:'#fff'},
  total:{color:c.muted,fontSize:13,fontVariant:['tabular-nums']},
  dock:{flexDirection:'row',flex:1,alignItems:'center',backgroundColor:c.fill,borderRadius:26,padding:3,maxWidth:240},
  dockAction:{flex:1,minHeight:44,alignItems:'center',justifyContent:'center',borderRadius:22},
  shell:{flex:1,flexDirection:'row',backgroundColor:c.surface},
  side:{paddingHorizontal:8,backgroundColor:c.surface},
  detail:{flex:1,minWidth:0,backgroundColor:c.background},
  toggle:{width:44,height:44,alignItems:'center',justifyContent:'center'},
  popover:{backgroundColor:c.menu,borderRadius:radius.well,padding:space.s,marginBottom:space.s,borderWidth:StyleSheet.hairlineWidth,borderColor:c.border},
  switchRow:{flexDirection:'row',alignItems:'center',gap:space.m,minHeight:44,paddingHorizontal:space.m},
  track:{width:40,height:24,borderRadius:12,backgroundColor:c.fill,padding:2,justifyContent:'center'},knob:{width:20,height:20,borderRadius:10,backgroundColor:'#fff',alignSelf:'flex-start'},
  bulk:{flexDirection:'row',gap:space.s,paddingTop:space.s},bulkButton:{flex:1,minHeight:44,alignItems:'center',justifyContent:'center',borderRadius:radius.small,backgroundColor:c.fill},
  quick:{flexDirection:'row',alignItems:'center',gap:7,borderRadius:24,backgroundColor:c.surface,paddingHorizontal:14,minHeight:44,maxWidth:'52%'},
  quickText:{...type.headline,fontSize:16,color:c.text,flexShrink:1},
  brand:{flexDirection:'row',alignItems:'center',gap:8,minHeight:54,paddingLeft:10,marginBottom:6},
  title:{...type.title3,flex:1,color:c.strong},
  row:{flexDirection:'row',alignItems:'center',gap:10,minHeight:44,paddingHorizontal:10,paddingVertical:9,borderRadius:radius.m},
  active:{backgroundColor:c.fill},label:{...type.body,fontSize:15,lineHeight:20,color:c.text,flex:1},
  count:{...type.footnote,color:c.accent,backgroundColor:c.accentTint,borderRadius:12,paddingHorizontal:8,paddingVertical:3,overflow:'hidden'},
  group:{...type.footnote,color:c.muted,marginTop:15,marginBottom:6,paddingLeft:12,fontWeight:'600'},
  agentRow:{flexDirection:'row',alignItems:'center',marginVertical:5},
  agentMain:{flex:1,flexDirection:'row',alignItems:'center',gap:12,paddingLeft:9,minHeight:54},
  agentName:{...type.headline,color:c.text},agentMeta:{...type.footnote,color:c.muted},
  find:{flexDirection:'row',alignItems:'center',gap:9,marginVertical:8,paddingHorizontal:12,backgroundColor:c.fill,borderRadius:16},
  search:{flex:1,color:c.text,minHeight:42,...type.body},
  section:{flexDirection:'row',alignItems:'center'},nested:{paddingLeft:16},
  empty:{...type.footnote,color:c.muted,paddingHorizontal:12},
  footer:{flexDirection:'row',gap:12,justifyContent:'center',alignItems:'center',paddingTop:10,paddingBottom:5},
}));
