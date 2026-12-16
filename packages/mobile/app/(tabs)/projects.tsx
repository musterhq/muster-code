import {View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {ProjectOverview} from '../../src/screens/ProjectOverview';
import {ProjectSwitcher} from '../../src/screens/ProjectTasks';
import {useRouter,useLocalSearchParams} from 'expo-router';
import {useLink} from '../../src/connection/ConnectionProvider';
import {ComputerHeader,LargeTitle} from '../../src/screens/ChatsHome';
import {ProjectInbox} from '../../src/screens/ProjectInbox';
import {ProjectTasks} from '../../src/screens/ProjectTasks';

/** Use the same computer selection, offline banners and chat route as Chats. */
export default function Projects(){
 const link=useLink(),router=useRouter(),params=useLocalSearchParams<{tasks?:string;projectId?:string;computer?:string}>();
 if(link.phase==='loading')return null;
 const views=(link.showAll?link.computers:link.selected?[link.selected]:[]).filter(view=>view.connection);
 const sources=views.map(view=>({id:view.id,name:view.name,connection:view.connection!,path:view.path}));
 const header=<View><LargeTitle title="Projects"><ComputerHeader computers={link.computers} selectedId={link.selected?.id??null} showAll={link.showAll} onSelect={link.select} onShowAll={link.setShowAll} onPair={()=>router.push('/pair')}/></LargeTitle><ProjectSwitcher tasks={params.tasks==='1'} select={tasks=>router.setParams({tasks:tasks?'1':'0',projectId:''})}/></View>;
 const onOpen=(id:string,computer:string)=>router.push({pathname:'/chat/[id]',params:{id,computer}});
 const source=sources.find(v=>v.id===params.computer);
 if(params.projectId&&source&&params.tasks!=='1')return <SafeAreaView style={{flex:1}} edges={['top','left','right']}>
  <ProjectOverview key={source.id+params.projectId} connection={source.connection} projectId={params.projectId}
   onBack={()=>router.setParams({projectId:'',computer:''})}
   onOpen={id=>onOpen(id,source.id)}
   onTasks={()=>router.setParams({tasks:'1'})}
   onNew={()=>router.push({pathname:'/new-chat',params:{projectId:params.projectId,computer:source.id}})}/>
 </SafeAreaView>;
 if(params.tasks==='1')return <ProjectTasks sources={source?[source]:sources} header={header} initialProjectId={typeof params.projectId==='string'?params.projectId:undefined} onOpen={onOpen}/>;
 return <View style={{flex:1}}>{header}<ProjectInbox sources={sources} onProject={(projectId,computer)=>router.setParams({projectId,computer,tasks:'0'})} onOpen={onOpen} onCreate={(projectId,computerId)=>router.push({pathname:'/new-chat',params:{projectId,computer:computerId}})} onTasks={(projectId,computerId)=>router.setParams({tasks:'1',projectId,computer:computerId})}/></View>;
}
