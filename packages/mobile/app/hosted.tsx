import {useLocalSearchParams} from 'expo-router';
import {HostedScreen} from '../src/screens/HostedScreen';
export default function HostedRoute(){
  const params=useLocalSearchParams<{assistantId?:string}>();
  return <HostedScreen initialAssistantId={typeof params.assistantId==='string'?params.assistantId:undefined}/>;
}
