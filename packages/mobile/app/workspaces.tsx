import {useRouter} from 'expo-router';
import {WorkspaceList} from '../src/screens/WorkspaceScreen';
export default function Workspaces(){
  const router=useRouter();
  return <WorkspaceList onOpen={id=>router.push({pathname:'/workspace/[id]',params:{id}})}/>;
}
