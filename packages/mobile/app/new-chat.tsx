import {useLocalSearchParams,useRouter} from 'expo-router';
import {useLink} from '../src/connection/ConnectionProvider';
import {NewChatScreen} from '../src/screens/NewChatScreen';

export default function NewChat() {
  const {selected} = useLink();
  const params=useLocalSearchParams<{projectId?:string;folderId?:string;computer?:string}>();
  const computer=params.computer?useLink().computer(params.computer):selected;
  const router = useRouter();
  if (!computer?.connection || (computer.path !== 'lan' && computer.path !== 'relay')) return null;
  return <NewChatScreen initialProjectId={params.projectId} initialFolderId={params.folderId} connection={computer.connection} onCreated={id => router.replace({pathname: '/chat/[id]', params: {id, computer: computer.id}})} />;
}
