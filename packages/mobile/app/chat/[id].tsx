import {ChatEdges} from '../../src/components/ChatEdges';
import {useEffect} from 'react';
import {rememberThread} from '../../src/screens/PhoneHome';
import {ThreadTools} from '../../src/components/ThreadTools';
import {MenuButton} from '../../src/components/WorkspaceMenu';
import {Stack, useLocalSearchParams, useRouter} from 'expo-router';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useComputerConnection} from '../../src/connection/ConnectionProvider';
import {ChatScreen} from '../../src/screens/ChatScreen';
import {pickAttachment} from '../../src/connection/pickers';
import {Icon} from '../../src/components/Icon';
import {Glass} from '../../src/components/v3';
import {size, themed, type, useTheme} from '../../src/theme';

/** One header bar (v3): the chat's title with its folder or Project under it, and Changes as a glass button with its count. */
export default function Chat() {

  const {id, computer, draft} = useLocalSearchParams<{id: string; computer?: string; draft?: string}>();
  const {view, connection} = useComputerConnection(computer || undefined);
  const router = useRouter();
  const styles = useStyles(), c = useTheme();
  useEffect(()=>{if(id&&view)void rememberThread(view.id,id);},[id,view?.id]);
  if (!connection || !view || !id) return null;
  const review = () => router.push({pathname: '/changes', params: {chat: id, computer: view.id}});

  return <ChatEdges onOpen={pathname=>router.push({pathname,params:{chat:id,computer:view.id}})}><ChatScreen connection={connection} chatId={id} path={view.path} pickAttachment={pickAttachment} onReview={review} onDiff={path=>router.push({pathname:'/diff',params:{chat:id,computer:view.id,path}})} {...(draft ? {initialDraft: draft} : {})} header={(chat, changes) => (
    <Stack.Screen options={{
      headerTitle: () => (
        <View style={styles.title}>
          <Text style={styles.name} numberOfLines={1}>{chat?.title ?? ''}</Text>
          <Text style={styles.place} numberOfLines={1}>{chat?.place || (chat?.assistant ? '24/7 agent' : 'Independent chat')}</Text>
        </View>
      ),
      gestureEnabled:false,headerBackVisible:false,
      headerLeft:()=> <MenuButton/>,
      headerRight: () => <ThreadTools changes={changes} onOpen={pathname=>router.push({pathname,params:{chat:id,computer:view.id}})}/>,
    }} />
  )} /></ChatEdges>;
}
const useStyles = themed(c => StyleSheet.create({
  title: {alignItems: 'center', maxWidth: 220},
  name: {color: c.text, ...type.headline},
  place: {color: c.muted, ...type.footnote},
  right: {flexDirection: 'row', gap: 8},
  more: {width: size.glassCircle, height: size.glassCircle, alignItems: 'center', justifyContent: 'center'},
  changes: {flexDirection: 'row', alignItems: 'center', gap: 6, height: size.glassCircle, paddingHorizontal: 14},
  count: {color: c.text, ...type.headline},
}));
