import {useLocalSearchParams} from 'expo-router';
import {WorkspaceScreen} from '../../src/screens/WorkspaceScreen';
export default function WorkspaceRoute(){
  const {id}=useLocalSearchParams<{id?:string}>();
  return typeof id==='string'&&id?<WorkspaceScreen projectId={id}/>:null;
}
