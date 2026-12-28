import {AgentBubble} from './AgentBubble';
import {GroupThread} from './GroupThread';
/** One timeline row. It follows only its own item in the store, so a streaming token re-renders this row and no other
 *  (MUS-SPEC-23-16A). Replies render as native Markdown at 17 on 26, the streaming one ending with the accent caret; the
 *  person's messages are bubbles; approvals and questions are cards. Tool steps fold into a WorkCapsule instead. */
import {memo} from 'react';
import {Alert, Share, StyleSheet, Text, View, Pressable} from 'react-native';
import type {MobileConnection,MobileItem} from '../shared';
import type {TimelineStore} from '../timeline/store';
import {useTimelineItem,useTimelineIds} from '../timeline/useTimeline';
import {reportRender} from '../perf';
import {space, themed, type} from '../theme';
import {ApprovalCard, offlineNote} from './ApprovalCard';
import {QuestionCard} from './QuestionCard';
import {Markdown} from './Markdown';
import {Caret} from './v3';

export const TimelineRow = memo(function TimelineRow({store, id, connection, canAct, offline, live = false}: {store: TimelineStore; id: string; connection: MobileConnection; canAct: boolean; offline?: string; /** The reply streaming now: it ends with the caret. */ live?: boolean}) {
  const item = useTimelineItem(store, id);
  const styles = useStyles();
  reportRender('timeline-row', id);
  if (!item) return null;
  if (item.kind === 'approval') return <ApprovalCard connection={connection} itemId={item.id} {...(item.approval ? {approval: item.approval} : {})} {...(item.status ? {status: item.status} : {})} canAct={canAct} fallback={item.text} createdAt={item.createdAt} {...(offline ? {offline} : {})} />;
  if (item.kind === 'question') return <QuestionCard connection={connection} itemId={item.id} questions={item.questions ?? []} {...(item.status ? {status: item.status} : {})} canAct={canAct && !offline} {...(offline ? {note: offlineNote(offline)} : {})} />;
  if (item.kind === 'user') return <View style={styles.user}><Text style={styles.userText} selectable>{item.text}</Text>{item.groupRequestId?<ThreadForMessage key={item.id} root={item} store={store} connection={offline?undefined:connection} canAct={canAct}/>:null}</View>;
  if (item.kind === 'tool' || item.kind === 'reasoning') return <Text style={styles.step} numberOfLines={2}>{item.text}</Text>;
  if (item.kind === 'notice') return <Text style={styles.notice}>{item.text}</Text>;

  if(item.agentName)return <AgentBubble name={item.agentName} memberId={item.agentMemberId}>{item.groupProblem?<Text style={styles.notice}>{item.groupProblem}</Text>:null}<Markdown text={item.text}/>{live?<Caret/>:null}</AgentBubble>;
  return <View style={styles.assistant}>{item.agentName?<Text style={styles.author}>{item.agentName}</Text>:null}<Markdown text={item.text} />{live ? <Caret /> : <Pressable accessibilityRole="button" accessibilityLabel="Share reply" onPress={() => { void Share.share({message: item.text, title: item.agentName ?? 'Muster'}).catch(() => Alert.alert('Could not open sharing')); }} style={styles.share}><Text style={styles.shareText}>Share</Text></Pressable>}</View>;
});
const useStyles = themed(c => StyleSheet.create({
  user: {alignSelf: 'flex-end', maxWidth: '84%', backgroundColor: c.bubble, borderRadius: 22, paddingVertical: 11, paddingHorizontal: space.l, marginVertical: space.xs},
  userText: {color: c.text, fontSize: 17, lineHeight: 23},
  author: {...type.subhead,color:c.accent,fontWeight:'600',marginBottom:space.xs},
  assistant: {paddingVertical: space.xs},
  share: {alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center', paddingHorizontal: 2},
  shareText: {color: c.accent, ...type.footnote, fontWeight: '600'},
  step: {color: c.muted, ...type.subhead},
  notice: {color: c.muted, ...type.footnote, textAlign: 'center'},
}));

function ThreadForMessage({store,root,connection,canAct}:{store:TimelineStore;root:MobileItem;connection?:MobileConnection;canAct:boolean}){
  const ids=useTimelineIds(store);
  const rows=ids.flatMap(id=>{const message=store.getItem(id);return message?.groupRequestId===root.groupRequestId&&message?[message]:[];});
  return <GroupThread root={root} items={rows} connection={connection} canAct={canAct}/>;
}
