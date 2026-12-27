import {EnterpriseGate} from '../src/enterprise/EnterpriseGate';
import {useWindowDimensions} from 'react-native';
import {useEffect,useState} from 'react';
import * as Notifications from 'expo-notifications';
import {resolveAlertTarget} from '../src/alert-link';
import {ComputerSwitcher} from '../src/components/ComputerSwitcher';
import type {ReactNode} from 'react';
import {WorkspaceMenu,MenuButton,type Destination} from '../src/components/WorkspaceMenu';
import {useNeedsCount} from '../src/hooks';
import {ReplyBanner} from '../src/components/ReplyBanner';
import {useLink} from '../src/connection/ConnectionProvider';
import {Stack,useRouter,usePathname} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import {ConnectionProvider} from '../src/connection/ConnectionProvider';
import {useTheme} from '../src/theme';
import {watchHostedLive} from '../src/hostedLive';

function AgentAlerts(){
  const {computers}=useLink(),router=useRouter();
  // Tapping an alert (including the one that launched the app) opens that reply, only on a computer this phone is still paired with.
  useEffect(()=>{
    const open=(response:Notifications.NotificationResponse|null)=>{
      const route=resolveAlertTarget(response?.notification.request.content.data,computers);
      if(route)router.push(route);
    };
    void Notifications.getLastNotificationResponseAsync().then(open).catch(()=>{});
    const sub=Notifications.addNotificationResponseReceivedListener(open);
    return ()=>sub.remove();
  },[computers]);
  return <ReplyBanner views={computers} onOpen={(id,computer)=>router.push({pathname:'/chat/[id]',params:{id,computer}})}/>;
}

function WorkspaceNavigation({children}:{children:ReactNode}){
  const link=useLink(),{selected}=link;
  const {width}=useWindowDimensions();
  const [switcher,setSwitcher]=useState(false);
  const router=useRouter(),path=usePathname();
  const needs=useNeedsCount(selected?.connection??null);
  function navigate(to:Destination,id?:string){
    switch(to){
      case 'hosted':return router.navigate({pathname:'/hosted',params:{assistantId:id??''}});
      case 'workspaces':return router.navigate('/workspaces');
      case 'chat':if(id&&selected)router.navigate({pathname:'/chat/[id]',params:{id,computer:selected.id}});return;
      case 'search':return router.navigate({pathname:'/',params:{search:String(Date.now())}});
      case 'computer':return setSwitcher(true);
      case 'projects':return router.navigate({pathname:'/projects',params:{projectId:'',tasks:'0',computer:''}});
      case 'project':if(selected&&id)router.navigate({pathname:'/projects',params:{projectId:id,tasks:'0',computer:selected.id}});return;
      case 'new-folder-chat':if(selected&&id)router.push({pathname:'/new-chat',params:{folderId:id,computer:selected.id}});return;
      case 'needs-you':return router.navigate('/needs-you');
      case 'settings':return router.navigate('/settings');
      case 'new-chat':return router.navigate({pathname:'/',params:{mode:'new',search:'',visit:String(Date.now())}});
      case 'pair':return router.push('/pair');
    }
  }
  return <WorkspaceMenu width={width} selected={selected} path={path} navigate={navigate} needs={needs}>{children}
    {switcher?<ComputerSwitcher visible computers={link.computers} selectedId={selected?.id??null} showAll={link.showAll}
      onSelect={id=>{link.select(id);link.setShowAll(false);router.navigate({pathname:'/',params:{mode:'list',search:''}});}}
      onShowAll={link.setShowAll} onPair={()=>router.push('/pair')} onClose={()=>setSwitcher(false)}/>:null}
  </WorkspaceMenu>;
}

export default function Layout() {
  return <GestureHandlerRootView style={{flex:1}}><KeyboardProvider>
    <EnterpriseGate><PersonalLayout/></EnterpriseGate>
  </KeyboardProvider></GestureHandlerRootView>;
}

function PersonalLayout() {
  const c = useTheme();
  // The hosted live channel follows the hosted session and the foreground, not whichever screen happens to be open.
  useEffect(()=>watchHostedLive(),[]);
  return (
        <ConnectionProvider>
        <WorkspaceNavigation>
          <StatusBar style={c.scheme === 'light' ? 'dark' : 'light'} />
          <Stack screenOptions={{headerStyle: {backgroundColor: c.background}, headerTintColor: c.text, headerTitleStyle: {fontSize: 17, fontWeight: '600'}, headerShadowVisible: false, contentStyle: {backgroundColor: c.background}, animation: 'default'}}>
            <Stack.Screen name="(tabs)" options={{headerShown: false}} />
            <Stack.Screen name="pair" options={{title: 'Pair with your computer'}} />
            <Stack.Screen name="hosted" options={{title: "Hosted workspace",headerBackVisible:true,headerLeft:()=> <MenuButton/>}} />
            <Stack.Screen name="workspaces" options={{title: 'Team workspaces',headerBackVisible:true,headerLeft:()=> <MenuButton/>}} />
            <Stack.Screen name="workspace/[id]" options={{title: 'Workspace'}} />
            <Stack.Screen name="chat/[id]" options={{title: ''}} />
            <Stack.Screen name="new-chat" options={{title: 'New chat', presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1], sheetCornerRadius: 38}} />
            <Stack.Screen name="changes" options={{title: 'Changes'}} />
            <Stack.Screen name="diff" options={{title: ''}} />
            <Stack.Screen name="tools" options={{title: '', presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.45], sheetCornerRadius: 38}} />
            <Stack.Screen name="files" options={{title: ''}} />
            <Stack.Screen name="file" options={{title: ''}} />
            <Stack.Screen name="terminal" options={{title: 'Terminal'}} />
            <Stack.Screen name="git" options={{title: 'Source control'}} />
            <Stack.Screen name="branch" options={{title: 'Switch branch', presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [0.6, 1], sheetCornerRadius: 38}} />
            <Stack.Screen name="pull-request" options={{title: 'Pull request', presentation: 'formSheet', sheetGrabberVisible: true, sheetAllowedDetents: [1], sheetCornerRadius: 38}} />
          </Stack>
          <AgentAlerts/>
        </WorkspaceNavigation>
        </ConnectionProvider>
  );
}
