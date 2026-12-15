import {Stack, useIsFocused, useLocalSearchParams} from 'expo-router';
import {useComputerConnection} from '../src/connection/ConnectionProvider';
import {TerminalScreen} from '../src/screens/TerminalScreen';

export default function Terminal() {
  const {chat, computer} = useLocalSearchParams<{chat: string; computer?: string}>();
  const {connection, view} = useComputerConnection(computer || undefined);
  const focused = useIsFocused();
  if (!chat || !view || !connection || !focused) return null;
  return <>
    <Stack.Screen options={{title: 'Terminal', headerBackTitle: 'Chat'}}/>
    <TerminalScreen key={view.id+':'+chat} connection={connection} chatId={chat}/>
  </>;
}
