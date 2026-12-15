import {useRouter} from 'expo-router';
import {useLink} from '../../src/connection/ConnectionProvider';
import {ChatsHome} from '../../src/screens/ChatsHome';

/** Use the same computer selection, offline banners and chat route as Chats. */
export default function Projects() {
  const link = useLink();
  const router = useRouter();
  if (link.phase === 'loading') return null;
  return (
    <ChatsHome projects computers={link.computers} selectedId={link.selected?.id ?? null} showAll={link.showAll}
      onSelect={link.select} onShowAll={link.setShowAll} onPair={() => router.push('/pair')}
      onOpen={(id, computer) => router.push({pathname: '/chat/[id]', params: {id, computer}})} />
  );
}
