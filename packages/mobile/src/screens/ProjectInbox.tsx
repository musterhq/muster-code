import {useEffect,useMemo,useState} from 'react';
import {ActivityIndicator,FlatList,Pressable,StyleSheet,Text,View} from 'react-native';
import {Icon} from '../components/Icon';
import {offlineOf} from '../offline/connection';
import {ago} from '../time';
import type {MobileChat} from '../shared';
import type {ChatSource} from './ChatsScreen';
import {radius,space,themed,type,useTheme} from '../theme';
import {ProjectBoard} from '../components/ProjectBoard';

type Project={id:string;name:string};
export function ProjectInbox({sources,onOpen,onCreate,onTasks,onProject}:{onProject?(id:string,computer:string):void;sources:ChatSource[];onOpen(chatId:string,computerId:string):void;onCreate(projectId:string,computerId:string):void;onTasks(projectId:string,computerId:string):void}){
 const styles=useStyles(),c=useTheme();
 const [projects,setProjects]=useState<Record<string,Project[]>>({}),[chats,setChats]=useState<Record<string,MobileChat[]>>({}),[open,setOpen]=useState<string|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 useEffect(()=>{let live=true;setLoading(true);setError('');void Promise.all(sources.map(async source=>{const [p,cs]=await Promise.all([source.connection.call('projects.list',{}),source.connection.call('chats.list',{})]);return [source.id,p.projects,cs.chats] as const;})).then(rows=>{if(!live)return;setProjects(Object.fromEntries(rows.map(([id,p])=>[id,p])));setChats(Object.fromEntries(rows.map(([id,_p,cs])=>[id,cs])));},()=>{if(live)setError('Could not load Projects.');}).finally(()=>{if(live)setLoading(false);});return()=>{live=false;};},[sources.map(source=>source.id).join(',')]);
 const rows=useMemo(()=>sources.flatMap(source=>(projects[source.id]??[]).map(project=>{const list=(chats[source.id]??[]).filter(chat=>chat.projectId===project.id).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));return {key:`${source.id}:${project.id}`,source,project,list,latest:list.find(chat=>!/^task[: ]/i.test(chat.title))??list[0]};})),[sources,projects,chats]);
 if(loading)return <View style={styles.center}><ActivityIndicator color={c.accent}/></View>;
 if(error)return <Text accessibilityRole="alert" style={styles.error}>{error}</Text>;
 return <FlatList data={rows} keyExtractor={row=>row.key} contentContainerStyle={styles.content} ListEmptyComponent={<Text style={styles.empty}>No Projects yet.</Text>} renderItem={({item})=>{const offline=Boolean(offlineOf(item.source.connection)),canCreate=!offline&&item.source.connection.access==='act';return <View style={styles.card}>
   <Pressable accessibilityRole="button" accessibilityLabel={`${item.project.name} project`} disabled={!item.latest&&!onProject} onPress={()=>onProject?onProject(item.project.id,item.source.id):item.latest&&onOpen(item.latest.id,item.source.id)} style={({pressed})=>[styles.main,pressed&&styles.pressed]}>
    <View style={styles.icon}><Icon name="projects" size={20} color={c.accent}/></View><View style={styles.copy}><Text style={styles.title} numberOfLines={1}>{item.project.name}</Text><Text style={styles.subtitle} numberOfLines={1}>{item.latest?`${item.latest.title} · ${ago(item.latest.updatedAt)}`:'No conversation yet'}</Text></View><Icon name="chevR" size={17} color={c.muted}/>
   </Pressable>
   <View style={styles.actions}>
    <Pressable accessibilityRole="button" accessibilityLabel={`All chats in ${item.project.name}`} onPress={()=>setOpen(open===item.key?null:item.key)} style={styles.action}><Text style={styles.actionText}>{open===item.key?'Hide chats':`${item.list.length} ${item.list.length===1?'chat':'chats'}`}</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={`Tasks for ${item.project.name}`} onPress={()=>onTasks(item.project.id,item.source.id)} style={styles.action}><Icon name="check" size={14} color={c.muted}/><Text style={styles.actionText}>Tasks</Text></Pressable>
    {!item.list.length&&canCreate?<Pressable accessibilityRole="button" accessibilityLabel={`Create chat in ${item.project.name}`} onPress={()=>onCreate(item.project.id,item.source.id)} style={[styles.action,styles.create]}><Text style={styles.createText}>New chat</Text></Pressable>:null}
   </View>
   {open===item.key?<View style={styles.disclosure}>{item.list.length?<ProjectBoard tasks={item.list} onOpen={chatId=>onOpen(chatId,item.source.id)}/>:<Text style={styles.emptySmall}>No chats in this Project.</Text>}</View>:null}
  </View>}}/>;
}
const useStyles=themed(c=>StyleSheet.create({content:{padding:space.margin,gap:space.s},center:{flex:1,alignItems:'center',justifyContent:'center'},error:{color:c.danger,...type.body,padding:space.margin},empty:{color:c.muted,...type.body,textAlign:'center',padding:space.xl},card:{backgroundColor:c.surface,borderRadius:radius.card,overflow:'hidden'},main:{flexDirection:'row',alignItems:'center',padding:space.m,gap:space.m},pressed:{backgroundColor:c.fill},icon:{width:40,height:40,borderRadius:20,backgroundColor:c.accentTint,alignItems:'center',justifyContent:'center'},copy:{flex:1,minWidth:0},title:{color:c.text,...type.headline},subtitle:{color:c.muted,...type.footnote,marginTop:3},actions:{flexDirection:'row',alignItems:'center',gap:space.xs,paddingHorizontal:space.m,paddingBottom:space.s},action:{minHeight:34,borderRadius:17,paddingHorizontal:space.m,flexDirection:'row',alignItems:'center',gap:4,backgroundColor:c.fill},actionText:{color:c.muted,...type.footnote,fontWeight:'600'},create:{backgroundColor:c.accentTint},createText:{color:c.accent,...type.footnote,fontWeight:'600'},disclosure:{borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:c.border,padding:space.s},chat:{flexDirection:'row',alignItems:'center',padding:space.s,gap:space.s},chatText:{color:c.text,...type.subhead,flex:1},chatTime:{color:c.muted,...type.caption},emptySmall:{color:c.muted,...type.footnote,padding:space.s}}));
