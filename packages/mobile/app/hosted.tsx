import {useLocalSearchParams,useRouter} from 'expo-router';
import {HostedScreen} from '../src/screens/HostedScreen';
export default function HostedRoute(){
  const router=useRouter();
  const params=useLocalSearchParams<{assistantId?:string}>();
  return <HostedScreen onOpenWorkspaces={()=>router.push('/workspaces')} initialAssistantId={typeof params.assistantId==='string'?params.assistantId:undefined}/>;
}
