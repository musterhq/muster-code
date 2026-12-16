import {Tabs} from 'expo-router';
import {useTheme} from '../../src/theme';

/** The sidebar owns navigation. Keep route state mounted across destinations. */
export default function TabsLayout(){
 const c=useTheme();
 return <Tabs tabBar={()=>null} screenOptions={{headerShown:false,sceneStyle:{backgroundColor:c.background},animation:'fade'}}>
   <Tabs.Screen name="index" options={{title:'Muster'}}/>
   <Tabs.Screen name="needs-you" options={{title:'Needs you'}}/>
   <Tabs.Screen name="projects" options={{title:'Projects'}}/>
   <Tabs.Screen name="settings" options={{title:'Settings'}}/>
 </Tabs>;
}
