import {useLocalSearchParams} from 'expo-router';
import {WorkspaceScreen} from '../../src/screens/WorkspaceScreen';
export default function WorkspaceRoute(){
  const {id,ticket}=useLocalSearchParams<{id?:string;ticket?:string}>();
  return typeof id==='string'&&id?<WorkspaceScreen projectId={id} ticketId={typeof ticket==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(ticket)?ticket:undefined}/>:null;
}
